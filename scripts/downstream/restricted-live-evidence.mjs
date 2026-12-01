// Read-only evidence acquisition. This module is not an active publication gate.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { classifyChange, validateIntegratedReview, evaluateEnvelope } from './restricted-envelope.mjs';
const repository = 'borotj/Nootion';
const sha = v => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const id = v => Number.isSafeInteger(v) && v > 0;
const hash = v => createHash('sha256').update(v).digest('hex');
const need = (condition, message) => { if (!condition) throw Error(message); };
const ownerMatch = (user, owner) => !!user && !!owner && user.id === owner.id && user.login === owner.login;
const controlPaths = new Set(['docs/downstream/candidate-delivery.json', 'docs/downstream/restricted-envelope.json']);
const potentiallyOrdinary = p => /^apps\/web\/src\/[A-Za-z0-9_./-]+\.(tsx?|css)$/.test(p) || p === 'docs/API.md' || p === 'docs/MCP.md';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
export function parseTree(raw) {
  need(typeof raw === 'string' && raw.endsWith('\0'), 'Incomplete Git tree');
  const entries = raw.slice(0, -1).split('\0').map(row => {
    const m = row.match(/^([0-9]{6}) (blob|commit) ([0-9a-f]{40})\t([^\t\n]+)$/);
    need(m && !m[4].includes('..'), 'Unsupported Git tree entry');
    return { mode: m[1], type: m[2], oid: m[3], path: m[4] };
  });
  need(new Set(entries.map(e => e.path)).size === entries.length, 'Duplicate Git paths');
  return entries;
}
export function protectedTreeFingerprint(entries) {
  need(Array.isArray(entries) && entries.length > 0, 'Missing tree evidence');
  // Only normal regular files can enter the conservative ordinary candidate set.
  // Control records have a separate exact hash and may never change in an ordinary integration.
  const protectedEntries = entries.filter(e => !controlPaths.has(e.path) &&
    !(e.mode === '100644' && e.type === 'blob' && potentiallyOrdinary(e.path)));
  need(protectedEntries.length > 0, 'Missing protected tree');
  return hash(JSON.stringify(protectedEntries.map(e => [e.path, e.mode, e.type, e.oid]).sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}
export function readGitTree(revision) {
  need(sha(revision), 'Invalid Git revision');
  return parseTree(git('ls-tree', '-r', '-z', revision));
}
export function readMergeChain(anchor, revision) {
  need(sha(anchor) && sha(revision), 'Invalid history boundary');
  git('merge-base', '--is-ancestor', anchor, revision);
  const chain = git('rev-list', '--first-parent', '--reverse', anchor + '..' + revision).trim().split('\n').filter(Boolean);
  need(chain.length <= 100 && chain.every(sha), 'Integration history exceeds bound');
  let previous = anchor;
  const result = chain.map(commit => {
    const [tree, parentString] = git('show', '-s', '--format=%T%n%P', commit).trim().split('\n');
    const parents = parentString.split(' ');
    need(sha(tree) && parents.length === 2 && parents.every(sha) && parents[0] === previous, 'Non-PR or ambiguous integration history');
    const paths = git('diff', '--name-only', '--no-renames', '-z', previous, commit).split('\0').filter(Boolean);
    need(paths.length > 0 && paths.every(p => !controlPaths.has(p)), 'Control record or empty integration changed');
    const headTree = git('show', '-s', '--format=%T', parents[1]).trim();
    need(sha(headTree) && headTree === tree, 'Integrated tree differs from reviewed PR head');
    const merge = { sha: commit, tree, headTree, parents, paths, protectedHash: protectedTreeFingerprint(readGitTree(commit)) };
    previous = commit;
    return merge;
  });
  need(previous === revision, 'Anchor is not on first-parent chain');
  return result;
}
const decisionMarker = '<!-- nootion-restricted-decision-v2 -->';
const revocationMarker = '<!-- nootion-restricted-revocation-v2 -->';
function ownerRecords(comments, owner, marker) {
  need(Array.isArray(comments) && id(owner?.id) && typeof owner.login === 'string', 'Incomplete owner evidence');
  return comments.filter(c => ownerMatch(c.user, owner) && typeof c.body === 'string' && c.body.startsWith(marker))
    .map(c => {
      need(id(c.id) && typeof c.created_at === 'string' && typeof c.updated_at === 'string' &&
        Number.isFinite(Date.parse(c.created_at)) && Number.isFinite(Date.parse(c.updated_at)), 'Invalid owner record');
      const body = JSON.parse(c.body.slice(marker.length).trim());
      need(body && typeof body === 'object' && !Array.isArray(body), 'Invalid structured owner decision');
      // These identity and timestamp fields are obtained from GitHub, never comment JSON.
      return { ...body, id: c.id, user: { login: c.user.login, id: c.user.id },
        immutable: c.created_at === c.updated_at, created_at: c.created_at };
    });
}
export function readDecisions(comments, owner) { return ownerRecords(comments, owner, decisionMarker); }
export function readRevocations(comments, owner) {
  const values = ownerRecords(comments, owner, revocationMarker);
  need(values.every(r => r.action === 'revoke' && typeof r.envelope_id === 'string'), 'Malformed owner revocation');
  return values; // Edited revocations still block. Absence is not a tamper-proof ledger.
}
export function githubEvidenceAdapter(token) {
  need(typeof token === 'string' && token.length > 0, 'Missing read-only GitHub credential');
  const api = path => JSON.parse(execFileSync('gh', ['api', path], {
    encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GH_TOKEN: token }
  }));
  function pages(path) {
    const out = [];
    for (let page = 1; page <= 20; page++) {
      const result = api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
      need(Array.isArray(result), 'Malformed GitHub pagination');
      out.push(...result);
      if (result.length < 100) return out;
    }
    throw Error('GitHub evidence pagination bound exceeded');
  }
  const root = 'repos/' + repository;
  return {
    owner: () => api(root).owner,
    head: () => api(root + '/branches/develop').commit.sha,
    issueComments: number => pages(root + '/issues/' + number + '/comments'),
    mergedPrs: commit => pages(root + '/commits/' + commit + '/pulls'),
    pr: number => api(root + '/pulls/' + number),
    commit: revision => { need(sha(revision), 'Invalid Git revision'); return api(root + '/git/commits/' + revision); },
    run: number => api(root + '/actions/runs/' + number),
    jobs: (number, attempt) => {
      const response = api(root + '/actions/runs/' + number + '/attempts/' + attempt + '/jobs?per_page=100');
      need(Array.isArray(response.jobs) && response.total_count === response.jobs.length, 'Incomplete CI jobs');
      return response.jobs;
    }
  };
}
export function verifyPrEvidence(api, decision, pr, owner) {
  const run = api.run(decision.evidence_run);
  need(run.id === decision.evidence_run && run.event === 'pull_request' && run.head_sha === pr.head_sha &&
    run.path === '.github/workflows/ci.yml' && run.repository?.full_name === repository && run.status === 'completed' &&
    run.conclusion === 'success' && id(run.run_attempt) && Date.parse(run.updated_at) <= Date.parse(decision.created_at) &&
    Date.parse(decision.created_at) <= Date.parse(pr.merged_at), 'PR CI or decision chronology mismatch');
  const jobs = api.jobs(run.id, run.run_attempt);
  for (const name of ['pr-classify', 'pr-fast-shadow', 'pr-gate']) {
    const found = jobs.filter(j => j.name === name);
    need(found.length === 1 && found[0].conclusion === 'success', 'Missing successful PR check: ' + name);
  }
  for (const name of ['test', 'container']) {
    const found = jobs.filter(j => j.name === name);
    need(found.length === 1 && found[0].conclusion === 'skipped', 'Ordinary review did not use the bounded fast path: ' + name);
  }
  need(ownerMatch(decision.user, owner), 'Invalid decision author');
}
export function verifyIntegrationHistory({ api, chain, owner, envelope, envelopeHash, protectedHash, semanticEvidence }) {
  need(Array.isArray(chain) && chain.length > 0 && chain.length <= 100 && typeof semanticEvidence === 'function', 'Incomplete integration chain');
  return chain.map(merge => {
    const matches = api.mergedPrs(merge.sha).filter(p => p.merge_commit_sha === merge.sha);
    need(matches.length === 1 && id(matches[0].number), 'Ambiguous associated pull request');
    const p = api.pr(matches[0].number);
    const pr = { number: p.number, merged: p.merged, base: p.base?.ref, base_sha: p.base?.sha,
      head_sha: p.head?.sha, head_tree: merge.headTree, merge_sha: p.merge_commit_sha,
      merged_by: p.merged_by, repository: p.base?.repo?.full_name, merged_at: p.merged_at };
    // semanticEvidence must use independently derived immutable tree/contract data, never PR-authored flags.
    const semantic = semanticEvidence(merge);
    const classification = classifyChange({ paths: merge.paths, semantic,
      protectedUnchanged: merge.protectedHash === protectedHash });
    const decisions = readDecisions(api.issueComments(pr.number), owner);
    const decision = validateIntegratedReview({ merge, prs: [pr], decisions, owner, envelope, envelopeHash, classification, complete: true });
    verifyPrEvidence(api, decision, pr, owner);
    return decision;
  });
}
export function verifyLiveEnvelope({ api, current, envelope, now, protectedRevoked = false }) {
  need(protectedRevoked === false, 'Envelope revoked in protected state');
  const owner = api.owner();
  const comments = api.issueComments(6);
  const approvals = readDecisions(comments, owner).filter(d => d.id === envelope.decision_id);
  need(approvals.length === 1, 'Activation decision unavailable');
  const revocations = readRevocations(comments, owner);
  evaluateEnvelope({ current: { ...current, current_head: api.head() }, envelope, approval: approvals[0], owner,
    revocations, complete: true, now });
  return owner;
}

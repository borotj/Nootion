import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTree, protectedTreeFingerprint, readDecisions, readRevocations, verifyIntegrationHistory } from './restricted-live-evidence.mjs';
const sha = n => n.repeat(40), hash = n => n.repeat(64);
const owner = { login: 'owner', id: 42 };
const marker = '<!-- nootion-restricted-decision-v2 -->';
const revoke = '<!-- nootion-restricted-revocation-v2 -->';
const at = '2026-11-30T12:00:00Z';
const comment = (body, extra = {}) => ({ id: 99, user: owner, body: marker + '\n' + JSON.stringify(body), created_at: at, updated_at: at, ...extra });
test('protected tree changes fail even if candidate source paths look ordinary', () => {
  const tree = parseTree('100644 blob ' + sha('a') + '\tapps/web/src/example.tsx\0' +
    '100644 blob ' + sha('b') + '\tpnpm-lock.yaml\0');
  const original = protectedTreeFingerprint(tree);
  assert.equal(protectedTreeFingerprint([{ ...tree[0], oid: sha('c') }, tree[1]]), original);
  assert.notEqual(protectedTreeFingerprint([tree[0], { ...tree[1], oid: sha('c') }]), original);
  assert.notEqual(protectedTreeFingerprint([{ ...tree[0], mode: '120000' }, tree[1]]), original);
  assert.throws(() => parseTree('bad'));
});
test('comment JSON cannot spoof authenticated owner or edit metadata', () => {
  const records = readDecisions([comment({ user: { login: 'fake', id: 1 }, immutable: true, id: 88 }, { updated_at: '2026-11-30T13:00:00Z' }),
    comment({ action: 'ordinary-merge' }, { user: { login: 'fake', id: 1 } })], owner);
  assert.equal(records.length, 1);
  assert.equal(records[0].id, 99);
  assert.deepEqual(records[0].user, owner);
  assert.equal(records[0].immutable, false);
  assert.throws(() => readDecisions([comment({}, { body: marker + ' invalid' })], owner));
  assert.equal(readRevocations([comment({}, { body: revoke + '{"action":"revoke","envelope_id":"fixture"}' })], owner).length, 1);
});
const semantic = { complete: true, interface_unchanged: true, authorization_unchanged: true, sensitive_inputs_unchanged: true,
  execution_unchanged: true, security_tests_preserved: true };
const merge = { sha: sha('a'), tree: sha('b'), headTree: sha('b'), parents: [sha('c'), sha('d')], paths: ['apps/web/src/example.tsx'], protectedHash: hash('e') };
const envelope = { id: 'fixture' }, envelopeHash = hash('f');
const pr = { number: 5, merged: true, base: { ref: 'develop', sha: merge.parents[0], repo: { full_name: 'borotj/Nootion' } },
  head: { sha: merge.parents[1] }, merge_commit_sha: merge.sha, merged_by: owner, merged_at: '2026-11-30T12:01:00Z' };
const decision = { action: 'ordinary-merge', envelope_id: envelope.id, envelope_hash: envelopeHash,
  pr: pr.number, base: merge.parents[0], head: merge.parents[1], tree: merge.tree, semantic, evidence_run: 12 };
function fixture() {
  return { mergedPrs: () => [pr], pr: () => pr, issueComments: () => [comment(decision)], run: () => ({
    id: 12, event: 'pull_request', head_sha: merge.parents[1], path: '.github/workflows/ci.yml', repository: { full_name: 'borotj/Nootion' },
    status: 'completed', conclusion: 'success', run_attempt: 1, updated_at: '2026-11-30T11:59:00Z' }),
    jobs: () => [{ name: 'pr-classify', conclusion: 'success' }, { name: 'pr-fast-shadow', conclusion: 'success' }, { name: 'pr-gate', conclusion: 'success' }, { name: 'test', conclusion: 'skipped' }, { name: 'container', conclusion: 'skipped' }] };
}
test('live history requires exact owner PR, trusted semantic evidence and successful exact-head checks', () => {
  const ctx = { api: fixture(), chain: [merge], owner, envelope, envelopeHash, protectedHash: merge.protectedHash, semanticEvidence: () => semantic };
  assert.equal(verifyIntegrationHistory(ctx)[0].id, 99);
  assert.throws(() => verifyIntegrationHistory({ ...ctx, chain: [{ ...merge, protectedHash: hash('0') }] }));
  assert.throws(() => verifyIntegrationHistory({ ...ctx, chain: [{ ...merge, headTree: sha('0') }] }));
  assert.throws(() => verifyIntegrationHistory({ ...ctx, semanticEvidence: () => ({ ...semantic, authorization_unchanged: false }) }));
  assert.throws(() => verifyIntegrationHistory({ ...ctx, api: { ...fixture(), mergedPrs: () => [pr, pr] } }));
  assert.throws(() => verifyIntegrationHistory({ ...ctx, api: { ...fixture(), jobs: () => [{ name: 'pr-gate', conclusion: 'skipped' }] } }));
  assert.throws(() => verifyIntegrationHistory({ ...ctx, api: { ...fixture(), issueComments: () => [comment(decision, { updated_at: '2026-11-30T12:02:00Z' })] } }));
});

test('missing, duplicate or untrusted live decisions fail closed',()=>{
  const ctx={api:fixture(),chain:[merge],owner,envelope,envelopeHash,protectedHash:merge.protectedHash,semanticEvidence:()=>semantic};
  for (const issueComments of [
    ()=>[],
    ()=>[comment(decision),comment(decision,{id:100})],
    ()=>[comment(decision,{user:{login:'other',id:43}})],
    ()=>{throw Error('Live evidence unavailable');},
    ()=>[comment(decision,{body:marker+' invalid'})],
  ]) assert.throws(()=>verifyIntegrationHistory({...ctx,api:{...fixture(),issueComments}}));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
function job(name) {
  const match = workflow.match(new RegExp('^  '+name+':\\n([\\s\\S]*?)(?=^  [a-z][a-z-]*:\\n|$(?![\\s\\S]))','m'));
  assert.ok(match, 'Missing job: '+name);
  return match[1];
}
function condition(name) {
  const line = job(name).split('\n').find(l=>l.startsWith('    if:'));
  assert.ok(line, 'Explicit status condition required: '+name);
  return line;
}
test('non-PR validation may not inherit the skipped PR-classify ancestor',()=>{
  assert.match(condition('test'),/!cancelled\(\)/);
  assert.match(condition('container'),/!cancelled\(\)/);
  assert.match(condition('container'),/needs\.pr-classify\.result != 'success'/);
  assert.match(condition('container'),/needs\.pr-classify\.outputs\.ordinary != 'true'/);
  assert.match(job('container'),/needs: pr-classify/);
  assert.doesNotMatch(job('container'),/needs\.test\./);
  assert.match(condition('v2-gate'),/!cancelled\(\)/);
  for(const name of ['test','container']) assert.match(condition('v2-gate'),new RegExp("needs\\."+name+"\\.result == 'success'"));
  assert.match(condition('publish'),/always\(\).*?!cancelled\(\)/);
  assert.match(condition('announce'),/!cancelled\(\)/);
  for(const name of ['test','container','publish']) assert.match(condition('announce'),new RegExp("needs\\."+name+"\\.result == 'success'"));
});
test('ordinary PR still skips full tests only on explicit trusted classification',()=>{
  assert.match(condition('test'),/needs\.pr-classify\.result != 'success'/);
  assert.match(condition('test'),/needs\.pr-classify\.outputs\.ordinary != 'true'/);
  assert.match(job('pr-gate'),/test "\$CLASS_RESULT" = success/);
  assert.match(job('pr-gate'),/test "\$FAST_RESULT" = success/);
  assert.match(job('pr-gate'),/test "\$TEST_RESULT" = skipped/);
  assert.match(job('pr-gate'),/test "\$CONTAINER_RESULT" = skipped/);
  assert.match(job('pr-gate'),/test "\$TEST_RESULT" = success/);
  assert.match(job('pr-gate'),/test "\$CONTAINER_RESULT" = success/);
});

test('only superseded PR runs share a cancellable workflow concurrency group', () => {
  // Assert the exact event-disjoint expression used by the workflow, then exercise the event matrix.
  const header = workflow.split(/^jobs:/m)[0];
  assert.ok(header.includes("group: ci-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || format('run-{0}-{1}', github.run_id, github.run_attempt) }}"));
  assert.ok(header.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
  const group = (event, pr, run, attempt) => event === 'pull_request' ? ['ci-pr-' + pr, true] : ['ci-run-' + run + '-' + attempt, false];
  assert.deepEqual(group('pull_request', 7, 101, 1), group('pull_request', 7, 102, 1));
  assert.notEqual(group('pull_request', 7, 101, 1)[0], group('pull_request', 8, 102, 1)[0]);
  const nonPr = ['push', 'schedule', 'workflow_dispatch'].flatMap((event, i) => [group(event, 7, 103 + i, 1), group(event, 7, 103 + i, 2)]);
  assert.equal(new Set(nonPr.map(x => x[0])).size, nonPr.length);
  assert.ok(nonPr.every(x => !x[1] && x[0] !== group('pull_request', 7, 101, 1)[0]));
  for (const name of ['publish', 'announce']) {
    assert.match(job(name), /cancel-in-progress: false/);
    assert.match(condition(name), /github\.event_name == 'push'.*github\.event_name == 'workflow_dispatch'/);
  }
  assert.match(job('publish'), /group: candidate-\$\{\{ github\.sha \}\}/);
  assert.match(job('announce'), /group: candidate-announcement-\$\{\{ github\.sha \}\}/);
});

test('direct PR deduplicates execution, not required evidence', () => {
  assert.match(job('pr-classify'), /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(job('pr-classify'), /\.schema_version == 2 and \.mode == "direct"/);
  assert.match(job('pr-fast-shadow'), /needs: pr-classify/);
  assert.match(job('pr-fast-shadow'), /git merge-base --is-ancestor "\$BASE_SHA" "\$HEAD_SHA"/);
  const steps = name => job(name).split(/\n {6}- /).slice(1);
  const step = (name, check) => {
    const matches = steps(name).filter(item => item.includes(check));
    assert.equal(matches.length, 1, name + ': ' + check);
    return matches[0];
  };
  const direct = "if: needs.pr-classify.outputs.direct == 'true'";
  const nonDirect = "if: needs.pr-classify.outputs.direct != 'true'";
  for (const check of ['pnpm typecheck','pnpm lint','pnpm i18n:check']) {
    assert.ok(step('test', check).includes(nonDirect));
    assert.doesNotMatch(step('pr-fast-shadow', check), /\n\s+if:/);
  }
  for (const check of ['pnpm build','test/mcp-attachments-browser.ts']) {
    assert.ok(step('test', check).includes(nonDirect));
    assert.ok(step('pr-fast-shadow', check).includes(direct));
  }
  for (const check of ['node --test scripts/downstream/*.test.mjs','pnpm audit --prod --audit-level high','run: pnpm test','PDF and OCR tools (required)']) {
    assert.doesNotMatch(step('test', check), /\n\s+if:/);
  }
  for (const check of ['node --test scripts/downstream/*.test.mjs','semantic-classifier.postinstall.mjs','Evaluate immutable diff semantics (shadow)','Required PDF and OCR test tools','Security and native authorization regression subset','pnpm --filter @nootion/web test']) {
    assert.ok(step('pr-fast-shadow', check).includes(nonDirect));
  }
  assert.match(job('test'), /Evaluate immutable diff semantics \(direct PR\)[\s\S]*?if: needs\.pr-classify\.outputs\.direct == 'true'/);
  for (const name of ['test','container']) {
    assert.match(job(name), /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/);
    assert.ok(job(name).includes('test "$sha" = "$EXPECTED"'));
    assert.match(job(name), /revision: \$\{\{ steps\.revision\.outputs\.sha \}\}/);
  }
  for (const name of ['direct-prepare','v2-gate','publish','announce']) {
    assert.match(condition(name), /needs\.test\.result == 'success'/);
    assert.match(condition(name), /needs\.container\.result == 'success'/);
    assert.ok(job(name).includes('test "$TEST_SHA" = "$CONTAINER_SHA"'));
  }
  assert.match(job('container'), /severity: HIGH,CRITICAL[\s\S]*exit-code: '1'[\s\S]*ignore-unfixed: 'false'/);
  assert.doesNotMatch(job('container'), /packages: write|contents: write|id-token: write/);
});

test('actual PR gate rejects failure, cancellation, missing and mismatched evidence', () => {
  const script = job('pr-gate').split('        run: |\n')[1].split('\n').map(l => l.replace(/^ {10}/, '')).join('\n');
  const head = 'a'.repeat(40);
  const good = { CLASS_RESULT: 'success', FAST_RESULT: 'success', TEST_RESULT: 'success', CONTAINER_RESULT: 'success',
    DIRECT: 'true', ORDINARY: 'false', HEAD_SHA: head, TEST_SHA: head, CONTAINER_SHA: head };
  const run = delta => spawnSync('bash', ['-c', script], { env: { ...process.env, ...good, ...delta } }).status;
  assert.equal(run({}), 0);
  for (const key of ['CLASS_RESULT','FAST_RESULT','TEST_RESULT','CONTAINER_RESULT']) {
    for (const status of ['failure','cancelled','skipped','']) assert.notEqual(run({ [key]: status }), 0, key + ':' + status);
  }
  for (const key of ['HEAD_SHA','TEST_SHA','CONTAINER_SHA']) {
    for (const value of ['', 'b'.repeat(40), 'invalid']) assert.notEqual(run({ [key]: value }), 0, key + ':' + value);
  }
  for (const key of ['DIRECT','ORDINARY']) assert.notEqual(run({ [key]: '' }), 0);
  const ordinary = { ORDINARY: 'true', TEST_RESULT: 'skipped', CONTAINER_RESULT: 'skipped', TEST_SHA: '', CONTAINER_SHA: '' };
  assert.notEqual(run(ordinary), 0);
  assert.equal(run({ ...ordinary, DIRECT: 'false' }), 0);
  assert.notEqual(run({ ...ordinary, DIRECT: 'false', FAST_RESULT: 'cancelled' }), 0);
  assert.equal(run({ DIRECT: 'false' }), 0);
});

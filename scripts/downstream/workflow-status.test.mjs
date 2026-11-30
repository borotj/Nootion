import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
  assert.match(condition('container'),/needs\.test\.result == 'success'/);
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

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

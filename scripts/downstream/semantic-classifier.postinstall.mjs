import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { classifySemanticDiff } from './semantic-classifier.mjs';
const ts = createRequire(resolve('apps/web/package.json'))('typescript');
const path = 'apps/web/src/Example.tsx';
const before = 'export function Example(){ return <div className="p-2">Hello</div>; }';
function classify(after, extra = {}) {
  return classifySemanticDiff({ paths: [path], before: () => before, after: () => after, protectedUnchanged: true, ts, ...extra });
}
test('allows bounded static presentation edits but not behavior or sensitive boundaries', () => {
  assert.equal(classify(before.replace('p-2','p-4').replace('Hello','Welcome')).complete, true);
  for (const after of [
    before.replace('Hello','{secret}'), before.replace('Hello','{fetch("/api/private")}'),
    before.replace('className="p-2"','className="bg-[url(https://example.org/a)]"'),
    before.replace('<div','<div onClick={sendData}'), before.replace('div','script'),
    before.replace('Hello','<input type="password"/>'), before.replace('p-2','hidden'), before.replace('p-2','pointer-events-none')
  ]) assert.equal(classify(after).complete,false);
  assert.equal(classify(before, { protectedUnchanged: false }).complete,false);
  assert.equal(classify(before,{ paths:['apps/web/src/Example.ts'] }).complete,false);
  assert.equal(classify(before,{ paths:['apps/web/src/AuthSettings.tsx'] }).complete,false);
});

// Conservative initial semantic classifier. Unknown changes always escalate.
// Only inert presentational text/static attributes in existing TSX nodes and reference docs
// qualify for the machine side of ordinary review. The owner's independent review is still required.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { protectedTreeFingerprint, readGitTree } from './restricted-live-evidence.mjs';
const sha = v => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
const safeTags = new Set(['div','span','p','h1','h2','h3','h4','h5','h6','label','button','small','strong','em','li','td','th','section','header','footer','main','aside','article','nav','figcaption']);
const safeAttributes = new Set(['className', 'aria-label', 'title']);
const spacingClasses = /^(?:(?:p|m)[trblxyse]?|gap(?:-[xy])?)-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5|4|5|6|7|8|9|10|11|12|14|16|20|24)$/;
const safeClasses = value => value.trim().split(/\s+/).every(token => spacingClasses.test(token));
function safeTag(ts, node) {
  return node && ts.isIdentifier(node) && safeTags.has(node.text);
}
export function normalizedPresentation(ts, source) {
  const file = ts.createSourceFile('change.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (file.parseDiagnostics.length) throw Error('Unparseable TSX');
  const replacements = [];
  function visit(node) {
    if (ts.isJsxText(node) && ts.isJsxElement(node.parent) && safeTag(ts, node.parent.openingElement.tagName)) {
      replacements.push([node.getFullStart(), node.end, '__NOOTION_TEXT__']);
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && safeAttributes.has(node.name.text) &&
        node.initializer && ts.isStringLiteral(node.initializer) &&
        safeTag(ts, node.parent?.parent?.tagName)) {
      const value = node.initializer.text;
      // Do not normalize arbitrary Tailwind values, URLs, CSS expressions or escaped attributes.
      if ((node.name.text === 'className' ? safeClasses(value) : !/[\u0000-\u001f]/u.test(value)) &&
          !node.initializer.getText(file).includes('\\')) {
        replacements.push([node.initializer.getStart(file), node.initializer.end, '"__NOOTION_STATIC_ATTRIBUTE__"']);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  let normalized = source;
  for (const [start, end, replacement] of replacements.sort((a,b) => b[0] - a[0])) {
    normalized = normalized.slice(0, start) + replacement + normalized.slice(end);
  }
  return normalized;
}
export function classifySemanticDiff({ paths, before, after, protectedUnchanged, ts }) {
  const unchanged = protectedUnchanged === true && Array.isArray(paths) && paths.length > 0 && paths.every(path => {
    if (path === 'docs/API.md' || path === 'docs/MCP.md') return typeof before(path) === 'string' && typeof after(path) === 'string';
    if (!/^apps\/web\/src\/[A-Za-z0-9_./-]+\.tsx$/.test(path) || path.includes('..') || /auth|security|permission|login|signup|password|token|share|invite|admin|lock|account/i.test(path)) return false;
    try {
      return normalizedPresentation(ts, before(path)) === normalizedPresentation(ts, after(path));
    } catch { return false; }
  });
  return { complete: unchanged, interface_unchanged: unchanged, authorization_unchanged: unchanged,
    sensitive_inputs_unchanged: unchanged, execution_unchanged: unchanged, security_tests_preserved: protectedUnchanged === true };
}
export function gitSemanticEvidence(base, head) {
  if (!sha(base) || !sha(head)) throw Error('Invalid diff revision');
  const ts = createRequire(new URL('../../apps/web/package.json',import.meta.url))('typescript');
  const paths = git('diff','--name-only','--no-renames','-z',base,head).split('\0').filter(Boolean);
  const protectedUnchanged = protectedTreeFingerprint(readGitTree(base)) === protectedTreeFingerprint(readGitTree(head));
  return classifySemanticDiff({ paths, before: p => git('show',base + ':' + p), after: p => git('show',head + ':' + p), protectedUnchanged, ts });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head] = process.argv.slice(2);
  console.log(JSON.stringify(gitSemanticEvidence(base, head)));
}

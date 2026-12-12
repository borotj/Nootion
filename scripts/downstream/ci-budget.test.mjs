import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, collect, evaluate, measureRun, parseArgs, percentile, renderSummary, summarize } from './ci-budget.mjs';

const t = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const job = (name, start, end, conclusion = 'success') => ({ name, conclusion, started_at: t(start), completed_at: t(end) });

test('percentile uses nearest rank', () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
  assert.equal(percentile([10, 1, 9, 2, 8, 3, 7, 4, 6, 5], 95), 10);
});

test('measureRun spans executed jobs, ignores skipped ones and reports queue and test separately', () => {
  const run = { id: 1, head_sha: 'a'.repeat(40), created_at: t(0) };
  const m = measureRun(run, [
    job('pr-classify', 5, 20), job('test', 22, 170), job('container', 22, 120),
    job('pr-gate', 172, 175), job('delivery', 170, 170, 'skipped'), job('verify', 175, 175, 'skipped')
  ]);
  assert.deepEqual({ critical: m.critical, queue: m.queue, test: m.test, sha: m.sha }, { critical: 170, queue: 5, test: 148, sha: 'aaaaaaa' });
  assert.equal(measureRun(run, [job('x', 1, 1, 'skipped')]), null);
});

test('evaluate: ok, warn, fail and too few samples', () => {
  const s = (median, p95, n = 20) => ({ n, median, p95 });
  assert.equal(evaluate(s(180, 230)).level, 'ok');
  assert.equal(evaluate(s(205, 230)).level, 'warn');
  assert.equal(evaluate(s(180, 260)).level, 'warn');
  assert.equal(evaluate(s(211, 230)).level, 'fail');
  assert.equal(evaluate(s(180, 271)).level, 'fail');
  assert.equal(evaluate(s(210, 270)).level, 'warn');
  assert.equal(evaluate(s(999, 999, DEFAULTS.minSamples - 1)).level, 'insufficient');
});

test('collect pages runs, keeps only successes and caps the sample', () => {
  const calls = [];
  const api = (path) => {
    calls.push(path);
    if (path.includes('/jobs')) return { jobs: [job('test', 0, 100)] };
    const page = Number(/&page=(\d+)/.exec(path)[1]);
    const n = page === 1 ? 100 : 20;
    return { workflow_runs: Array.from({ length: n }, (_, i) => ({ id: page * 1000 + i, head_sha: 'b'.repeat(40), created_at: t(0), conclusion: i % 10 ? 'success' : 'failure', run_attempt: i % 7 === 1 ? 2 : 1 })) };
  };
  const cfg = { ...DEFAULTS, maxRuns: 50 };
  const { samples, reruns } = collect({ repo: 'example/repo', cfg, api, now: new Date('2026-01-15T00:00:00Z') });
  assert.equal(samples.length + reruns, 50);
  assert.ok(reruns > 0 && samples.every(s => s.id));
  assert.match(calls[0], /event=pull_request&status=success.*created=%3E%3D2026-01-08&page=1/);
  assert.equal(calls.filter(c => c.includes('/jobs')).length, samples.length);
});

test('summary lists budget, verdict and the slowest runs', () => {
  const samples = [{ id: 7, sha: 'abc1234', critical: 250, test: 200, queue: 3 }, { id: 8, sha: 'def5678', critical: 150, test: 120, queue: 2 }];
  const critical = summarize(samples, 'critical');
  const out = renderSummary({ repo: 'example/repo', cfg: DEFAULTS, samples, critical, test: summarize(samples, 'test'), queue: summarize(samples, 'queue'), verdict: { level: 'warn', reasons: ['median 250s >= 200s'] } });
  assert.match(out, /Verdict: \*\*warn\*\*/);
  assert.match(out, /median <= 210s, p95 <= 270s/);
  assert.ok(out.indexOf('actions/runs/7') < out.indexOf('actions/runs/8'));
});

test('arguments are validated', () => {
  assert.deepEqual(parseArgs([], { GITHUB_REPOSITORY: 'example/repo' }).repo, 'example/repo');
  assert.equal(parseArgs(['--days', '7', '--median-budget', '150']).cfg.medianBudget, 150);
  assert.throws(() => parseArgs(['--days', '0']));
  assert.throws(() => parseArgs(['--nope', '1']));
  assert.throws(() => parseArgs(['--repo', 'bad repo']));
});

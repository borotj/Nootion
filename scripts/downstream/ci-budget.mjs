#!/usr/bin/env node
// CI duration guard (#60 budget). Reads recent successful pull_request runs of ci.yml through the
// GitHub API, computes median and p95 over a rolling window and fails above the budget.
// Reporting only: it is not a required check and never changes CI behavior.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULTS = Object.freeze({
  days: 7, maxRuns: 60, minSamples: 8,
  medianBudget: 210, p95Budget: 270, medianWarn: 200, p95Warn: 255
});

const seconds = (a, b) => (Date.parse(b) - Date.parse(a)) / 1000;

// Nearest-rank percentile on a numeric list.
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

// One run: critical path (first executed job start to last executed job end), queue before the
// first job, and the duration of the longest job (`test`). Skipped jobs are ignored.
export function measureRun(run, jobs) {
  const ran = jobs.filter(j => j.conclusion === 'success' && j.started_at && j.completed_at && j.started_at !== j.completed_at);
  if (!ran.length) return null;
  const start = ran.map(j => j.started_at).sort()[0];
  const end = ran.map(j => j.completed_at).sort().at(-1);
  const test = jobs.find(j => j.name === 'test');
  return {
    id: run.id, sha: String(run.head_sha || '').slice(0, 7), created: run.created_at,
    critical: seconds(start, end),
    queue: Math.max(0, seconds(run.created_at, start)),
    test: test?.started_at && test.completed_at ? seconds(test.started_at, test.completed_at) : null
  };
}

export function summarize(samples, key) {
  const v = samples.map(s => s[key]).filter(x => typeof x === 'number');
  return { n: v.length, median: percentile(v, 50), p95: percentile(v, 95), max: v.length ? Math.max(...v) : null };
}

export function evaluate(stats, cfg = DEFAULTS) {
  if (stats.n < cfg.minSamples) return { level: 'insufficient', reasons: [`only ${stats.n} runs, need ${cfg.minSamples}`] };
  const fail = [], warn = [];
  if (stats.median > cfg.medianBudget) fail.push(`median ${stats.median}s > ${cfg.medianBudget}s`);
  else if (stats.median >= cfg.medianWarn) warn.push(`median ${stats.median}s >= ${cfg.medianWarn}s`);
  if (stats.p95 > cfg.p95Budget) fail.push(`p95 ${stats.p95}s > ${cfg.p95Budget}s`);
  else if (stats.p95 >= cfg.p95Warn) warn.push(`p95 ${stats.p95}s >= ${cfg.p95Warn}s`);
  return fail.length ? { level: 'fail', reasons: fail } : warn.length ? { level: 'warn', reasons: warn } : { level: 'ok', reasons: [] };
}

const fmt = x => (x === null || x === undefined ? 'n/a' : Math.round(x) + 's');

export function renderSummary({ repo, cfg, samples, reruns = 0, critical, test, queue, verdict }) {
  const row = (name, s) => `| ${name} | ${s.n} | ${fmt(s.median)} | ${fmt(s.p95)} | ${fmt(s.max)} |`;
  const lines = [
    '## CI duration budget',
    '',
    `Verdict: **${verdict.level}**${verdict.reasons.length ? ' (' + verdict.reasons.join('; ') + ')' : ''}`,
    '',
    `Window: last ${cfg.days} days, up to ${cfg.maxRuns} successful \`pull_request\` runs of \`ci.yml\` in \`${repo}\`.`,
    `Runs that needed a re-run (excluded, a flakiness signal): ${reruns}.`,
    `Budget: median <= ${cfg.medianBudget}s, p95 <= ${cfg.p95Budget}s (warning from ${cfg.medianWarn}s / ${cfg.p95Warn}s). Queue is reported separately.`,
    '',
    '| Metric | Runs | Median | p95 | Max |',
    '| --- | ---: | ---: | ---: | ---: |',
    row('Critical path (first job start to last job end)', critical),
    row('`test` job', test),
    row('Queue before first job', queue),
    '',
    '| Run | Source | Critical path | `test` | Queue |',
    '| --- | --- | ---: | ---: | ---: |',
    ...[...samples].sort((a, b) => b.critical - a.critical).slice(0, 10)
      .map(s => `| [${s.id}](https://github.com/${repo}/actions/runs/${s.id}) | \`${s.sha}\` | ${fmt(s.critical)} | ${fmt(s.test)} | ${fmt(s.queue)} |`),
    '',
    'Ten slowest runs shown.'
  ];
  return lines.join('\n') + '\n';
}

function gh(path) {
  return JSON.parse(execFileSync('gh', ['api', '--method', 'GET', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

export function collect({ repo, cfg, api = gh, now = new Date() }) {
  const since = new Date(now.getTime() - cfg.days * 86400000).toISOString().slice(0, 10);
  const base = `repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&status=success&per_page=100&created=%3E%3D${since}`;
  const runs = [];
  for (let page = 1; runs.length < cfg.maxRuns; page++) {
    const batch = api(`${base}&page=${page}`).workflow_runs || [];
    runs.push(...batch.filter(r => r.conclusion === 'success'));
    if (batch.length < 100) break;
  }
  const samples = [];
  let reruns = 0;
  for (const run of runs.slice(0, cfg.maxRuns)) {
    // A re-run mixes jobs of several attempts; it measures flakiness, not normal CI. Count it apart.
    if (run.run_attempt > 1) { reruns++; continue; }
    const jobs = api(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs || [];
    const m = measureRun(run, jobs);
    if (m) samples.push(m);
  }
  return { samples, reruns };
}

export function parseArgs(argv, env = {}) {
  const cfg = { ...DEFAULTS };
  const names = { '--days': 'days', '--max-runs': 'maxRuns', '--min-samples': 'minSamples', '--median-budget': 'medianBudget', '--p95-budget': 'p95Budget', '--median-warn': 'medianWarn', '--p95-warn': 'p95Warn' };
  let repo = env.GITHUB_REPOSITORY || 'borotj/Nootion';
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--repo') repo = argv[i + 1];
    else if (names[argv[i]]) {
      const v = Number(argv[i + 1]);
      if (!Number.isFinite(v) || v <= 0) throw Error('Invalid value for ' + argv[i]);
      cfg[names[argv[i]]] = v;
    } else throw Error('Unknown option ' + argv[i]);
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw Error('Invalid repository');
  return { repo, cfg };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { repo, cfg } = parseArgs(process.argv.slice(2), process.env);
  const { samples, reruns } = collect({ repo, cfg });
  const critical = summarize(samples, 'critical');
  const verdict = evaluate(critical, cfg);
  const out = renderSummary({ repo, cfg, samples, reruns, critical, test: summarize(samples, 'test'), queue: summarize(samples, 'queue'), verdict });
  process.stdout.write(out);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out);
  const msg = `CI duration ${verdict.level}: ${verdict.reasons.join('; ') || 'within budget'}`;
  if (verdict.level === 'fail') { console.log(`::error::${msg}`); process.exitCode = 1; }
  else if (verdict.level === 'warn') console.log(`::warning::${msg}`);
  else if (verdict.level === 'insufficient') console.log(`::notice::${msg}`);
}

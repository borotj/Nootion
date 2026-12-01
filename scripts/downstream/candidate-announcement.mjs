import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { announceById } from "./release-recovery.mjs";
import { evaluateRunV2 } from "./candidate-v2-shadow.mjs";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

const repository = "borotj/Nootion";
const image = "ghcr.io/borotj/nootion";
const sha = /^[0-9a-f]{40}$/;
const digest = /^sha256:[0-9a-f]{64}$/;
const expiry = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function candidateManifest({ revision, imageDigest, runId, review, baseline }, now = Date.now()) {
  if (!sha.test(revision) || !digest.test(imageDigest) || !Number.isSafeInteger(runId) || runId <= 0 ||
      !sha.test(baseline.stable_revision) || review.upstream_revision !== baseline.stable_revision ||
      review.status !== "approved" || review.scope !== "restricted-test-candidate-only" ||
      !Array.isArray(review.blockers) || review.blockers.length || !sha.test(review.reviewed_source) ||
      !/^[0-9a-f]{64}$/.test(review.apk_inventory_sha256) ||
      !Number.isSafeInteger(review.evidence_run) || review.evidence_run <= 0 ||
      !expiry.test(review.expires_at) || !Number.isFinite(Date.parse(review.expires_at)) ||
      Date.parse(review.expires_at) <= now) throw new Error("Invalid or expired candidate announcement");
  return { schema_version: 1, channel: "candidate", source_sha: revision,
    upstream_sha: baseline.stable_revision, image, digest: imageDigest, platform: "linux/amd64",
    security: { scope: review.scope, expires_at: review.expires_at, reviewed_source: review.reviewed_source,
      inventory_sha256: review.apk_inventory_sha256, evidence_run: review.evidence_run },
    workflow_run: runId };
}

export function existingRelease(releases, tag, revision) {
  const matches = releases.filter(r => r.tag_name === tag);
  if (matches.length > 1) throw new Error("Duplicate candidate releases");
  const release = matches[0];
  if (!release) return null;
  if (!release.prerelease || release.target_commitish !== revision ||
      !Array.isArray(release.assets) || release.assets.some(a => a.name !== "candidate.json") ||
      release.assets.length > 1 || (!release.draft && release.assets.length !== 1)) {
    throw new Error("Existing release does not match the candidate contract");
  }
  return release;
}

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 }).trim();
const api = (...args) => JSON.parse(gh("api", ...args));
const read = p => JSON.parse(readFileSync(p, "utf8"));
function verifyTag(tag, revision, required = false) {
  const refs = api("repos/" + repository + "/git/matching-refs/tags/" + tag);
  const exact = refs.find(r => r.ref === "refs/tags/" + tag);
  if ((!exact && required) || (exact && (exact.object.type !== "commit" || exact.object.sha !== revision))) {
    throw new Error("Candidate Git tag does not identify the exact source");
  }
}
// Bound network calls, preserve exact asset bytes, never forward credentials to redirects.
export function releaseApi({ tag, revision, token, guard }) {
  const base = "https://api.github.com/repos/" + repository;
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
    Authorization: "Bearer " + token, "User-Agent": "nootion-candidate-announcement" };
  async function request(url, { method = "GET", body, type, anonymous = false, binary = false, missing = false } = {}) {
    const h = { ...headers };
    if (anonymous) delete h.Authorization;
    if (type) h["Content-Type"] = type;
    if (binary) h.Accept = "application/octet-stream";
    let response = await fetch(url, { method, body, headers: h, redirect: "manual", signal: AbortSignal.timeout(15000) });
    if (binary && method === "GET" && [301, 302, 303, 307, 308].includes(response.status)) {
      const location = new URL(response.headers.get("location") ?? "", url);
      if (location.protocol !== "https:" || location.username || location.password || location.origin === new URL(url).origin) {
        throw Object.assign(new Error("Unsafe asset redirect"), { permanent: true });
      }
      response = await fetch(location, { redirect: "error", signal: AbortSignal.timeout(15000) });
    }
    if (missing && response.status === 404) return null;
    if (!response.ok) throw Object.assign(new Error("GitHub release API returned " + response.status),
      { permanent: response.status < 500 && response.status !== 429 });
    return binary ? Buffer.from(await response.arrayBuffer()) : response.json();
  }
  const json = (url, method, data) => request(url, { method, body: JSON.stringify(data), type: "application/json" });
  return {
    async list() {
      const result = [];
      for (let page = 1; page <= 20; page++) {
        const batch = await request(base + "/releases?per_page=100&page=" + page);
        if (!Array.isArray(batch)) throw Object.assign(new Error("Malformed releases response"), { permanent: true });
        result.push(...batch);
        if (batch.length < 100) return result;
      }
      throw Object.assign(new Error("Release discovery pagination bound exceeded"), { permanent: true });
    },
    create: () => json(base + "/releases", "POST", { tag_name: tag, target_commitish: revision, draft: true,
      prerelease: true, make_latest: "false", name: "Restricted candidate " + revision.slice(0, 12),
      body: "Restricted test candidate only. Not a stable release or deployment approval. See candidate.json and the downstream release policy." }),
    get: id => request(base + "/releases/" + id, { missing: true }),
    upload: (id, bytes) => request("https://uploads.github.com/repos/" + repository + "/releases/" + id + "/assets?name=candidate.json",
      { method: "POST", body: bytes, type: "application/json" }),
    download: id => request(base + "/releases/assets/" + id, { binary: true, missing: true }),
    publish: id => json(base + "/releases/" + id, "PATCH", { draft: false, make_latest: "false" }),
    publicByTag: () => request(base + "/releases/tags/" + tag, { anonymous: true, missing: true }),
    verifyTag: required => verifyTag(tag, revision, required),
    guard
  };
}
// A previous run that could have written a draft must be recovered, not recreated.
// Bound enumeration; inability to prove absence only disables creation.
function firstAnnouncementAttempt(env, revision) {
  if (env.GITHUB_RUN_ATTEMPT !== "1") return false;
  try {
    const root = "repos/" + repository + "/actions/";
    const response = api(root + "workflows/ci.yml/runs?head_sha=" + revision + "&per_page=100");
    if (!Array.isArray(response.workflow_runs) || response.total_count !== response.workflow_runs.length ||
        !response.workflow_runs.some(r => r.id === Number(env.GITHUB_RUN_ID))) return false;
    for (const run of response.workflow_runs) {
      if (run.id === Number(env.GITHUB_RUN_ID) || run.head_branch !== "develop" ||
          !["push", "workflow_dispatch"].includes(run.event)) continue;
      if (run.status !== "completed" || !Number.isSafeInteger(run.run_attempt) ||
          run.run_attempt < 1 || run.run_attempt > 10) return false;
      for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
        const jobs = api(root + "runs/" + run.id + "/attempts/" + attempt + "/jobs?per_page=100");
        if (!Array.isArray(jobs.jobs) || jobs.total_count !== jobs.jobs.length) return false;
        const announcements = jobs.jobs.filter(j => j.name === "announce");
        if (announcements.length !== 1 || announcements[0].conclusion !== "skipped") return false;
      }
    }
    return true;
  } catch { return false; }
}
async function main() {
  const env = process.env;
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== "refs/heads/develop" ||
      env.GITHUB_ACTOR !== env.GITHUB_REPOSITORY_OWNER || env.TRIGGERING_ACTOR !== env.GITHUB_REPOSITORY_OWNER ||
      env.REVISION !== env.GITHUB_SHA || !["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME) || !env.GH_TOKEN) {
    throw new Error("Unauthorized candidate announcement context");
  }
  const input = { revision: env.REVISION, imageDigest: env.IMAGE_DIGEST, runId: Number(env.GITHUB_RUN_ID),
    review: read("docs/downstream/security-review.json"), baseline: read("docs/downstream/baseline.json") };
  const control = read("docs/downstream/candidate-delivery.json");
  if (!["v1", "v2"].includes(control.mode) || control.mode !== env.CANDIDATE_POLICY) throw new Error("Candidate policy mismatch");
  const evaluate = async () => {
    if (control.mode === "v1") return candidateManifest(input);
    const result = await evaluateRunV2({ revision: input.revision, token: env.GH_TOKEN, runId: input.runId,
      phase: "announce", imageDigest: input.imageDigest, expectedImageId: env.EXPECTED_ID });
    if (!result.eligible || !result.manifest) throw new Error("V2 announcement rejected");
    return result.manifest;
  };
  const manifest = await evaluate();
  const tag = "candidate-" + manifest.source_sha;
  const guard = async () => {
    if (!isDeepStrictEqual(await evaluate(), manifest)) throw new Error("Candidate evidence changed");
    if (api("repos/" + repository + "/branches/develop").commit.sha !== input.revision) {
      throw new Error("Candidate source is no longer the current integration head");
    }
    gh("attestation", "verify", "oci://" + image + "@" + input.imageDigest, "--repo", repository,
      "--signer-workflow", repository + "/.github/workflows/ci.yml", "--source-ref", "refs/heads/develop", "--source-digest", input.revision);
  };
  const client = releaseApi({ tag, revision: input.revision, token: env.GH_TOKEN, guard });
  await announceById({ api: client, tag, revision: input.revision, allowCreate: firstAnnouncementAttempt(env, input.revision), content: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") });
  console.log("Announced " + tag + " / " + manifest.digest);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}

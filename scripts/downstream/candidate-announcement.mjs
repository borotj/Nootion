import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
function main() {
  const env = process.env;
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== "refs/heads/develop" ||
      env.GITHUB_ACTOR !== env.GITHUB_REPOSITORY_OWNER || env.TRIGGERING_ACTOR !== env.GITHUB_REPOSITORY_OWNER ||
      env.REVISION !== env.GITHUB_SHA || !["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME)) {
    throw new Error("Unauthorized candidate announcement context");
  }
  const input = { revision: env.REVISION, imageDigest: env.IMAGE_DIGEST, runId: Number(env.GITHUB_RUN_ID),
    review: read("docs/downstream/security-review.json"), baseline: read("docs/downstream/baseline.json") };
  const manifest = candidateManifest(input);
  const tag = "candidate-" + manifest.source_sha;
  const dir = mkdtempSync(join(tmpdir(), "nootion-candidate-"));
  const file = join(dir, "candidate.json");
  const content = JSON.stringify(manifest, null, 2) + "\n";
  try {
    verifyTag(tag, manifest.source_sha);
    const list = () => api("--paginate", "--slurp", "repos/" + repository + "/releases?per_page=100").flat();
    let release = existingRelease(list(), tag, manifest.source_sha);
    if (!release) {
      gh("release", "create", tag, "--repo", repository, "--target", manifest.source_sha,
        "--draft", "--prerelease", "--latest=false", "--title", "Restricted candidate " + manifest.source_sha.slice(0, 12),
        "--notes", "Restricted test candidate only. Not a stable release or deployment approval. See candidate.json and the downstream release policy.");
      release = existingRelease(list(), tag, manifest.source_sha);
      if (!release?.draft) throw new Error("Candidate draft not created");
    }
    if (release.assets.length) {
      gh("release", "download", tag, "--repo", repository, "--pattern", "candidate.json", "--dir", dir);
      if (readFileSync(file, "utf8") !== content) throw new Error("Existing candidate metadata differs; never overwrite");
    } else {
      writeFileSync(file, content);
      gh("release", "upload", tag, file, "--repo", repository);
    }
    candidateManifest(input); // Recheck expiry immediately before making discovery public.
    if (release.draft) gh("release", "edit", tag, "--repo", repository, "--draft=false", "--latest=false");
    verifyTag(tag, manifest.source_sha, true);
    const final = existingRelease(list(), tag, manifest.source_sha);
    if (!final || final.draft || final.assets.length !== 1) throw new Error("Candidate announcement not complete");
    console.log("Announced " + tag + " / " + manifest.digest);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (err) { console.error(err.message); process.exitCode = 1; }
}

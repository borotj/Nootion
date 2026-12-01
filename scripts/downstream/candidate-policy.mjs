import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checkControl, checkEnvelopeRecord } from "./candidate-v2-gate.mjs";
import { checkDirectControl, riskHash, unexpired } from "./direct-gate.mjs";
import { riskFingerprint } from "./candidate-v2-shadow.mjs";

const sha = /^[0-9a-f]{40}$/;
const reviewPaths = new Set([
  "docs/downstream/security-review.json",
  "docs/downstream/SECURITY-REVIEW.md",
  "docs/MCP.md",
]);

export function candidateRequest(env) {
  return env.GITHUB_REPOSITORY === "borotj/Nootion" &&
    env.REF === "refs/heads/develop" &&
    Boolean(env.OWNER) && env.ACTOR === env.OWNER && env.TRIGGERING_ACTOR === env.OWNER &&
    (env.EVENT === "push" || (env.EVENT === "workflow_dispatch" &&
      env.PURPOSE === "publish" && sha.test(env.REQUESTED ?? "") && env.REQUESTED === env.GITHUB_SHA));
}

export function checkReview(review, baseline, now, changedPaths, ancestor) {
  if (review.status !== "approved" || !Array.isArray(review.blockers) || review.blockers.length ||
      review.scope !== "restricted-test-candidate-only" ||
      !Array.isArray(review.accepted_residual_risks) || !review.accepted_residual_risks.length ||
      !sha.test(review.reviewed_source ?? "") || !sha.test(review.upstream_revision ?? "") ||
      baseline.stable_revision !== review.upstream_revision ||
      !Number.isSafeInteger(review.evidence_run) || review.evidence_run <= 0 ||
      !/^[0-9a-f]{64}$/.test(review.apk_inventory_sha256 ?? "") ||
      !review.node_version || !review.node_openssl || !review.embedded_sqlite) {
    throw new Error("Missing or blocked restricted security approval.");
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(review.expires_at ?? "") ||
      !Number.isFinite(Date.parse(review.expires_at)) || Date.parse(review.expires_at) <= now) {
    throw new Error("Restricted security approval expired or invalid.");
  }
  if (!ancestor || changedPaths.some(path => !reviewPaths.has(path))) {
    throw new Error("Reviewed source changed; a new security review is required.");
  }
}

export function directPrepareRequest(env) {
  return (candidateRequest(env) && env.EVENT === "push") || (candidateRequest({ ...env, PURPOSE: "publish" }) && env.EVENT === "workflow_dispatch" && env.PURPOSE === "prepare");
}

function main(env) {
  const output = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + "=" + value + "\n");
  output("direct", "false");
  if (!candidateRequest(env) && !directPrepareRequest(env)) { output("eligible", "false"); output("policy", "none"); return; }
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  try {
    const control = JSON.parse(readFileSync("docs/downstream/candidate-delivery.json", "utf8"));
    const envelopePath = "docs/downstream/restricted-envelope.json";
    const envelope = existsSync(envelopePath) ? JSON.parse(readFileSync(envelopePath, "utf8")) : null;
    if (control.mode === "direct") {
      checkDirectControl(control, JSON.parse(readFileSync("docs/downstream/direct-revocations.json", "utf8")), envelope);
      if (!directPrepareRequest(env) || git("rev-parse", "HEAD").trim() !== env.GITHUB_SHA || !unexpired(Date.now()) ||
          riskFingerprint(JSON.parse(readFileSync("docs/downstream/security-review.json", "utf8"))) !== riskHash) throw Error("Direct preparation not authorized");
      output("eligible", "false"); // Never enter historical registry/release jobs.
      output("policy", "direct");
      output("direct", "true");
      return;
    }
    if (!candidateRequest(env)) throw Error("Direct preparation requires direct mode");
    const mode = checkControl(control, envelope);
    if (git("rev-parse", "HEAD").trim() !== env.GITHUB_SHA) throw new Error("Wrong integrated revision");
    if (mode === "v2") {
      checkEnvelopeRecord(envelope);
      // Provisional archive preparation only: the separate read-only v2 gate must approve
      // full CI, exact image evidence and the complete live decision history before any write.
      const expires = Date.parse(envelope.expires_at);
      if (envelope.status !== "approved" || !Number.isFinite(expires) ||
          expires <= Date.now() || expires > Date.parse("2026-12-14T00:00:00Z")) {
        throw new Error("Restricted envelope unavailable or expired");
      }
      const paths = git("diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD").split("\0").filter(Boolean);
      if (paths.some(p => p === "docs/downstream/candidate-delivery.json" || p === envelopePath)) {
        throw new Error("Control transitions do not publish candidates");
      }
      output("policy", "v2");
      output("expires_at", envelope.expires_at);
      output("eligible", "true");
      appendFileSync(env.GITHUB_STEP_SUMMARY, "Provisional v2 archive preparation; publication requires separate live evidence gate.\n");
      return;
    }
    const review = JSON.parse(readFileSync("docs/downstream/security-review.json", "utf8"));
    const baseline = JSON.parse(readFileSync("docs/downstream/baseline.json", "utf8"));
    if (!sha.test(review.reviewed_source ?? "") || git("rev-parse", "HEAD").trim() !== env.GITHUB_SHA) {
      throw new Error("Invalid reviewed or tested source.");
    }
    git("merge-base", "--is-ancestor", review.reviewed_source, "HEAD");
    const paths = git("diff", "--name-only", "--no-renames", "-z", review.reviewed_source, "HEAD").split("\0").filter(Boolean);
    checkReview(review, baseline, Date.now(), paths, true);
    output("policy", "v1");
    output("expires_at", review.expires_at);
    output("eligible", "true");
    appendFileSync(env.GITHUB_STEP_SUMMARY, "Restricted candidate eligible subject to full CI and exact runtime inventory.\n");
  } catch (err) {
    output("eligible", "false");
    output("policy", "none");
    const message = "Candidate publication blocked: " + (err instanceof Error ? err.message : "invalid review");
    appendFileSync(env.GITHUB_STEP_SUMMARY, message + "\n");
    console.warn(message);
    if (env.EVENT === "workflow_dispatch") process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.env);

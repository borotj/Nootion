// Inactive v2 contract primitives. No caller may treat fixture assertions as live evidence.
// Activation requires trusted Git/API adapters, protected policy, consumer readiness and owner approval.
import { isDeepStrictEqual } from "node:util";
const sha = v => typeof v === "string" && /^[0-9a-f]{40}$/.test(v);
const hash = v => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const id = v => Number.isSafeInteger(v) && v > 0;
const sameOwner = (a, b) => !!a && !!b && id(b.id) && typeof b.login === "string" && b.login.length > 0 && a.id === b.id && a.login === b.login;
const need = (condition, message) => { if (!condition) throw new Error(message); };
const expiryLimit = Date.parse("2026-12-14T00:00:00Z");
const semanticKeys = ["complete", "interface_unchanged", "authorization_unchanged", "sensitive_inputs_unchanged",
  "execution_unchanged", "security_tests_preserved"];
const validSemantic = value => !!value && semanticKeys.every(k => value[k] === true);
export function evaluateEnvelope({ current, envelope, approval, owner, revocations, complete, now }) {
  need(complete === true && Number.isFinite(now) && current && envelope && approval && Array.isArray(revocations),
    "Incomplete live evidence");
  need(envelope.schema_version === 2 && envelope.status === "approved" && envelope.scope === "restricted-test-candidate-only" &&
    typeof envelope.id === "string" && /^[a-z0-9-]{1,80}$/.test(envelope.id) && id(envelope.owner_id) &&
    envelope.owner_id === owner?.id && id(envelope.decision_id) && sha(envelope.anchor) && id(envelope.evidence_run),
    "Invalid envelope");
  const expires = Date.parse(envelope.expires_at);
  need(typeof envelope.expires_at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(envelope.expires_at) &&
    Number.isFinite(expires) && expires <= expiryLimit && now < expires, "Expired or extended envelope");
  need(sha(current.source) && current.current_head === current.source && sha(current.upstream) && current.upstream === envelope.upstream &&
    hash(current.envelope_hash), "Stale source or invalid envelope binding");
  for (const k of ["protected_hash", "runtime_hash", "policy_hash", "risk_hash"]) {
    need(hash(envelope[k]) && envelope[k] === current[k], "Fingerprint mismatch: " + k);
  }
  need(approval.id === envelope.decision_id && sameOwner(approval.user, owner) && approval.immutable === true &&
    approval.action === "activate" && approval.envelope_id === envelope.id && approval.envelope_hash === current.envelope_hash,
    "No exact owner activation decision");
  need(!revocations.some(r => r?.envelope_id === envelope.id &&
    (r.action === "revoke" || !r.action) && sameOwner(r.user, owner)), "Envelope revoked");
}
export function classifyChange({ paths, semantic, protectedUnchanged }) {
  if (protectedUnchanged !== true || !validSemantic(semantic) || !Array.isArray(paths) || !paths.length) return "elevated";
  // A conservative path constraint is necessary, never sufficient. Unknowns escalate.
  return paths.every(p => typeof p === "string" && !p.includes("..") &&
    (/^apps\/web\/src\/[A-Za-z0-9_./-]+\.(tsx?|css)$/.test(p) || p === "docs/MCP.md" || p === "docs/API.md"))
    ? "ordinary" : "elevated";
}
export function validateIntegratedReview({ merge, prs, decisions, owner, envelope, envelopeHash, classification, complete }) {
  need(complete === true && classification === "ordinary" && merge && sha(merge.sha) && sha(merge.tree) &&
    Array.isArray(merge.parents) && merge.parents.length === 2 && merge.parents.every(sha) &&
    Array.isArray(prs) && prs.length === 1 && Array.isArray(decisions) && hash(envelopeHash), "Ambiguous integration");
  const pr = prs[0];
  need(id(pr.number) && pr.repository === "borotj/Nootion" && pr.merged === true && pr.base === "develop" &&
    pr.merge_sha === merge.sha && pr.base_sha === merge.parents[0] && pr.head_sha === merge.parents[1] &&
    pr.head_tree === merge.tree && sameOwner(pr.merged_by, owner), "Unreviewed merge identity");
  const matches = decisions.filter(d => d?.action === "ordinary-merge" && sameOwner(d.user, owner));
  need(matches.length === 1, "Missing or ambiguous owner review");
  const d = matches[0];
  need(id(d.id) && d.immutable === true && d.envelope_id === envelope.id && d.envelope_hash === envelopeHash &&
    d.pr === pr.number && d.base === pr.base_sha && d.head === pr.head_sha && d.tree === pr.head_tree &&
    validSemantic(d.semantic) && id(d.evidence_run), "Stale or incomplete semantic review");
  return d;
}
export function makeManifestV2({ current, envelope, decision, imageDigest, runId, integrated, artifact, imageId }) {
  need(current && envelope && decision && integrated && sha(current.source) && sha(current.upstream) &&
    integrated.sha === current.source && sha(integrated.tree) && integrated.tree === decision.tree &&
    Array.isArray(integrated.parents) && integrated.parents.length === 2 && integrated.parents[0] === decision.base &&
    integrated.parents[1] === decision.head && sha(decision.base) && sha(decision.head) &&
    id(decision.id) && id(decision.pr) && id(decision.evidence_run) && id(runId) &&
    id(artifact?.id) && /^sha256:[0-9a-f]{64}$/.test(artifact.digest) && artifact.workflow_run?.id === runId &&
    artifact.workflow_run.head_sha === current.source && /^sha256:[0-9a-f]{64}$/.test(imageId) &&
    id(envelope.anchor_artifact_id) && /^sha256:[0-9a-f]{64}$/.test(envelope.anchor_archive_digest) &&
    /^sha256:[0-9a-f]{64}$/.test(imageDigest) && hash(current.runtime_hash) && hash(current.envelope_hash) &&
    hash(current.protected_hash) && hash(current.policy_hash) && hash(current.risk_hash) &&
    envelope.scope === "restricted-test-candidate-only" && sha(envelope.anchor) && id(envelope.evidence_run) &&
    id(envelope.decision_id) && envelope.upstream === current.upstream &&
    decision.envelope_id === envelope.id && decision.envelope_hash === current.envelope_hash &&
    envelope.runtime_hash === current.runtime_hash && envelope.protected_hash === current.protected_hash &&
    envelope.policy_hash === current.policy_hash && envelope.risk_hash === current.risk_hash, "Incomplete v2 candidate binding");
  return { schema_version: 2, channel: "candidate", source_sha: current.source, upstream_sha: current.upstream,
    image: "ghcr.io/borotj/nootion", digest: imageDigest, platform: "linux/amd64", workflow_run: runId,
    security: { envelope_id: envelope.id, envelope_sha256: current.envelope_hash, scope: envelope.scope,
      expires_at: envelope.expires_at, anchor_source: envelope.anchor, anchor_evidence_run: envelope.evidence_run,
      anchor_artifact_id: envelope.anchor_artifact_id, anchor_archive_digest: envelope.anchor_archive_digest,
      activation_decision: envelope.decision_id, risk_sha256: current.risk_hash, policy_sha256: current.policy_hash },
    review: { pr: decision.pr, decision_id: decision.id, base_sha: decision.base, head_sha: decision.head,
      tree_sha: decision.tree, pr_evidence_run: decision.evidence_run },
    evidence: { source_sha: current.source, run: runId, runtime_sha256: current.runtime_hash,
      protected_sha256: current.protected_hash, digest: imageDigest, tested_image_id: imageId,
      artifact_id: artifact.id, archive_digest: artifact.digest } };
}
// The expected input must come from independently verified live evidence, not from the manifest.
export function validateManifestV2(manifest, verifiedInput) {
  need(isDeepStrictEqual(manifest, makeManifestV2(verifiedInput)), "Manifest differs from independently verified evidence");
}

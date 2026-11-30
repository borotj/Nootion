import test from "node:test";
import assert from "node:assert/strict";
import { evaluateEnvelope, validateIntegratedReview, classifyChange, validateManifestV2, makeManifestV2 } from "./restricted-envelope.mjs";
const sha = n => n.repeat(40), hash = n => n.repeat(64);
const now = Date.parse("2026-11-30T12:00:00Z");
const owner = { login: "maintainer", id: 42 };
const current = { source: sha("a"), upstream: sha("b"), protected_hash: hash("c"), runtime_hash: hash("d"),
  envelope_hash: hash("e"), policy_hash: hash("f"), risk_hash: hash("1"), current_head: sha("a") };
const envelope = { schema_version: 2, id: "restricted-fixture", status: "approved", scope: "restricted-test-candidate-only",
  expires_at: "2026-12-14T00:00:00Z", upstream: current.upstream, anchor: sha("2"), evidence_run: 12,
  protected_hash: current.protected_hash, runtime_hash: current.runtime_hash, policy_hash: current.policy_hash, risk_hash: current.risk_hash,
  owner_id: owner.id, decision_id: 33, anchor_artifact_id: 14, anchor_archive_digest: 'sha256:' + hash('8') };
const approval = { id: 33, user: owner, envelope_id: envelope.id, envelope_hash: current.envelope_hash, action: "activate", immutable: true };
const context = { current, envelope, approval, owner, revocations: [], complete: true, now };
test("exact envelope and runtime remain mandatory; missing evidence fails closed", () => {
  assert.doesNotThrow(() => evaluateEnvelope(context));
  for (const key of ["upstream", "protected_hash", "runtime_hash", "policy_hash", "risk_hash", "envelope_hash", "current_head"]) {
    assert.throws(() => evaluateEnvelope({ ...context, current: { ...current, [key]: sha("0") } }));
  }
  for (const changes of [{ status: "revoked" }, { expires_at: "2026-12-15T00:00:00Z" }, { expires_at: "invalid" }, { scope: "stable" }]) {
    assert.throws(() => evaluateEnvelope({ ...context, envelope: { ...envelope, ...changes } }));
  }
  assert.throws(() => evaluateEnvelope({ ...context, now: Date.parse(envelope.expires_at) }));
  assert.throws(() => evaluateEnvelope({ ...context, complete: false }));
  assert.throws(() => evaluateEnvelope({ ...context, revocations: [{ user: owner, envelope_id: envelope.id, action: "revoke" }] }));
  assert.throws(() => evaluateEnvelope({ ...context, approval: { ...approval, user: { ...owner, id: 99 } } }));
});
const semantic = { complete: true, interface_unchanged: true, authorization_unchanged: true, sensitive_inputs_unchanged: true,
  execution_unchanged: true, security_tests_preserved: true };
test("paths are not sufficient; changed contracts and unknowns escalate", () => {
  const ordinary = { paths: ["apps/web/src/example.tsx"], semantic, protectedUnchanged: true };
  assert.equal(classifyChange(ordinary), "ordinary");
  for (const key of Object.keys(semantic)) assert.equal(classifyChange({ ...ordinary, semantic: { ...semantic, [key]: false } }), "elevated");
  assert.equal(classifyChange({ ...ordinary, protectedUnchanged: false }), "elevated");
  for (const path of ["pnpm-lock.yaml", "docker/Dockerfile", ".github/workflows/ci.yml", "scripts/downstream/anything.mjs",
    "apps/server/migrations/0001.sql", "apps/server/package.json", "docs/downstream/security-review.json", "unknown/file"]) {
    assert.equal(classifyChange({ ...ordinary, paths: [path] }), "elevated");
  }
});
const merge = { sha: current.source, parents: [sha("3"), sha("4")], tree: sha("5") };
const pr = { number: 44, merged: true, base: "develop", base_sha: sha("3"), head_sha: sha("4"), merge_sha: merge.sha,
  head_tree: merge.tree, merged_by: owner, repository: "borotj/Nootion" };
const decision = { id: 55, user: owner, immutable: true, envelope_id: envelope.id, envelope_hash: current.envelope_hash,
  action: "ordinary-merge", pr: pr.number, base: pr.base_sha, head: pr.head_sha, tree: pr.head_tree, semantic, evidence_run: 23 };
test("review binds exact integration and authenticated decision, not just label", () => {
  const ctx = { merge, prs: [pr], decisions: [decision], owner, envelope, envelopeHash: current.envelope_hash, classification: "ordinary", complete: true };
  assert.equal(validateIntegratedReview(ctx).id, 55);
  for (const change of [{ prs: [] }, { prs: [pr, pr] }, { decisions: [] }, { decisions: [decision, decision] },
    { classification: "elevated" }, { complete: false }, { merge: { ...merge, parents: [sha("3")] } },
    { decisions: [{ ...decision, head: sha("0") }] }, { decisions: [{ ...decision, immutable: false }] },
    { decisions: [{ ...decision, user: { ...owner, id: 99 } }] }]) assert.throws(() => validateIntegratedReview({ ...ctx, ...change }));
});
test("manifest v2 binds actual source, full evidence and exact review separately from historical anchor", () => {
  const input = { current, envelope, decision, imageDigest: "sha256:" + hash("9"), runId: 99, integrated: merge, artifact: {id: 77, digest: 'sha256:' + hash('7'), workflow_run: {id: 99, head_sha: current.source}}, imageId: 'sha256:' + hash('6') };
  const manifest = makeManifestV2(input);
  assert.equal(manifest.schema_version, 2);
  assert.equal(manifest.source_sha, current.source);
  assert.equal(manifest.security.anchor_source, envelope.anchor);
  assert.equal(manifest.evidence.source_sha, current.source);
  assert.doesNotThrow(() => validateManifestV2(manifest, input));
  for (const m of [{ ...manifest, schema_version: 3 }, { ...manifest, digest: "latest" },
    { ...manifest, security: { ...manifest.security, reviewed_source: current.source } },
    { ...manifest, evidence: { ...manifest.evidence, source_sha: sha("0") } },
    { ...manifest, evidence: { ...manifest.evidence, run: null } }]) assert.throws(() => validateManifestV2(m, input));
});

import test from "node:test";
import assert from "node:assert/strict";
import { candidateManifest, existingRelease } from "./candidate-announcement.mjs";
const revision = "a".repeat(40), upstream = "b".repeat(40);
const input = { revision, imageDigest: "sha256:" + "c".repeat(64), runId: 123,
  baseline: { stable_revision: upstream }, review: { upstream_revision: upstream, status: "approved",
    scope: "restricted-test-candidate-only", blockers: [], reviewed_source: revision,
    apk_inventory_sha256: "d".repeat(64), evidence_run: 12, expires_at: "2026-12-14T00:00:00Z" } };
const now = Date.parse("2026-11-30T12:00:00Z");
test("manifest binds digest, source, upstream, run and restricted security expiry", () => {
  const m = candidateManifest(input, now);
  assert.equal(m.channel, "candidate");
  assert.equal(m.source_sha, revision);
  assert.equal(m.upstream_sha, upstream);
  assert.equal(m.digest, input.imageDigest);
  assert.equal(m.security.expires_at, input.review.expires_at);
  assert.equal(m.workflow_run, 123);
  for (const change of [{ status: "open" }, { blockers: ["blocked"] }, { scope: "stable" },
    { expires_at: "invalid" }, { expires_at: "2026-11-30T12:00:00Z" }, { upstream_revision: revision }]) {
    assert.throws(() => candidateManifest({ ...input, review: { ...input.review, ...change } }, now));
  }
  assert.throws(() => candidateManifest({ ...input, imageDigest: "latest" }, now));
});
test("announcement may resume matching drafts but rejects inconsistent or public incomplete releases", () => {
  const tag = "candidate-" + revision;
  const draft = { tag_name: tag, target_commitish: revision, prerelease: true, draft: true, assets: [] };
  assert.equal(existingRelease([], tag, revision), null);
  assert.equal(existingRelease([draft], tag, revision), draft);
  const published = { ...draft, draft: false, assets: [{ name: "candidate.json" }] };
  assert.equal(existingRelease([published], tag, revision), published);
  for (const changed of [{ prerelease: false }, { target_commitish: "develop" }, { draft: false },
    { assets: [{ name: "unknown.json" }] }, { assets: [{ name: "candidate.json" }, { name: "candidate.json" }] }]) {
    assert.throws(() => existingRelease([{ ...draft, ...changed }], tag, revision));
  }
  assert.throws(() => existingRelease([draft, draft], tag, revision));
});

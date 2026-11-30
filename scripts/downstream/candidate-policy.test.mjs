import test from "node:test";
import assert from "node:assert/strict";
import { candidateRequest, checkReview } from "./candidate-policy.mjs";

const revision = "a".repeat(40);
const upstream = "b".repeat(40);
const env = { GITHUB_REPOSITORY: "borotj/Nootion", REF: "refs/heads/develop",
  OWNER: "maintainer", ACTOR: "maintainer", TRIGGERING_ACTOR: "maintainer",
  EVENT: "push", GITHUB_SHA: revision };
const now = Date.parse("2026-11-30T12:00:00Z");
const baseline = { stable_revision: upstream };
const review = { status: "approved", blockers: [], scope: "restricted-test-candidate-only",
  accepted_residual_risks: [{ component: "fixture" }], reviewed_source: revision,
  upstream_revision: upstream, evidence_run: 123, expires_at: "2026-12-14T00:00:00Z",
  apk_inventory_sha256: "c".repeat(64), node_version: "v26.0.0", node_openssl: "3.5.0",
  embedded_sqlite: "3.54.0" };

test("only owner integration pushes and exact owner publication retries can publish", () => {
  assert.equal(candidateRequest(env), true);
  const retry = { ...env, EVENT: "workflow_dispatch", PURPOSE: "publish", REQUESTED: revision };
  assert.equal(candidateRequest(retry), true);
  for (const changes of [{ EVENT: "pull_request" }, { EVENT: "pull_request_target" }, { EVENT: "schedule" },
    { REF: "refs/heads/main" }, { REF: "refs/heads/sync/upstream-v1.2.3" },
    { ACTOR: "other" }, { TRIGGERING_ACTOR: "other" }, { OWNER: "" },
    { GITHUB_REPOSITORY: "example/Nootion" }]) assert.equal(candidateRequest({ ...env, ...changes }), false);
  assert.equal(candidateRequest({ ...retry, PURPOSE: "validate" }), false);
  assert.equal(candidateRequest({ ...retry, REQUESTED: upstream }), false);
});

test("only approved unexpired source and explicitly allowed documentation changes qualify", () => {
  assert.doesNotThrow(() => checkReview(review, baseline, now, [], true));
  assert.doesNotThrow(() => checkReview(review, baseline, now, ["docs/MCP.md", "docs/downstream/security-review.json"], true));
  for (const path of ["apps/server/src/mcp.ts", "apps/server/test/mcp.test.ts", "pnpm-lock.yaml",
    "docker/Dockerfile", ".github/workflows/ci.yml", "scripts/downstream/candidate-policy.mjs",
    "docs/downstream/baseline.json"]) assert.throws(() => checkReview(review, baseline, now, [path], true), /source changed/);
  assert.throws(() => checkReview(review, baseline, now, [], false), /source changed/);
  assert.throws(() => checkReview(review, { stable_revision: revision }, now, [], true));
  for (const changes of [{ status: "open" }, { blockers: ["review"] }, { accepted_residual_risks: [] },
    { scope: "stable" }, { expires_at: "invalid" }, { expires_at: "2026-11-30T12:00:00Z" },
    { apk_inventory_sha256: "" }, { evidence_run: null }]) assert.throws(() => checkReview({ ...review, ...changes }, baseline, now, [], true));
});

test('retiring v2 cannot reuse a historical v1 exact-source review', () => {
  const controlPaths = ['docs/downstream/candidate-delivery.json','docs/downstream/restricted-envelope.json'];
  assert.throws(()=>checkReview(review,baseline,now,controlPaths,true),/source changed/);
  assert.throws(()=>checkReview(review,baseline,now,[...controlPaths,'docs/downstream/security-review.json'],true),/source changed/);
  assert.throws(()=>checkReview(review,baseline,now,[],false),/source changed/);
});

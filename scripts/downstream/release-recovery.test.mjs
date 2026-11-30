import test from "node:test";
import assert from "node:assert/strict";
import { announceById } from "./release-recovery.mjs";

const revision = "a".repeat(40);
const tag = "candidate-" + revision;
const bytes = Buffer.from('{"schema_version":1}\n');
function fixture(options = {}) {
  let release = options.initial ? structuredClone(options.initial) : null;
  let stored = options.stored ?? null;
  const calls = [];
  const snapshot = () => structuredClone(release);
  const api = {
    async list() { calls.push("list"); return release && !options.hideList ? [snapshot()] : []; },
    async create() {
      calls.push("create");
      release = { id: 42, tag_name: tag, target_commitish: revision, draft: true, prerelease: true, assets: [] };
      if (options.lostCreate) throw Error("lost create response");
      return snapshot();
    },
    async get(id) { calls.push("get:" + id); assert.equal(id, 42); return snapshot(); },
    async upload(id, data) {
      calls.push("upload:" + id); stored = Buffer.from(data);
      release.assets = [{ id: 7, name: "candidate.json", state: "uploaded", size: stored.length }];
      if (options.lostUpload) throw Error("lost upload response");
    },
    async download(id) { calls.push("download:" + id); assert.equal(id, 7); return stored; },
    async publish(id) { calls.push("publish:" + id); release.draft = false; if (options.lostPublish) throw Error("lost publish response"); },
    async publicByTag() { calls.push("public"); return snapshot(); },
    async verifyTag(required) { calls.push("tag:" + required); },
    async guard() { calls.push("guard"); if (options.revoke && calls.filter(c => c === "guard").length >= 3) throw Error("revoked"); }
  };
  return { api, calls, state: snapshot };
}
const draft = { id: 42, tag_name: tag, target_commitish: revision, draft: true, prerelease: true, assets: [] };
const run = f => announceById({ api: f.api, tag, revision, content: bytes, delays: [0, 0], sleep: async () => {} });
test("authoritative create ID survives delayed list visibility", async () => {
  const f = fixture({ hideList: true });
  await run(f);
  assert.equal(f.state().draft, false);
  assert.equal(f.calls.filter(c => c === "create").length, 1);
  assert.equal(f.calls.filter(c => c === "upload:42").length, 1);
  assert.equal(f.calls.filter(c => c === "publish:42").length, 1);
});
test("lost create, upload and publish responses reconcile, never repeat writes", async () => {
  const f = fixture({ lostCreate: true, lostUpload: true, lostPublish: true });
  await run(f);
  for (const c of ["create", "upload:42", "publish:42"]) assert.equal(f.calls.filter(x => x === c).length, 1);
});
test("existing complete candidate is idempotent and existing assets are never overwritten", async () => {
  const initial = { ...draft, draft: false, assets: [{ id: 7, name: "candidate.json", state: "uploaded", size: bytes.length }] };
  const f = fixture({ initial, stored: bytes });
  await run(f);
  assert.ok(!f.calls.some(c => /^(create|upload|publish)/.test(c)));
  const bad = fixture({ initial, stored: Buffer.from("wrong") });
  await assert.rejects(run(bad));
  assert.ok(!bad.calls.some(c => /^(create|upload|publish)/.test(c)));
});
test("reject duplicate, foreign, incomplete, wrong target and ambiguous create without repeating writes", async () => {
  for (const initial of [
    { ...draft, target_commitish: "develop" },
    { ...draft, assets: [{ id: 7, name: "foreign.json" }] },
    { ...draft, draft: false },
    { ...draft, assets: [{ id: 7, name: "candidate.json", state: "starter", size: 0 }] }
  ]) {
    const f = fixture({ initial });
    await assert.rejects(run(f));
    assert.ok(!f.calls.some(c => /^(create|upload|publish)/.test(c)));
  }
  const duplicate = fixture({ initial: draft });
  duplicate.api.list = async () => [draft, draft];
  await assert.rejects(run(duplicate));
  const unknown = fixture({ lostCreate: true, hideList: true });
  await assert.rejects(run(unknown));
  assert.equal(unknown.calls.filter(c => c === "create").length, 1);
  assert.ok(!unknown.calls.includes("upload:42"));
});
test("live revocation prevents finalization, and retry resumes without build or image publication", async () => {
  const f = fixture({ revoke: true });
  await assert.rejects(run(f), /revoked/);
  assert.equal(f.state().draft, true);
  assert.ok(!f.calls.includes("publish:42"));
  const retry = fixture({ initial: f.state(), stored: bytes });
  await run(retry);
  assert.ok(!retry.calls.some(c => /^(create|upload)/.test(c)));
  assert.equal(retry.state().draft, false);
});

test("a retry without discoverable draft cannot blindly create again", async () => {
  const f = fixture({ hideList: true });
  await assert.rejects(announceById({ api: f.api, tag, revision, content: bytes,
    allowCreate: false, delays: [0, 0], sleep: async () => {} }), /creation not authorized/);
  assert.ok(!f.calls.includes("create"));
});

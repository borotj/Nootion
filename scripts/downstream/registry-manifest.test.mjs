import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspectManifest } from "./registry-manifest.mjs";

const imageId = "sha256:" + "a".repeat(64);
const input = { revision: "b".repeat(40), imageId, actor: "synthetic", token: "fixture" };
const mediaType = "application/vnd.oci.image.manifest.v1+json";
const body = JSON.stringify({ schemaVersion: 2, mediaType, config: { digest: imageId } });
const hash = "sha256:" + createHash("sha256").update(body).digest("hex");
const mock = (response, authStatus = 200) => async url => url.includes("/token?")
  ? new Response(JSON.stringify({ token: "fixture" }), { status: authStatus }) : response;
test("only explicit not-found permits initial push", async () => {
  assert.equal(await inspectManifest(input, mock(new Response(JSON.stringify({ errors: [{ code: "MANIFEST_UNKNOWN" }] }), { status: 404 }))), null);
  await assert.rejects(inspectManifest(input, mock(new Response(JSON.stringify({ errors: [{ code: "NAME_UNKNOWN" }] }), { status: 404 }))), /Ambiguous/);
  for (const status of [401, 403, 429, 500]) {
    await assert.rejects(inspectManifest(input, mock(new Response(null, { status }))), /request failed/);
  }
  await assert.rejects(inspectManifest(input, mock(new Response(null, { status: 404 }), 403)), /token request failed/);
});
test("existing tag must match both manifest digest and scanned image config", async () => {
  const response = (digest = hash) => new Response(body, { headers: { "docker-content-digest": digest } });
  assert.equal(await inspectManifest(input, mock(response())), hash);
  await assert.rejects(inspectManifest({ ...input, imageId: "sha256:" + "c".repeat(64) }, mock(response())), /exact tested/);
  await assert.rejects(inspectManifest(input, mock(response("sha256:" + "d".repeat(64)))), /exact tested/);
});

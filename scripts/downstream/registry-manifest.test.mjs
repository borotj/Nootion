import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspectManifest } from "./registry-manifest.mjs";

const config = "sha256:" + "a".repeat(64);
const input = { revision: "b".repeat(40), imageId: config, actor: "synthetic", token: "fixture" };
const leaf = "application/vnd.oci.image.manifest.v1+json";
const dockerLeaf = "application/vnd.docker.distribution.manifest.v2+json";
const index = "application/vnd.oci.image.index.v1+json";
const dockerIndex = "application/vnd.docker.distribution.manifest.list.v2+json";
const hash = body => "sha256:" + createHash("sha256").update(body).digest("hex");
const make = (mediaType, fields) => {
  const body = JSON.stringify({ schemaVersion: 2, mediaType, ...fields });
  return { body, mediaType, digest: hash(body), size: Buffer.byteLength(body) };
};
const image = make(leaf, { config: { digest: config }, layers: [] });
const buildkit = make(leaf, { config: { digest: "sha256:" + "c".repeat(64) }, layers: [{ mediaType: "application/vnd.in-toto+json", digest: "sha256:" + "d".repeat(64), size: 12 }] });
const descriptor = ({ mediaType, digest, size }, platform, annotations) => ({ mediaType, digest, size, platform, ...(annotations ? { annotations } : {}) });
const runtime = descriptor(image, { os: "linux", architecture: "amd64" });
const attestation = descriptor(buildkit, { os: "unknown", architecture: "unknown" }, {
  "vnd.docker.reference.type": "attestation-manifest",
  "vnd.docker.reference.digest": image.digest,
});
const root = make(index, { manifests: [runtime, attestation] });
const ok = (m, headers = {}) => new Response(m.body, { headers: { "content-type": m.mediaType, "docker-content-digest": m.digest, ...headers } });
const error = (code, message, status = 404) => new Response(JSON.stringify({ errors: [{ code, message }] }), { status });
const mock = (responses, authStatus = 200) => async (url, opts) => {
  assert.equal(opts.redirect, "error");
  if (url.includes("/token?")) return new Response(JSON.stringify({ token: "fixture" }), { status: authStatus });
  assert.equal(opts.headers.Authorization, "Bearer fixture");
  for (const media of [leaf, dockerLeaf, index, dockerIndex]) assert.ok(opts.headers.Accept.includes(media), "must negotiate " + media);
  const ref = url.split("/").at(-1);
  assert.ok(responses[ref], "unexpected reference " + ref);
  return responses[ref]();
};
const tag = "sha-" + input.revision;
const byTag = (response, authStatus = 200) => mock({ [tag]: response }, authStatus);
const indexed = (r = root, children = {}) => mock({ [tag]: () => ok(r), [image.digest]: () => ok(image), [buildkit.digest]: () => ok(buildkit), ...children });

test("only explicit unambiguous manifest absence permits initial push", async () => {
  assert.equal(await inspectManifest(input, byTag(() => error("MANIFEST_UNKNOWN", "manifest unknown"))), null);
  for (const [code, message] of [
    ["NAME_UNKNOWN", "repository unknown"],
    ["MANIFEST_UNKNOWN", "OCI index found, but Accept header does not support OCI indexes"],
    ["MANIFEST_UNKNOWN", "Manifest has media type not accepted"],
    ["MANIFEST_UNKNOWN", undefined],
    ["MANIFEST_UNKNOWN", "permission denied"],
  ]) await assert.rejects(inspectManifest(input, byTag(() => error(code, message))), /Ambiguous/);
  for (const status of [401, 403, 429, 500]) {
    await assert.rejects(inspectManifest(input, byTag(() => new Response(null, { status }))), /request failed/);
  }
  await assert.rejects(inspectManifest(input, byTag(() => new Response(null, { status: 404 }), 403)), /token request failed/);
});

test("leaf manifests match the tested config or the exact containerd manifest digest", async () => {
  for (const m of [image, make(dockerLeaf, { config: { digest: config }, layers: [] })]) {
    for (const imageId of [config, m.digest]) {
      assert.equal(await inspectManifest({ ...input, imageId }, byTag(() => ok(m))), m.digest);
    }
    await assert.rejects(inspectManifest({ ...input, imageId: "sha256:" + "e".repeat(64) }, byTag(() => ok(m))), /exact tested/);
    await assert.rejects(inspectManifest(input, byTag(() => ok(m, { "docker-content-digest": "sha256:" + "f".repeat(64) }))), /digest/);
    await assert.rejects(inspectManifest(input, byTag(() => ok(m, { "content-type": index }))), /media type/);
  }
});

test("OCI index negotiates and verifies exact tested root, runtime child and BuildKit metadata", async () => {
  assert.equal(await inspectManifest({ ...input, imageId: root.digest }, indexed()), root.digest);
  await assert.rejects(inspectManifest(input, indexed()), /exact tested/);
  await assert.rejects(inspectManifest({ ...input, imageId: image.digest }, indexed()), /exact tested/);
});

test("one platform Docker manifest list is supported with exact tested root", async () => {
  const list = make(dockerIndex, { manifests: [runtime] });
  assert.equal(await inspectManifest({ ...input, imageId: list.digest }, indexed(list)), list.digest);
});

test("reject additional platforms, duplicate runtimes, nested indexes and unrelated attestations", async () => {
  for (const manifests of [
    [runtime, { ...runtime, platform: { os: "linux", architecture: "arm64" } }],
    [runtime, runtime],
    [{ ...runtime, mediaType: index }],
    [attestation],
    [runtime, { ...attestation, annotations: {} }],
    [runtime, { ...attestation, annotations: { ...attestation.annotations, "vnd.docker.reference.digest": "sha256:" + "f".repeat(64) } }],
    [runtime, attestation, attestation],
  ]) {
    const bad = make(index, { manifests });
    await assert.rejects(inspectManifest({ ...input, imageId: bad.digest }, indexed(bad)), /platform|descriptor|attestation/i);
  }
});

test("reject missing, corrupt or size-mismatched index children; never report tag absent", async () => {
  await assert.rejects(inspectManifest({ ...input, imageId: root.digest }, indexed(root, { [image.digest]: () => error("MANIFEST_UNKNOWN", "manifest unknown") })), /child|descriptor/i);
  await assert.rejects(inspectManifest({ ...input, imageId: root.digest }, indexed(root, { [image.digest]: () => ok(buildkit) })), /digest|descriptor/i);
  const bad = make(index, { manifests: [{ ...runtime, size: runtime.size + 1 }] });
  await assert.rejects(inspectManifest({ ...input, imageId: bad.digest }, indexed(bad)), /size|descriptor/i);
  await assert.rejects(inspectManifest({ ...input, imageId: root.digest }, indexed(root, { [buildkit.digest]: () => error("MANIFEST_UNKNOWN", "manifest unknown") })), /child|descriptor/i);
});

test("an index attestation descriptor cannot disguise a runnable image", async () => {
  const fake = descriptor(image, { os: "unknown", architecture: "unknown" }, attestation.annotations);
  const bad = make(index, { manifests: [runtime, fake] });
  await assert.rejects(inspectManifest({ ...input, imageId: bad.digest }, indexed(bad)), /attestation|descriptor/i);
});

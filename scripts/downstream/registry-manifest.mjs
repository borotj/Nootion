import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const digestPattern = /^sha256:[0-9a-f]{64}$/;
const shaPattern = /^[0-9a-f]{40}$/;
const leafMedia = ["application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json"];
const indexMedia = ["application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json"];
const media = [...leafMedia, ...indexMedia];
const registry = "https://ghcr.io";
const repository = "borotj/nootion";

function validLeaf(manifest) {
  return leafMedia.includes(manifest.mediaType) && digestPattern.test(manifest.config?.digest ?? "") && Array.isArray(manifest.layers);
}

async function readManifest(reference, request, token, allowMissing = false) {
  const response = await request(registry + "/v2/" + repository + "/manifests/" + reference, {
    headers: { Authorization: "Bearer " + token, Accept: media.join(", ") },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) {
    if (!allowMissing) throw new Error("Referenced index child is missing");
    const body = await response.json();
    // GHCR also returns MANIFEST_UNKNOWN for an unsupported Accept header. Only
    // a generic, explicit absence after complete media negotiation permits a push.
    if (Array.isArray(body.errors) && body.errors.length === 1 &&
        body.errors[0]?.code === "MANIFEST_UNKNOWN" &&
        typeof body.errors[0].message === "string" &&
        /^manifest unknown$/i.test(body.errors[0].message.trim())) return null;
    throw new Error("Ambiguous registry not-found response");
  }
  if (!response.ok) throw new Error("Registry manifest request failed: " + response.status);
  const raw = Buffer.from(await response.arrayBuffer());
  const digest = "sha256:" + createHash("sha256").update(raw).digest("hex");
  const manifest = JSON.parse(raw.toString("utf8"));
  if (response.headers.get("docker-content-digest") !== digest ||
      (digestPattern.test(reference) && reference !== digest)) {
    throw new Error("Registry manifest digest mismatch");
  }
  const contentType = response.headers.get("content-type")?.split(";")[0].trim();
  if (!media.includes(manifest.mediaType) || manifest.schemaVersion !== 2 ||
      contentType !== manifest.mediaType) throw new Error("Unsupported or mismatched registry manifest media type");
  return { manifest, digest, size: raw.length };
}

async function verifyIndex(root, imageId, request, token) {
  // The containerd image store identifies a built index by its root digest. Do
  // not accept an index merely because one child has the expected config: that
  // could conceal extra or changed images/metadata under the immutable SHA tag.
  if (root.digest !== imageId) throw new Error("Existing SHA tag does not identify the exact tested index");
  const descriptors = root.manifest.manifests;
  if (!Array.isArray(descriptors) || descriptors.length < 1 || descriptors.length > 2 ||
      descriptors.some(d => !leafMedia.includes(d?.mediaType) ||
        !digestPattern.test(d?.digest ?? "") || !Number.isSafeInteger(d?.size) || d.size <= 0) ||
      new Set(descriptors.map(d => d.digest)).size !== descriptors.length) {
    throw new Error("Unsupported index descriptor set");
  }
  const runtime = descriptors.filter(d => d.platform?.os === "linux" && d.platform?.architecture === "amd64" &&
    !d.annotations?.["vnd.docker.reference.type"]);
  if (runtime.length !== 1) throw new Error("Index must contain exactly one linux/amd64 runtime platform");
  const primary = runtime[0];
  const metadata = descriptors.filter(d => d !== primary);
  if (metadata.some(d => d.platform?.os !== "unknown" || d.platform?.architecture !== "unknown" ||
      d.annotations?.["vnd.docker.reference.type"] !== "attestation-manifest" ||
      d.annotations?.["vnd.docker.reference.digest"] !== primary.digest)) {
    throw new Error("Unsupported additional platform or unbound attestation descriptor");
  }
  for (const descriptor of descriptors) {
    const child = await readManifest(descriptor.digest, request, token);
    if (!child || child.size !== descriptor.size || child.manifest.mediaType !== descriptor.mediaType ||
        !validLeaf(child.manifest)) throw new Error("Index child descriptor does not match the remote manifest");
    if (descriptor !== primary && (!child.manifest.layers.length ||
        child.manifest.layers.some(layer => layer?.mediaType !== "application/vnd.in-toto+json"))) {
      throw new Error("Unsupported BuildKit attestation manifest");
    }
  }
}

export async function inspectManifest({ revision, imageId, actor, token }, request = fetch) {
  if (!shaPattern.test(revision) || !digestPattern.test(imageId) || !actor || !token) throw new Error("Invalid registry verification inputs");
  const auth = await request(registry + "/token?service=ghcr.io&scope=repository%3A" + repository + "%3Apull", {
    headers: { Authorization: "Basic " + Buffer.from(actor + ":" + token).toString("base64") },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!auth.ok) throw new Error("Registry token request failed: " + auth.status);
  const credentials = await auth.json();
  if (typeof credentials.token !== "string" || !credentials.token) throw new Error("Registry token missing");
  const root = await readManifest("sha-" + revision, request, credentials.token, true);
  if (!root) return null;
  if (indexMedia.includes(root.manifest.mediaType)) {
    await verifyIndex(root, imageId, request, credentials.token);
  } else if (!validLeaf(root.manifest) ||
      (root.manifest.config.digest !== imageId && root.digest !== imageId)) {
    throw new Error("Existing SHA tag does not identify the exact tested single-platform image");
  }
  return root.digest;
}

async function main() {
  const digest = await inspectManifest({
    revision: process.env.REVISION, imageId: process.env.EXPECTED_ID,
    actor: process.env.GITHUB_ACTOR, token: process.env.GH_TOKEN,
  });
  if (!digest && process.argv.includes("--require")) throw new Error("Published SHA tag is missing");
  appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + (digest ?? "") + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}

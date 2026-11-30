import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const digestPattern = /^sha256:[0-9a-f]{64}$/;
const shaPattern = /^[0-9a-f]{40}$/;
const media = ["application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json"];
const registry = "https://ghcr.io";
const repository = "borotj/nootion";

export async function inspectManifest({ revision, imageId, actor, token }, request = fetch) {
  if (!shaPattern.test(revision) || !digestPattern.test(imageId) || !actor || !token) throw new Error("Invalid registry verification inputs");
  const auth = await request(registry + "/token?service=ghcr.io&scope=repository%3A" + repository + "%3Apull", {
    headers: { Authorization: "Basic " + Buffer.from(actor + ":" + token).toString("base64") },
    redirect: "error",
  });
  if (!auth.ok) throw new Error("Registry token request failed: " + auth.status);
  const credentials = await auth.json();
  if (typeof credentials.token !== "string" || !credentials.token) throw new Error("Registry token missing");
  const response = await request(registry + "/v2/" + repository + "/manifests/sha-" + revision, {
    headers: { Authorization: "Bearer " + credentials.token, Accept: media.join(", ") },
    redirect: "error",
  });
  if (response.status === 404) {
    const body = await response.json();
    if (Array.isArray(body.errors) && body.errors.length &&
        body.errors.every(e => e.code === "MANIFEST_UNKNOWN")) return null;
    throw new Error("Ambiguous registry not-found response");
  }
  if (!response.ok) throw new Error("Registry manifest request failed: " + response.status);
  const raw = Buffer.from(await response.arrayBuffer());
  const digest = "sha256:" + createHash("sha256").update(raw).digest("hex");
  const manifest = JSON.parse(raw.toString("utf8"));
  if (response.headers.get("docker-content-digest") !== digest ||
      !media.includes(manifest.mediaType) || manifest.schemaVersion !== 2 ||
      manifest.config?.digest !== imageId) {
    throw new Error("Existing SHA tag does not identify the exact tested single-platform image");
  }
  return digest;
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

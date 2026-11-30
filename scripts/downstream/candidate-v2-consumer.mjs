// Independent consumer verification primitives; no deployment or registry writes.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
const repo='borotj/Nootion', image='ghcr.io/borotj/nootion';
const sha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const digest=v=>typeof v==='string'&&/^sha256:[0-9a-f]{64}$/.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0;
const need=(ok,message)=>{if(!ok)throw Error(message);};
export const sha256=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
export function checkPublicDiscovery({release,tagRef,assetBytes,manifest}){
  need(manifest?.schema_version===2&&manifest.channel==='candidate'&&sha(manifest.source_sha)&&sha(manifest.upstream_sha)&&
    manifest.image===image&&manifest.platform==='linux/amd64'&&digest(manifest.digest)&&id(manifest.workflow_run),'Invalid v2 discovery record');
  const tag='candidate-'+manifest.source_sha;
  need(release&&release.draft===false&&release.prerelease===true&&release.tag_name===tag&&release.target_commitish===manifest.source_sha&&
    tagRef?.ref==='refs/tags/'+tag&&tagRef.object?.type==='commit'&&tagRef.object.sha===manifest.source_sha&&
    Array.isArray(release.assets)&&release.assets.length===1,'Invalid public release or tag');
  const asset=release.assets[0];
  need(id(asset.id)&&asset.name==='candidate.json'&&asset.state==='uploaded'&&Buffer.isBuffer(assetBytes)&&asset.size===assetBytes.length&&
    asset.digest===sha256(assetBytes)&&isDeepStrictEqual(JSON.parse(assetBytes.toString('utf8')),manifest),'Manifest bytes or asset identity mismatch');
}
export function checkPulledImage({manifest,inspect,normalized,provenanceVerified}){
  need(provenanceVerified===true&&normalized?.source_sha===manifest.source_sha&&normalized.upstream_sha===manifest.upstream_sha&&
    normalized.runtime_sha256===manifest.evidence?.runtime_sha256&&normalized.image_id===manifest.evidence.tested_image_id&&digest(normalized.image_id),'Missing exact image evidence');
  need(inspect?.Os==='linux'&&inspect.Architecture==='amd64'&&Array.isArray(inspect.RepoDigests)&&
    inspect.RepoDigests.includes(image+'@'+manifest.digest)&&
    (normalized.image_id===inspect.Id||normalized.image_id===manifest.digest),'Pulled image differs from tested image');
  const labels=inspect.Config?.Labels;
  need(labels?.['org.opencontainers.image.source']==='https://github.com/'+repo&&
    labels['org.opencontainers.image.revision']===manifest.source_sha&&labels['io.nootion.upstream.revision']===manifest.upstream_sha,
    'OCI source labels mismatch');
}
export async function verifyIndependentCandidate({adapter,tag}){
  need(typeof tag==='string'&&/^candidate-[0-9a-f]{40}$/.test(tag),'Invalid candidate tag');
  // Adapter is owned by the independent consumer, not candidate-provided metadata.
  const release=await adapter.publicRelease(tag);
  need(release?.tag_name===tag&&release.draft===false&&release.prerelease===true&&release.assets?.length===1,'Not a complete public candidate');
  const assetBytes=await adapter.publicAsset(release.assets[0]);
  const manifest=JSON.parse(assetBytes.toString('utf8'));
  const tagRef=await adapter.tagRef(tag);
  checkPublicDiscovery({release,tagRef,assetBytes,manifest});
  const evidence=await adapter.exactRunEvidence(manifest.workflow_run,manifest.source_sha);
  need(evidence.artifact?.id===manifest.evidence?.artifact_id&&evidence.artifact.digest===manifest.evidence.archive_digest&&
    evidence.artifact.workflow_run?.id===manifest.workflow_run&&evidence.artifact.workflow_run.head_sha===manifest.source_sha,'Candidate archive identity mismatch');
  const proof=await adapter.verifyProvenance({image:manifest.image,digest:manifest.digest,source:manifest.source_sha,
    repo,workflow:repo+'/.github/workflows/ci.yml',ref:'refs/heads/develop'});
  const inspect=await adapter.pullInspect(manifest.image+'@'+manifest.digest);
  checkPulledImage({manifest,inspect,normalized:evidence.normalized,provenanceVerified:proof});
  const evaluated=await adapter.verifyLivePolicy({manifest,evidence});
  need(evaluated?.eligible===true&&isDeepStrictEqual(evaluated.manifest,manifest),'Live consumer policy rejected candidate');
  const final=await adapter.currentHead();
  need(final===manifest.source_sha,'Candidate superseded during verification');
  return manifest;
}

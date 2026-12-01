// Independent read-only verifier. Obtain this code at a trusted reviewed revision;
// candidate checkout is Git data only. Never run the candidate or use manifest-supplied code.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { authorized, checkPromotionRun, verifyPromotionProof, verifyConsumerImage, verifyFreshScanArtifact } from './direct-evidence.mjs';
import { repository, image, need, sha, id, digest, same, makeManifest } from './direct-gate.mjs';
const root='https://api.github.com/repos/'+repository;
const hash=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
async function publicRequest(url,binary=false){
  const res=await fetch(url,{headers:{Accept:binary?'application/octet-stream':'application/vnd.github+json','User-Agent':'nootion-direct-independent-verifier'},
    redirect:binary?'follow':'error',signal:AbortSignal.timeout(30000)});
  need(res.ok&&new URL(res.url).protocol==='https:'&&res.body,'Public candidate evidence unavailable');
  const reader=res.body.getReader(),chunks=[];let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.length;need(size<=256*1024,'Public evidence exceeds bound');chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel();}
  const bytes=Buffer.concat(chunks);return binary?bytes:JSON.parse(bytes.toString('utf8'));
}
export function checkPublicDirect({release,tagRef,assetBytes,manifest}){
  need(manifest?.schema_version===3&&manifest.channel==='candidate'&&sha(manifest.source_sha)&&sha(manifest.upstream_sha)&&
    manifest.image===image&&manifest.platform==='linux/amd64'&&digest(manifest.digest)&&id(manifest.decision_id)&&
    id(manifest.publication_run)&&id(manifest.publication_attempt),'Invalid direct discovery record');
  const tag='candidate-'+manifest.source_sha;
  need(release?.draft===false&&release.prerelease===true&&release.tag_name===tag&&release.target_commitish===manifest.source_sha&&
    tagRef?.ref==='refs/tags/'+tag&&tagRef.object?.type==='commit'&&tagRef.object.sha===manifest.source_sha&&Array.isArray(release.assets)&&release.assets.length===1,'Invalid public release or tag');
  const a=release.assets[0];
  need(id(a.id)&&a.name==='candidate.json'&&a.state==='uploaded'&&a.browser_download_url==='https://github.com/'+repository+'/releases/download/'+tag+'/candidate.json'&&
    Buffer.isBuffer(assetBytes)&&a.size===assetBytes.length&&a.digest===hash(assetBytes)&&same(JSON.parse(assetBytes.toString('utf8')),manifest),'Manifest asset bytes or identity mismatch');
}
export async function discoverPublicDirect(tag){
  need(typeof tag==='string'&&/^candidate-[0-9a-f]{40}$/.test(tag),'Exact candidate tag required');
  const source=tag.slice('candidate-'.length),release=await publicRequest(root+'/releases/tags/'+tag);
  need(release?.tag_name===tag&&release.draft===false&&release.prerelease===true&&release.assets?.length===1&&release.assets[0].name==='candidate.json','No complete public candidate');
  const bytes=await publicRequest('https://github.com/'+repository+'/releases/download/'+tag+'/candidate.json',true);
  const manifest=JSON.parse(bytes.toString('utf8')),tagRef=await publicRequest(root+'/git/ref/tags/'+tag);
  checkPublicDirect({release,tagRef,assetBytes:bytes,manifest});
  need(manifest.source_sha===source,'Tag/source mismatch');
  return {manifest,bytes};
}
export async function verifyFromTrustedCheckout({tag,token}){
  need(typeof token==='string'&&token.length>0,'Read-only credential required');
  const {manifest,bytes}=await discoverPublicDirect(tag),source=manifest.source_sha;
  const ctx=await authorized({source,token,decisionId:manifest.decision_id});
  const freshScan=await verifyFreshScanArtifact(ctx,manifest.publication_run,token,manifest.fresh_scan);
  const expected=makeManifest({payload:ctx.payload,decisionId:manifest.decision_id,registryDigest:manifest.digest,publicationRun:manifest.publication_run,publicationAttempt:manifest.publication_attempt,freshScan});
  need(same(expected,manifest),'Manifest differs from exact approval');
  checkPromotionRun(ctx,manifest.publication_run,manifest.publication_attempt,'consumer');
  verifyPromotionProof(manifest,token);
  verifyConsumerImage(manifest,ctx.descriptor);
  const final=await authorized({source,token,decisionId:manifest.decision_id});
  need(same(final.payload,ctx.payload)&&final.state.api.head()===source,'Approval changed during independent verification');
  return {verified:true,source,digest:manifest.digest,manifest_sha256:hash(bytes),decision_id:manifest.decision_id,
    publication_run:manifest.publication_run,publication_attempt:manifest.publication_attempt,runtime_hash:ctx.descriptor.runtime_hash,
    scope:manifest.security.scope,expires_at:manifest.security.expires_at};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  verifyFromTrustedCheckout({tag:process.argv[2],token:process.env.GH_TOKEN}).then(result=>console.log(JSON.stringify(result,null,2)))
    .catch(e=>{console.error(e.message);process.exitCode=1;});
}

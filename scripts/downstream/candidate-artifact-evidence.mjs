// Read-only exact artifact acquisition. No archive paths supplied by an untrusted manifest.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const repo='borotj/Nootion';
const id=v=>Number.isSafeInteger(v)&&v>0;
const sha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const digest=v=>typeof v==='string'&&/^sha256:[0-9a-f]{64}$/.test(v);
const need=(ok,message)=>{if(!ok)throw Error(message);};
const expectedNames=['image.txt','normalized.json','runtime.txt','trivy.json','v2-reference.json'];
export function selectSecurityArtifact({response,runId,source,artifactId,archiveDigest}){
  need(id(runId)&&sha(source)&&response&&Array.isArray(response.artifacts)&&response.total_count===response.artifacts.length,'Incomplete artifact listing');
  const matches=response.artifacts.filter(a=>a.name==='security-evidence');
  need(matches.length===1,'Missing or ambiguous security artifact');
  const a=matches[0];
  need(id(a.id)&&a.expired===false&&digest(a.digest)&&id(a.size_in_bytes)&&a.size_in_bytes<=16*1024*1024&&
    a.workflow_run?.id===runId&&a.workflow_run.head_sha===source&&
    (artifactId===undefined||a.id===artifactId)&&(archiveDigest===undefined||a.digest===archiveDigest),'Artifact does not bind expected run/source');
  return a;
}
export function checkArchiveBytes(bytes,artifact){
  need(Buffer.isBuffer(bytes)&&bytes.length===artifact.size_in_bytes&&
    'sha256:'+createHash('sha256').update(bytes).digest('hex')===artifact.digest,'Artifact archive digest or size mismatch');
}
export function checkArchiveNames(names){
  need(Array.isArray(names)&&names.length===expectedNames.length&&new Set(names).size===names.length&&
    expectedNames.every(n=>names.includes(n)),'Unexpected or missing security archive members');
}
function ghApi(path,token){
  return JSON.parse(execFileSync('gh',['api',path],{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024,env:{...process.env,GH_TOKEN:token}}));
}
async function boundedBody(response,limit){
  need(response.ok&&response.body,'Artifact download failed');
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      need(size<=limit,'Artifact download exceeded bound');
      chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel();}
  return Buffer.concat(chunks);
}
export async function downloadSecurityArtifact({token,runId,source,artifactId,archiveDigest}){
  need(typeof token==='string'&&token.length>0&&id(runId)&&sha(source),'Invalid artifact request');
  const response=ghApi('repos/'+repo+'/actions/runs/'+runId+'/artifacts?per_page=100',token);
  const a=selectSecurityArtifact({response,runId,source,artifactId,archiveDigest});
  const url='https://api.github.com/repos/'+repo+'/actions/artifacts/'+a.id+'/zip';
  const first=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',
    'X-GitHub-Api-Version':'2022-11-28'},redirect:'manual',signal:AbortSignal.timeout(15000)});
  let result=first;
  if([301,302,303,307,308].includes(first.status)){
    const location=new URL(first.headers.get('location')??'',url);
    need(location.protocol==='https:'&&!location.username&&!location.password&&location.origin!==new URL(url).origin,'Unsafe artifact redirect');
    // Signed download URL only: never forward the repository token.
    result=await fetch(location,{redirect:'error',signal:AbortSignal.timeout(20000)});
  }
  const bytes=await boundedBody(result,a.size_in_bytes);
  checkArchiveBytes(bytes,a);
  const dir=mkdtempSync(join(tmpdir(),'nootion-evidence-'));
  const zip=join(dir,'evidence.zip');
  try{
    writeFileSync(zip,bytes);
    const names=execFileSync('unzip',['-Z1',zip],{encoding:'utf8',timeout:10000,maxBuffer:65536}).trim().split('\n');
    checkArchiveNames(names);
    for(const name of expectedNames){
      const data=execFileSync('unzip',['-p',zip,name],{timeout:10000,maxBuffer:16*1024*1024});
      need(data.length>0,'Empty archive evidence');
      writeFileSync(join(dir,name),data);
    }
    return {dir,artifact:a,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
  }catch(e){rmSync(dir,{recursive:true,force:true});throw e;}
}
export function checkAnchorReference({envelope,reference,normalized,run,jobs,artifact,owner}){
  need(run?.id===envelope.evidence_run&&run.head_sha===envelope.anchor&&run.head_branch==='develop'&&run.event==='push'&&
    run.path==='.github/workflows/ci.yml'&&run.repository?.full_name===repo&&run.status==='completed'&&run.conclusion==='success'&&
    run.actor?.id===owner.id&&run.actor?.login===owner.login&&run.triggering_actor?.id===owner.id&&run.triggering_actor?.login===owner.login&&
    id(run.run_attempt),'Untrusted anchor CI');
  for(const name of ['test','container']){
    const found=jobs.filter(j=>j.name===name);
    need(found.length===1&&found[0].conclusion==='success','Missing anchor check: '+name);
  }
  need(artifact.id===envelope.anchor_artifact_id&&artifact.digest===envelope.anchor_archive_digest&&
    reference?.status==='reference-only-not-approved-envelope'&&reference.source===envelope.anchor&&reference.upstream===envelope.upstream&&
    normalized.source_sha===envelope.anchor&&normalized.upstream_sha===envelope.upstream&&reference.image_id===normalized.image_id&&
    reference.runtime_hash===normalized.runtime_sha256,'Anchor artifact identity mismatch');
  for(const field of ['protected_hash','policy_hash','risk_hash','runtime_hash'])need(reference[field]===envelope[field],'Anchor fingerprint mismatch: '+field);
}

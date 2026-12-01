// Trusted read-only evidence adapter. Never execute the candidate or use its code as a verifier.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createWriteStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalHash, checkVendorEvidence } from './candidate-v2-gate.mjs';
import { collectVendorEvidence, policyFingerprint, riskFingerprint, readRuntime } from './candidate-v2-shadow.mjs';
import { githubEvidenceAdapter, readGitTree, protectedTreeFingerprint } from './restricted-live-evidence.mjs';
import { downloadSecurityArtifact } from './candidate-artifact-evidence.mjs';
import { collectAlpineSecurity } from './direct-vendor.mjs';
import { repository, image, ledgerStart, migrationBase, riskHash, expiry, scope, ciWorkflow, reviewWorkflow, promotionWorkflow,
  predicateType, mergeMarker, approvalMarker, need, sha, hex, id, same, sameOwner, unexpired, checkDirectControl,
  checkHistory, records, checkRun, checkMerge, artifactIdentity, selectArtifact, smallLimit, imageLimit, checkDescriptor, approvalPayload,
  checkApproval, checkLoadedImage, checkFreshScan } from './direct-gate.mjs';
const prefix='docs/downstream/', controlPath=prefix+'candidate-delivery.json', ledgerPath=prefix+'direct-revocations.json', envelopePath=prefix+'restricted-envelope.json';
const archiveHelper=fileURLToPath(new URL('./direct-archive.py',import.meta.url));
const root='repos/'+repository;
const exec=(cmd,args,opts={})=>execFileSync(cmd,args,{encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024,...opts});
const git=(...args)=>exec('git',args);
const apiCall=(token,path)=>JSON.parse(exec('gh',['api',path],{env:{...process.env,GH_TOKEN:token}}));
const at=(rev,path)=>JSON.parse(git('show',rev+':'+path));
const treeAt=rev=>git('show','-s','--format=%T',rev).trim();
const read=p=>JSON.parse(readFileSync(p,'utf8'));
export function writeJson(path,value){writeFileSync(path,JSON.stringify(value,null,2)+'\n');}
function optionalAt(rev,path){
  const paths=git('ls-tree','-r','--name-only',rev,'--',path).trim().split('\n').filter(Boolean);
  if(paths.length===0)return null;
  need(paths.length===1&&paths[0]===path,'Unexpected control tree');
  return at(rev,path);
}
export function history(source){
  need(sha(source),'Invalid history source');
  git('merge-base','--is-ancestor',ledgerStart,source);
  git('merge-base','--is-ancestor',migrationBase,source);
  const chain=git('rev-list','--first-parent','--reverse',ledgerStart+'..'+source).trim().split('\n').filter(Boolean);
  need(chain.length>0&&chain.length<=200&&chain.every(sha)&&chain.at(-1)===source&&chain.includes(migrationBase),'Incomplete first-parent ledger');
  return [ledgerStart,...chain].map(r=>({control:at(r,controlPath),ledger:optionalAt(r,ledgerPath),envelope:optionalAt(r,envelopePath)}));
}
export function liveSource(source,token,decisionId){
  need(sha(source)&&git('rev-parse','HEAD').trim()===source&&unexpired(Date.now()),'Wrong exact source or expired scope');
  const api=githubEvidenceAdapter(token), owner=api.owner();
  need(api.head()===source,'Source no longer current');
  const control=at(source,controlPath), ledger=at(source,ledgerPath);
  checkDirectControl(control,ledger,optionalAt(source,envelopePath));
  const controls=history(source);checkHistory(controls,decisionId);
  const baseline=at(source,prefix+'baseline.json'),review=at(source,prefix+'security-review.json');
  need(sha(baseline.stable_revision)&&review.upstream_revision===baseline.stable_revision&&riskFingerprint(review)===riskHash,'Restricted risks or upstream changed');
  const watch=at(source,prefix+'security-watch.json'), now=Date.now();
  const vendor=collectVendorEvidence(watch,token,now);
  checkVendorEvidence({watch,evidence:vendor,upstream:baseline.stable_revision,now});
  const entries=readGitTree(source);
  return {api,owner,controls,source,tree:treeAt(source),upstream:baseline.stable_revision,protected_hash:protectedTreeFingerprint(entries),
    policy_hash:policyFingerprint(entries),risk_hash:riskFingerprint(review),vendor};
}
export function verifyMerge(source,_token,state){
  const {api,owner}=state, parents=git('show','-s','--format=%P',source).trim().split(' ');
  need(parents.length===2&&parents.every(sha)&&treeAt(parents[1])===state.tree,'Merged tree differs from reviewed head');
  const matches=api.mergedPrs(source).filter(p=>p.merge_commit_sha===source);
  need(matches.length===1&&id(matches[0].number),'Ambiguous merged PR');
  const pr=api.pr(matches[0].number),comments=api.issueComments(pr.number);
  const ds=records(comments,owner,mergeMarker).filter(d=>d.data.pr===pr.number&&d.data.head===parents[1]);
  need(ds.length===1&&id(ds[0].data.evidence_run)&&id(ds[0].data.evidence_attempt),'Exact merge decision missing');
  const run=api.run(ds[0].data.evidence_run), jobs=api.jobs(run.id,ds[0].data.evidence_attempt);
  return checkMerge({source,tree:state.tree,parents,pr,comments,owner,run,jobs});
}
function listing(token,run){return apiCall(token,root+'/actions/runs/'+run+'/artifacts?per_page=100');}
export function getArtifact(token,run,source,name,max,expected){
  return selectArtifact({listing:listing(token,run),name,run,source,max,expected});
}
async function downloadArchive(token,a,zip){
  const url='https://api.github.com/'+root+'/actions/artifacts/'+a.id+'/zip';
  const first=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},redirect:'manual',signal:AbortSignal.timeout(30000)});
  let response=first;
  if([301,302,303,307,308].includes(first.status)){
    const location=new URL(first.headers.get('location')??'',url);
    need(location.protocol==='https:'&&!location.username&&!location.password&&location.origin!==new URL(url).origin,'Unsafe artifact redirect');
    response=await fetch(location,{redirect:'error',signal:AbortSignal.timeout(240000)});
  }
  need(response.ok&&response.body,'Artifact download failed');
  const hash=createHash('sha256');let size=0;
  await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,_,cb){
    size+=chunk.length;
    if(size>a.size_in_bytes)return cb(Error('Artifact exceeds declared size'));
    hash.update(chunk);cb(null,chunk);
  }}),createWriteStream(zip,{flags:'wx',mode:0o600}));
  need(size===a.size_in_bytes&&'sha256:'+hash.digest('hex')===a.digest,'Archive digest or size mismatch');
}
export async function acquire({token,run,source,name,member,max,expected}){
  const a=getArtifact(token,run,source,name,max,expected),dir=mkdtempSync(join(tmpdir(),'nootion-direct-')),zip=join(dir,'archive.zip'),path=join(dir,member);
  try{
    await downloadArchive(token,a,zip);
    exec('python3',[archiveHelper,'zip',zip,path,member,String(max)],{timeout:240000});
    rmSync(zip);
    return {path,artifact:artifactIdentity(a),cleanup:()=>rmSync(dir,{recursive:true,force:true})};
  }catch(e){rmSync(dir,{recursive:true,force:true});throw e;}
}
function shaFile(path){return exec('sha256sum',[path]).split(/\s+/)[0];}
function checkRawReference(raw,state,normalized){
  need(raw.status==='direct-evidence-only'&&raw.source===state.source&&raw.upstream===state.upstream&&raw.image_id===normalized.image_id&&
    raw.runtime_hash===normalized.runtime_sha256&&['protected_hash','policy_hash','risk_hash'].every(k=>raw[k]===state[k]),'Raw reference fingerprint mismatch');
}
function attestedStatements(subject,token,source,workflow,type){
  const args=['attestation','verify',subject,'--repo',repository,'--signer-workflow',repository+'/'+workflow,'--source-ref','refs/heads/develop','--source-digest',source,'--format','json'];
  if(type)args.push('--predicate-type',type);
  const out=JSON.parse(exec('gh',args,{timeout:120000,env:{...process.env,GH_TOKEN:token}}));
  need(Array.isArray(out)&&out.length>0,'Missing verified attestation');
  return out.map(x=>x.verificationResult?.statement).filter(Boolean);
}
export function verifyBuildProof(path,d,token){
  const statements=attestedStatements(path,token,d.source,ciWorkflow);
  const runUrl='https://github.com/'+repository+'/actions/runs/'+d.build_run+'/attempts/'+d.build_attempt;
  need(statements.some(s=>s.predicateType==='https://slsa.dev/provenance/v1'&&s.predicate?.runDetails?.metadata?.invocationId===runUrl),'Descriptor provenance does not bind exact build attempt');
}
export function verifyPromotionProof(manifest,token){
  const statements=attestedStatements('oci://'+image+'@'+manifest.digest,token,manifest.source_sha,promotionWorkflow,predicateType);
  need(statements.some(s=>s.predicateType===predicateType&&same(s.predicate,manifest)),'Promotion attestation does not bind exact approved artifact');
}
export function buildRun(state,runId,attempt,{complete=true}={}){
  const run=state.api.run(runId);
  const jobs=state.api.jobs(runId,attempt);
  checkRun({run,jobs,source:state.source,owner:state.owner,runId,attempt,workflow:ciWorkflow,event:['push','workflow_dispatch'],
    required:complete?['test','container','direct-prepare']:['test','container'],complete,
    skipped:['v2-gate','publish','announce']});
  return run;
}
export async function prepareDescriptor({source,token,runId,attempt,tarHash,imageId,securityId,imageArchiveId}){
  const state=liveSource(source,token),merge=verifyMerge(source,token,state);
  // The legacy jobs are skipped concurrently with the descriptor job. Their terminal state is required on independent review.
  const run=state.api.run(runId),jobs=state.api.jobs(runId,attempt);
  checkRun({run,jobs,source,owner:state.owner,runId,attempt,workflow:ciWorkflow,event:['push','workflow_dispatch'],required:['test','container'],complete:false});
  const security=await downloadSecurityArtifact({token,runId,source,artifactId:securityId});
  try{
    const norm=readRuntime(security.dir,source,state.upstream);
    checkRawReference(read(join(security.dir,'v2-reference.json')),state,norm);
    const archive=getArtifact(token,runId,source,'direct-image',imageLimit);
    need(archive.id===imageArchiveId&&norm.image_id===imageId&&hex(tarHash),'Image artifact output mismatch');
    return checkDescriptor({schema_version:3,source,tree:state.tree,upstream:state.upstream,build_run:runId,build_attempt:attempt,merge,
      security:artifactIdentity(security.artifact),image_archive:artifactIdentity(archive),tar_sha256:tarHash,image_id:imageId,
      protected_hash:state.protected_hash,policy_hash:state.policy_hash,risk_hash:state.risk_hash,runtime_hash:norm.runtime_sha256,scope,expires_at:expiry});
  }finally{security.cleanup();}
}
export async function inspectBuild({source,token,buildId,expectedDescriptorArtifact,expectedDescriptor,load=false}){
  const state=liveSource(source,token),merge=verifyMerge(source,token,state),run=state.api.run(buildId);
  buildRun(state,buildId,run.run_attempt);
  const descriptor=await acquire({token,run:buildId,source,name:'direct-descriptor',member:'direct-descriptor.json',max:smallLimit,expected:expectedDescriptorArtifact});
  let security,archive;
  try{
    const d=checkDescriptor(read(descriptor.path));
    need(d.source===source&&d.build_run===buildId&&d.build_attempt===run.run_attempt&&same(d.merge,merge)&&
      ['tree','upstream','protected_hash','policy_hash','risk_hash'].every(k=>d[k]===state[k])&&(!expectedDescriptor||same(expectedDescriptor,d)),'Descriptor/source mismatch');
    verifyBuildProof(descriptor.path,d,token);
    security=await downloadSecurityArtifact({token,runId:buildId,source,artifactId:d.security.id,archiveDigest:d.security.digest});
    need(same(artifactIdentity(security.artifact),d.security),'Security artifact size changed');
    const norm=readRuntime(security.dir,source,state.upstream);
    checkRawReference(read(join(security.dir,'v2-reference.json')),state,norm);
    need(norm.runtime_sha256===d.runtime_hash&&norm.image_id===d.image_id,'Runtime differs from signed descriptor');
    const original=read(join(security.dir,'trivy.json'));
    getArtifact(token,buildId,source,'direct-image',imageLimit,d.image_archive);
    if(load){
      archive=await acquire({token,run:buildId,source,name:'direct-image',member:'candidate.tar',max:imageLimit,expected:d.image_archive});
      need(shaFile(archive.path)===d.tar_sha256,'Image tar digest mismatch');
      exec('python3',[archiveHelper,'tar',archive.path,String(imageLimit)],{timeout:240000});
      exec('docker',['load','-i',archive.path],{timeout:240000});
      inspectLocal(d);
    }
    need(state.api.head()===source,'Source changed during build verification');
    return {descriptor:d,descriptorArtifact:descriptor.artifact,run,original,state};
  }finally{descriptor.cleanup();security?.cleanup();archive?.cleanup();}
}
export function inspectLocal(d){
  const images=JSON.parse(exec('docker',['image','inspect','nootion-candidate:tested']));
  need(Array.isArray(images)&&images.length===1,'Ambiguous local image');
  checkLoadedImage(images[0],d);
}
export function verifyConsumerImage(manifest,d){
  exec('docker',['pull','--platform','linux/amd64',image+'@'+manifest.digest],{timeout:240000});
  const images=JSON.parse(exec('docker',['image','inspect',image+'@'+manifest.digest]));
  need(Array.isArray(images)&&images.length===1&&images[0].RepoDigests?.includes(image+'@'+manifest.digest),'Pulled digest mismatch');
  checkLoadedImage(images[0],d);
}
export async function reviewBuild({source,token,buildId,reviewId,reviewAttempt}){
  const b=await inspectBuild({source,token,buildId,load:true});
  const run=b.state.api.run(reviewId),jobs=b.state.api.jobs(reviewId,reviewAttempt);
  checkRun({run,jobs,source,owner:b.state.owner,runId:reviewId,attempt:reviewAttempt,workflow:reviewWorkflow,
    event:['workflow_run','workflow_dispatch'],required:[],complete:false});
  need(reviewId!==buildId&&Date.parse(run.created_at)>=Date.parse(b.run.updated_at),'Review predates preparation');
  return {schema_version:3,source,build_run:buildId,build_attempt:b.descriptor.build_attempt,descriptor_artifact:b.descriptorArtifact,
    descriptor_hash:canonicalHash(b.descriptor),review_run:reviewId,review_attempt:reviewAttempt,verifier_revision:source,
    verified:true,review_kind:'independent-read-only-build-verification',alpine_security:await collectAlpineSecurity(b.original)};
}
export async function authorized({source,token,decisionId,load=false}){
  const state=liveSource(source,token,decisionId);
  const decisions=records(state.api.issueComments(6),state.owner,approvalMarker);
  const found=decisions.filter(r=>r.id===decisionId);
  need(found.length===1&&found[0].immutable,'Exact approval missing or edited');
  const value=found[0].data,d=checkDescriptor(value.descriptor);
  need(d.source===source&&id(value.review_run)&&id(value.review_attempt),'Approval source/review mismatch');
  const b=await inspectBuild({source,token,buildId:d.build_run,expectedDescriptor:d,expectedDescriptorArtifact:value.descriptor_artifact,load});
  const reviewRun=state.api.run(value.review_run),jobs=state.api.jobs(value.review_run,value.review_attempt);
  checkRun({run:reviewRun,jobs,source,owner:state.owner,runId:value.review_run,attempt:value.review_attempt,workflow:reviewWorkflow,
    event:['workflow_run','workflow_dispatch'],required:['review'],skipped:['consumer']});
  const review=await acquire({token,run:value.review_run,source,name:'direct-review',member:'direct-review.json',max:smallLimit,expected:value.review_artifact});
  try{
    const expected={schema_version:3,source,build_run:d.build_run,build_attempt:d.build_attempt,descriptor_artifact:b.descriptorArtifact,
      descriptor_hash:canonicalHash(d),review_run:value.review_run,review_attempt:value.review_attempt,verifier_revision:source,
      verified:true,review_kind:'independent-read-only-build-verification',alpine_security:await collectAlpineSecurity(b.original)};
    need(same(read(review.path),expected),'Independent review mismatch');
    const payload=approvalPayload(d,b.descriptorArtifact,value.review_run,value.review_attempt,review.artifact);
    const latest=liveSource(source,token,decisionId);
    need(sameOwner(latest.owner,state.owner)&&latest.tree===state.tree,'Live source/owner changed');
    checkApproval({comments:latest.api.issueComments(6),owner:latest.owner,decisionId,payload,head:latest.api.head(),
      buildFinished:b.run.updated_at,reviewFinished:reviewRun.updated_at,history:latest.controls});
    return {payload,decisionId,descriptor:d,state:latest,original:b.original};
  }finally{review.cleanup();}
}
export function checkPromotionRun(context,runId,attempt,phase){
  const {state,descriptor:d,payload,decisionId}=context,run=state.api.run(runId),jobs=state.api.jobs(runId,attempt);
  const required=phase==='consumer'?['validate','publish','announce']:phase==='announce'?['validate','publish']:phase==='publish'?['validate']:[];
  checkRun({run,jobs,source:d.source,owner:state.owner,runId,attempt,workflow:promotionWorkflow,event:['issue_comment','workflow_dispatch'],required,complete:phase==='consumer'});
  need(runId!==d.build_run&&runId!==payload.review_run&&Number.isFinite(Date.parse(run.created_at)),'Promotion run identity mismatch');
  const comments=records(state.api.issueComments(6),state.owner,approvalMarker);
  const a=comments.find(c=>c.id===decisionId);
  need(a&&Date.parse(a.created_at)<=Date.parse(run.created_at),'Promotion predates authorization');
  if(phase==='publish'){
    const validated=jobs.find(j=>j.name==='validate');
    need(Number.isFinite(Date.parse(validated.completed_at))&&Date.now()-Date.parse(validated.completed_at)<=30*60*1000,'Publication validation stale');
  }
  return run;
}
export function checkScanFile(path,context){checkFreshScan(read(path),context.descriptor,context.original);}
export async function verifyFreshScanArtifact(context,runId,token,expected){
  const fresh=await acquire({token,run:runId,source:context.descriptor.source,name:'direct-fresh-scan',member:'direct-fresh-scan.json',max:smallLimit,expected});
  try{checkScanFile(fresh.path,context);return fresh.artifact;}finally{fresh.cleanup();}
}

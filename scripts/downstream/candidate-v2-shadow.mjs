// Read-only preparation and verification. Deliberately no publication side effects.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { canonicalHash, envelopePayloadHash, checkControl, evaluatePreparedGate, checkActivationCi, checkRevocationHistory, checkEnvelopeRecord, checkActivationTransition, checkVendorEvidence } from './candidate-v2-gate.mjs';
import { githubEvidenceAdapter, readGitTree, protectedTreeFingerprint, readMergeChain, readDecisions, readRevocations, verifyIntegrationHistory } from './restricted-live-evidence.mjs';
import { gitSemanticEvidence } from './semantic-classifier.mjs';
import { normalizeRuntimeEvidence } from './runtime-evidence.mjs';
import { downloadSecurityArtifact, checkAnchorReference } from './candidate-artifact-evidence.mjs';
import { evaluateEnvelope } from './restricted-envelope.mjs';
import { checkDirectControl } from './direct-gate.mjs';
const repository='borotj/Nootion';
const prefix='docs/downstream/';
const controlPath=prefix+'candidate-delivery.json', envelopePath=prefix+'restricted-envelope.json';
const sha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const need=(ok,message)=>{if(!ok)throw Error(message);};
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024});
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const at=(rev,p)=>JSON.parse(git('show',rev+':'+p));
const treeAt=rev=>git('show','-s','--format=%T',rev).trim();
const ownerMatch=(a,b)=>a&&b&&a.id===b.id&&a.login===b.login;
export function policyFingerprint(entries){
  const paths=entries.filter(e=>e.path.startsWith('scripts/downstream/')||e.path.startsWith('.github/')||
    e.path.startsWith(prefix)&&![controlPath,envelopePath].includes(e.path));
  need(paths.length>0,'Missing policy files');
  return canonicalHash(paths.map(e=>[e.path,e.mode,e.type,e.oid]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
}
export function riskFingerprint(review){
  need(review.status==='approved'&&Array.isArray(review.blockers)&&review.blockers.length===0&&
    review.scope==='restricted-test-candidate-only'&&review.expires_at==='2026-12-14T00:00:00Z'&&
    Array.isArray(review.accepted_residual_risks)&&review.accepted_residual_risks.length===3,'Risk record changed or blocked');
  return canonicalHash({scope:review.scope,expires_at:review.expires_at,accepted_residual_risks:review.accepted_residual_risks});
}
export function readRuntime(dir,source,upstream){
  const read=name=>readFileSync(dir+'/'+name,'utf8');
  const actual=normalizeRuntimeEvidence({imageText:read('image.txt'),runtimeText:read('runtime.txt'),scan:JSON.parse(read('trivy.json')),source,upstream});
  need(canonicalHash(actual)===canonicalHash(JSON.parse(read('normalized.json'))),'Normalized evidence differs from raw evidence');
  return actual;
}
function ghApi(path,token){
  return JSON.parse(execFileSync('gh',['api',path],{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024,env:{...process.env,GH_TOKEN:token}}));
}
export function collectVendorEvidence(watch,token,now=Date.now()){
  const get=path=>ghApi(path,token);
  const release=get('repos/btronquo/Nootion/releases/latest');
  need(typeof release.tag_name==='string'&&/^v\d+\.\d+\.\d+$/.test(release.tag_name)&&!release.draft&&!release.prerelease,'Invalid upstream release');
  let target=get('repos/btronquo/Nootion/git/ref/tags/'+release.tag_name).object;
  for(let n=0;target?.type==='tag'&&n<5;n++)target=get('repos/btronquo/Nootion/git/tags/'+target.sha).object;
  need(target?.type==='commit'&&sha(target.sha),'Unresolved upstream revision');
  const branches=[];
  for(let page=1;page<=20;page++){
    const batch=get('repos/alpinelinux/aports/branches?per_page=100&page='+page);
    need(Array.isArray(batch),'Invalid vendor branch response');
    branches.push(...batch.map(b=>b.name));
    if(batch.length<100)break;
    need(page<20,'Vendor branch listing truncated');
  }
  const stable=branches.filter(b=>/^\d+\.\d+-stable$/.test(b)).sort((a,b)=>{
    const x=a.split(/[.-]/).map(Number),y=b.split(/[.-]/).map(Number);
    return x[0]-y[0]||x[1]-y[1];
  }).at(-1);
  need(stable,'No vendor stable branch');
  const recipes=watch.recipes.map(r=>({path:r.path,blob_sha:get('repos/alpinelinux/aports/contents/'+r.path+'?ref='+encodeURIComponent(stable)).sha}));
  return {complete:true,checked_at:now,upstream:target.sha,alpine_ref:stable,recipes,tesseract_latest:get('repos/tesseract-ocr/tesseract/releases/latest').tag_name};
}
function activationMerge(anchor,revision){
  git('merge-base','--is-ancestor',anchor,revision);
  const chain=git('rev-list','--first-parent','--reverse',anchor+'..'+revision).trim().split('\n').filter(Boolean);
  need(chain.length>0&&chain.length<=101&&chain.every(sha),'Missing or excessive activation history');
  const first=chain[0],parents=git('show','-s','--format=%P',first).trim().split(' ');
  need(parents.length===2&&parents[0]===anchor,'Activation is not a two-parent integration');
  return {chain,change:{sha:first,parents,tree:treeAt(first),headTree:treeAt(parents[1]),
    paths:git('diff','--name-only','--no-renames','-z',anchor,first).split('\0').filter(Boolean),
    protectedHash:protectedTreeFingerprint(readGitTree(first))}};
}
export function inspectReference({revision,dir}){
  need(sha(revision)&&git('rev-parse','HEAD').trim()===revision,'Wrong checked out revision');
  const baseline=json(prefix+'baseline.json'), review=json(prefix+'security-review.json'), entries=readGitTree(revision);
  const evidence=readRuntime(dir,revision,baseline.stable_revision);
  const control=json(controlPath), record=existsSync(envelopePath)?json(envelopePath):null;
  const mode=control.mode==='direct'?(checkDirectControl(control,json(prefix+'direct-revocations.json'),record),'direct'):checkControl(control,record);
  return {status:mode==='direct'?'direct-evidence-only':mode==='v1'?'reference-only-not-approved-envelope':'candidate-evidence-only',source:revision,upstream:baseline.stable_revision,
    protected_hash:protectedTreeFingerprint(entries),policy_hash:policyFingerprint(entries),
    risk_hash:riskFingerprint(review),runtime_hash:evidence.runtime_sha256,image_id:evidence.image_id};
}
export async function loadLivePolicy({revision,token,now=Date.now()}){
  need(sha(revision)&&git('rev-parse','HEAD').trim()===revision,'Wrong checked out revision');
  const control=json(controlPath),record=existsSync(envelopePath)?json(envelopePath):null;
  if(checkControl(control,record)==='v1')return null;
  // The committed record never includes its own approval comment ID; derive it from a unique exact owner decision.
  checkEnvelopeRecord(record);
  const api=githubEvidenceAdapter(token), owner=api.owner(), envelopeHash=envelopePayloadHash(record);
  const comments=api.issueComments(6);
  const approvals=readDecisions(comments,owner).filter(d=>d.action==='activate'&&d.envelope_id===record.id&&d.envelope_hash===envelopeHash);
  need(approvals.length===1,'Missing or ambiguous activation approval');
  const approval=approvals[0],envelope={...record,decision_id:approval.id};
  const activation=activationMerge(envelope.anchor,revision);
  const matches=api.mergedPrs(activation.change.sha).filter(p=>p.merge_commit_sha===activation.change.sha);
  need(matches.length===1,'Ambiguous activation PR');
  const pr=api.pr(matches[0].number);
  const activationRun=api.run(approval.evidence_run);
  checkActivationCi({run:activationRun,jobs:api.jobs(activationRun.id,activationRun.run_attempt),approval,pr});
  // Start at the original control-record introduction, not a replaceable envelope anchor.
  const ledgerStart='9ae58cd8b1e4f5b0d76c653b92672f80c2ceed22';
  git('merge-base','--is-ancestor',ledgerStart,revision);
  const ledgerChain=git('rev-list','--first-parent','--reverse',ledgerStart+'..'+revision).trim().split('\n').filter(Boolean);
  need(ledgerChain.length<=200&&ledgerChain.every(sha),'Protected ledger history exceeds bound');
  const controls=[ledgerStart,...ledgerChain].map(s=>at(s,controlPath));
  checkRevocationHistory(controls,envelope.id);
  const activationIndex=[ledgerStart,...ledgerChain].indexOf(activation.change.sha);
  need(activationIndex>0&&controls.slice(0,activationIndex).every(c=>c.envelope!==envelope.id),'Envelope ID was already used');
  const chain=readMergeChain(activation.change.sha,revision);
  // Independently retrieve and check the full anchor artifact against the committed reference.
  const anchorRun=api.run(envelope.evidence_run);
  const anchorDownload=await downloadSecurityArtifact({token,runId:envelope.evidence_run,source:envelope.anchor,
    artifactId:envelope.anchor_artifact_id,archiveDigest:envelope.anchor_archive_digest});
  try{
    const anchorReference=json(anchorDownload.dir+'/v2-reference.json');
    const anchorNormalized=readRuntime(anchorDownload.dir,envelope.anchor,envelope.upstream);
    checkAnchorReference({envelope,reference:anchorReference,normalized:anchorNormalized,run:anchorRun,
      jobs:api.jobs(anchorRun.id,anchorRun.run_attempt),artifact:anchorDownload.artifact,owner});
    const anchorEntries=readGitTree(envelope.anchor);
    need(protectedTreeFingerprint(anchorEntries)===envelope.protected_hash&&policyFingerprint(anchorEntries)===envelope.policy_hash&&
      riskFingerprint(at(envelope.anchor,prefix+'security-review.json'))===envelope.risk_hash,'Anchor Git evidence differs');
  }finally{anchorDownload.cleanup();}
  checkActivationTransition({change:activation.change,pr,approval,envelope,owner});
  const baseline=json(prefix+'baseline.json'),entries=readGitTree(revision), review=json(prefix+'security-review.json');
  const current={source:revision,current_head:api.head(),upstream:baseline.stable_revision,
    protected_hash:protectedTreeFingerprint(entries),policy_hash:policyFingerprint(entries),risk_hash:riskFingerprint(review),
    runtime_hash:envelope.runtime_hash,envelope_hash:envelopeHash};
  const revocations=readRevocations(comments,owner);
  evaluateEnvelope({current,envelope,owner,approval,revocations,complete:true,now});
  const decisions=chain.length?verifyIntegrationHistory({api,chain,owner,envelope,envelopeHash,protectedHash:envelope.protected_hash,
    semanticEvidence:m=>gitSemanticEvidence(m.parents[0],m.parents[1])}):[];
  const watch=json(prefix+'security-watch.json'),vendor=collectVendorEvidence(watch,token,now);
  checkVendorEvidence({watch,evidence:vendor,upstream:current.upstream,now});
  const finalComments=api.issueComments(6);
  const finalApprovals=readDecisions(finalComments,owner).filter(d=>d.id===approval.id);
  need(finalApprovals.length===1&&ownerMatch(api.owner(),owner),'Live activation evidence changed');
  evaluateEnvelope({current:{...current,current_head:api.head()},envelope,owner,approval:finalApprovals[0],
    revocations:readRevocations(finalComments,owner),complete:true,now:Date.now()});
  return {api,control,envelope,current,owner,approval,revocations,controls,activation:{change:activation.change,pr},chain,decisions,watch,vendor};
}
export async function evaluateLiveV2({revision,dir,token,runId,phase,imageDigest,manifest,expectedImageId,artifact,now=Date.now()}){
  const state=await loadLivePolicy({revision,token,now});
  if(!state)return {eligible:false,reason:'v2 is not active'};
  const {api,control,envelope,current:baseCurrent,owner,approval,revocations,controls,activation,chain,decisions,watch,vendor}=state;
  need(chain.length>0&&decisions.length===chain.length,'No eligible ordinary integration after activation');
  const evidence=readRuntime(dir,revision,baseCurrent.upstream);
  need(expectedImageId===undefined||evidence.image_id===expectedImageId,'Actual scanned image ID differs');
  const current={...baseCurrent,runtime_hash:evidence.runtime_sha256};
  const run=api.run(runId),jobs=api.jobs(runId,run.run_attempt);
  const result=evaluatePreparedGate({control,envelope,current,owner,approval,revocations,
    controls,activation,run,jobs,phase,watch,vendor,now,decision:decisions.at(-1),
    integrated:chain.at(-1),imageDigest,runId,manifest,artifact,imageId:evidence.image_id});
  const finalComments=api.issueComments(6);
  const finalApprovals=readDecisions(finalComments,owner).filter(d=>d.id===approval.id);
  need(finalApprovals.length===1&&api.head()===revision&&ownerMatch(api.owner(),owner),'Live state changed during verification');
  evaluateEnvelope({current:{...current,current_head:api.head()},envelope,owner,approval:finalApprovals[0],
    revocations:readRevocations(finalComments,owner),complete:true,now:Date.now()});
  return result;
}
export async function evaluateRunV2({revision,token,runId,phase,imageDigest,manifest,expectedImageId}){
  const download=await downloadSecurityArtifact({token,runId,source:revision});
  try{return await evaluateLiveV2({revision,dir:download.dir,token,runId,phase,imageDigest,manifest,expectedImageId,artifact:download.artifact});}
  finally{download.cleanup();}
}
async function main(){
  const [command,revision,dir]=process.argv.slice(2);
  if(command==='inspect'){console.log(JSON.stringify(inspectReference({revision,dir}),null,2));return;}
  need(command==='gate'&&process.env.GITHUB_REPOSITORY===repository&&process.env.GITHUB_REF==='refs/heads/develop'&&
    process.env.GITHUB_SHA===revision&&process.env.GITHUB_ACTOR===process.env.GITHUB_REPOSITORY_OWNER&&
    process.env.TRIGGERING_ACTOR===process.env.GITHUB_REPOSITORY_OWNER&&process.env.GH_TOKEN&&
    /^sha256:[0-9a-f]{64}$/.test(process.env.EXPECTED_ID??'')&&['publish','registry'].includes(process.env.GATE_PHASE??'publish'),'Unauthorized v2 evaluation context');
  const result=await evaluateRunV2({revision,token:process.env.GH_TOKEN,runId:Number(process.env.GITHUB_RUN_ID),
    phase:process.env.GATE_PHASE??'publish',expectedImageId:process.env.EXPECTED_ID});
  need(result.eligible===true,'V2 candidate not eligible');
  console.log('Exact v2 publication gate passed (read-only)');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
}

// Prepared v2 gate. No production workflow may publish v2 until a separate owner-approved activation.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { evaluateEnvelope, makeManifestV2, validateManifestV2 } from './restricted-envelope.mjs';
const need=(ok,message)=>{if(!ok)throw Error(message);};
const sha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0;
const sameOwner=(a,b)=>a&&b&&a.id===b.id&&a.login===b.login;
const controlPath='docs/downstream/candidate-delivery.json';
const envelopePath='docs/downstream/restricted-envelope.json';
function canonical(v){
  if(v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  need(v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype,'Invalid canonical value');
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
export const canonicalHash=v=>createHash('sha256').update(canonical(v)).digest('hex');
export function envelopePayloadHash(envelope){
  // The approval comment is created before its ID can be known. Bind all payload fields except that ID.
  const {decision_id:_decisionId,...payload}=envelope;
  return canonicalHash(payload);
}
function revocations(control){
  const values=Object.hasOwn(control,'revoked_envelopes')?control.revoked_envelopes:[];
  need(Array.isArray(values)&&values.every(v=>typeof v==='string'&&/^[a-z0-9-]{1,80}$/.test(v))&&new Set(values).size===values.length,'Invalid revocation ledger');
  return values;
}
export function checkControl(control,envelope){
  need(control&&control.schema_version===2&&Object.keys(control).every(k=>['schema_version','mode','envelope','revoked_envelopes'].includes(k)),'Unknown control contract');
  const revoked=revocations(control);
  if(control.mode==='v1'){
    need(control.envelope===null&&envelope===null,'Unexpected v2 envelope under v1');
    return 'v1';
  }
  need(control.mode==='v2'&&envelope&&control.envelope===envelope.id&&typeof envelope.id==='string'&&
    Object.hasOwn(control,'revoked_envelopes')&&!revoked.includes(envelope.id),'Invalid or revoked v2 control');
  return 'v2';
}
export function checkEnvelopeRecord(record){
  const keys=['schema_version','id','status','scope','expires_at','anchor','evidence_run','owner_id','upstream',
    'protected_hash','runtime_hash','policy_hash','risk_hash','anchor_artifact_id','anchor_archive_digest'];
  need(record&&Object.keys(record).length===keys.length&&keys.every(k=>Object.hasOwn(record,k))&&
    record.schema_version===2&&record.status==='approved'&&record.scope==='restricted-test-candidate-only'&&
    typeof record.id==='string'&&/^[a-z0-9-]{1,80}$/.test(record.id)&&record.expires_at==='2026-12-14T00:00:00Z'&&
    sha(record.anchor)&&sha(record.upstream)&&id(record.evidence_run)&&id(record.owner_id)&&id(record.anchor_artifact_id)&&
    /^sha256:[0-9a-f]{64}$/.test(record.anchor_archive_digest)&&
    ['protected_hash','runtime_hash','policy_hash','risk_hash'].every(k=>/^[0-9a-f]{64}$/.test(record[k])),
    'Incomplete or unknown envelope record');
}
export function checkRevocationHistory(controls,envelopeId){
  need(Array.isArray(controls)&&controls.length>0&&typeof envelopeId==='string','Missing protected revocation history');
  let previous=[];
  for(const control of controls){
    const current=revocations(control);
    need(previous.every(v=>current.includes(v)),'Protected revocation removed');
    need(!current.includes(envelopeId),'Envelope durably revoked');
    previous=current;
  }
}
export function checkActivationTransition({change,pr,approval,envelope,owner}){
  need(change&&sha(change.sha)&&sha(change.tree)&&change.headTree===change.tree&&Array.isArray(change.parents)&&
    change.parents.length===2&&change.parents.every(sha)&&change.parents[0]===envelope.anchor&&
    change.protectedHash===envelope.protected_hash&&Array.isArray(change.paths)&&change.paths.length===2&&
    change.paths.includes(controlPath)&&change.paths.includes(envelopePath),'Activation must be an exact control-only integration');
  need(pr&&id(pr.number)&&pr.merged===true&&pr.base?.ref==='develop'&&pr.base.sha===envelope.anchor&&
    pr.base.repo?.full_name==='borotj/Nootion'&&pr.head?.sha===change.parents[1]&&pr.merge_commit_sha===change.sha&&
    sameOwner(pr.merged_by,owner),'Invalid activation PR');
  need(approval&&approval.id===envelope.decision_id&&approval.immutable===true&&sameOwner(approval.user,owner)&&
    approval.action==='activate'&&approval.envelope_id===envelope.id&&approval.envelope_hash===envelopePayloadHash(envelope)&&
    approval.pr===pr.number&&approval.base===envelope.anchor&&approval.head===change.parents[1]&&approval.tree===change.tree&&
    Number.isFinite(Date.parse(approval.created_at))&&Date.parse(approval.created_at)<=Date.parse(pr.merged_at),'Invalid activation decision');
}
export function checkActivationCi({run,jobs,approval,pr}){
  need(id(approval.evidence_run)&&run?.id===approval.evidence_run&&run.event==='pull_request'&&
    run.head_sha===pr.head.sha&&run.path==='.github/workflows/ci.yml'&&run.repository?.full_name==='borotj/Nootion'&&
    run.status==='completed'&&run.conclusion==='success'&&id(run.run_attempt)&&
    Date.parse(run.updated_at)<=Date.parse(approval.created_at)&&Date.parse(approval.created_at)<=Date.parse(pr.merged_at),
    'Activation CI/decision chronology mismatch');
  for(const name of ['test','container','pr-classify','pr-fast-shadow','pr-gate']){
    const found=jobs.filter(j=>j.name===name);
    need(found.length===1&&found[0].conclusion==='success','Activation requires full CI: '+name);
  }
}
export function checkDeliveryEvidence({run,jobs,revision,owner,runId,phase}){
  need(['publish','registry','announce','consumer'].includes(phase)&&id(runId)&&sha(revision)&&run?.id===runId&&
    run.head_sha===revision&&run.head_branch==='develop'&&['push','workflow_dispatch'].includes(run.event)&&
    run.path==='.github/workflows/ci.yml'&&run.repository?.full_name==='borotj/Nootion'&&
    sameOwner(run.actor,owner)&&sameOwner(run.triggering_actor,owner)&&id(run.run_attempt),'Untrusted integrated run');
  need(phase==='consumer'?run.status==='completed'&&run.conclusion==='success':run.status==='in_progress'&&run.conclusion===null,'Invalid delivery run state');
  const required=phase==='publish'?['test','container']:phase==='registry'?['test','container','v2-gate']:phase==='announce'?['test','container','v2-gate','publish']:['test','container','v2-gate','publish','announce'];
  need(Array.isArray(jobs)&&required.every(name=>{const found=jobs.filter(j=>j.name===name);return found.length===1&&found[0].conclusion==='success';}),'Missing successful delivery jobs');
}
export function checkVendorEvidence({watch,evidence,upstream,now}){
  need(evidence?.complete===true&&Number.isFinite(now)&&Number.isFinite(evidence.checked_at)&&evidence.checked_at<=now&&now-evidence.checked_at<=600000&&
    sha(upstream)&&evidence.upstream===upstream&&evidence.alpine_ref===watch.alpine_ref&&evidence.tesseract_latest===watch.tesseract_latest&&
    Array.isArray(watch.recipes)&&watch.recipes.length===2&&watch.recipes.every(r=>sha(r.blob_sha))&&
    isDeepStrictEqual(evidence.recipes,watch.recipes),'Vendor or upstream evidence changed, stale or incomplete');
}
export function evaluatePreparedGate({control,envelope,current,owner,approval,revocations:liveRevocations,controls,activation,run,jobs,phase,watch,vendor,now,decision,integrated,imageDigest,runId,manifest,artifact,imageId}){
  if(checkControl(control,envelope)==='v1')return {eligible:false,reason:'v2 is not active'};
  checkRevocationHistory(controls,envelope.id);
  checkActivationTransition({...activation,approval,envelope,owner});
  need(current.envelope_hash===envelopePayloadHash(envelope),'Envelope payload hash mismatch');
  evaluateEnvelope({current,envelope,owner,approval,revocations:liveRevocations,complete:true,now});
  checkVendorEvidence({watch,evidence:vendor,upstream:current.upstream,now});
  checkDeliveryEvidence({run,jobs,revision:current.source,owner,runId,phase});
  need(decision&&integrated&&integrated.sha===current.source&&sha(integrated.tree)&&
    Array.isArray(integrated.parents)&&integrated.parents.length===2&&integrated.parents.every(sha)&&
    decision.base===integrated.parents[0]&&decision.head===integrated.parents[1]&&decision.tree===integrated.tree&&
    id(decision.id)&&id(decision.pr)&&id(decision.evidence_run)&&decision.immutable===true&&sameOwner(decision.user,owner)&&
    decision.action==='ordinary-merge'&&decision.envelope_id===envelope.id&&decision.envelope_hash===current.envelope_hash,
    'Missing reviewed ordinary integration');
  need(id(artifact?.id)&&/^sha256:[0-9a-f]{64}$/.test(artifact.digest)&&artifact.workflow_run?.id===runId&&
    artifact.workflow_run.head_sha===current.source&&/^sha256:[0-9a-f]{64}$/.test(imageId),'Missing exact build artifact identity');
  if(phase==='publish'||phase==='registry')return {eligible:true};
  const verifiedInput={current,envelope,decision,integrated,imageDigest,runId,artifact,imageId};
  if(phase==='consumer')validateManifestV2(manifest,verifiedInput);
  return {eligible:true,manifest:makeManifestV2(verifiedInput)};
}

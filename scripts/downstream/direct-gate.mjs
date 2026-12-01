// Exact-source, one-shot restricted publication. No registry or release writes.
import { isDeepStrictEqual } from 'node:util';
import { canonicalHash } from './candidate-v2-gate.mjs';
export const repository='borotj/Nootion';
export const image='ghcr.io/borotj/nootion';
export const scope='restricted-test-candidate-only';
export const expiry='2026-12-14T00:00:00Z';
export const riskHash='bb78d241f2fc0b72643fa52a0e106eccc9d24e6af2b23edd4bc04865bfd56328';
export const ledgerStart='9ae58cd8b1e4f5b0d76c653b92672f80c2ceed22';
export const migrationBase='ef228cc3cb74c563e6bbefea8275483968cfdc6e';
export const legacyRevocations=['restricted-20261130-0d3811ec','restricted-20261130-965342bc','restricted-20261130-3a15fe71','restricted-20261201-5af87bc7','restricted-20261201-3abd4ff7'];
export const ciWorkflow='.github/workflows/ci.yml';
export const reviewWorkflow='.github/workflows/direct-candidate-review.yml';
export const promotionWorkflow='.github/workflows/direct-candidate-promote.yml';
export const predicateType='https://github.com/borotj/Nootion/attestations/direct-promotion/v3';
export const mergeMarker='<!-- nootion-direct-merge-v3 -->';
export const approvalMarker='<!-- nootion-direct-publication-v3 -->';
export const revokeMarker='<!-- nootion-direct-revocation-v3 -->';
export const need=(ok,message)=>{if(!ok)throw Error(message);};
export const sha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
export const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
export const digest=v=>typeof v==='string'&&/^sha256:[0-9a-f]{64}$/.test(v);
export const id=v=>Number.isSafeInteger(v)&&v>0;
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
export const sameOwner=(a,b)=>id(a?.id)&&a.id===b?.id&&typeof a.login==='string'&&a.login===b.login;
export const exactKeys=(v,keys)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export const same=(a,b)=>isDeepStrictEqual(a,b);
export const unexpired=now=>Number.isFinite(now)&&now<Date.parse(expiry);
export function checkDirectControl(control,ledger,envelope=null){
  need(exactKeys(control,['schema_version','mode','envelope','revoked_envelopes'])&&control.schema_version===2&&control.mode==='direct'&&control.envelope===null&&envelope===null,'Direct control unavailable');
  const r=control.revoked_envelopes;
  need(Array.isArray(r)&&r.every(x=>typeof x==='string'&&/^[a-z0-9-]{1,80}$/.test(x))&&new Set(r).size===r.length&&legacyRevocations.every(x=>r.includes(x)),'Missing durable legacy revocations');
  need(exactKeys(ledger,['schema_version','revoked_decisions'])&&ledger.schema_version===1&&Array.isArray(ledger.revoked_decisions)&&ledger.revoked_decisions.every(id)&&new Set(ledger.revoked_decisions).size===ledger.revoked_decisions.length,'Invalid direct revocation ledger');
}
export function checkHistory(history,decisionId){
  need(Array.isArray(history)&&history.length>0&&history.length<=201,'Incomplete protected control history');
  let prior=[],priorDirect=[],seen=false;
  for(const entry of history){
    const c=entry.control,r=c.revoked_envelopes??[];
    need(c.schema_version===2&&Array.isArray(r)&&r.every(x=>typeof x==='string'&&/^[a-z0-9-]{1,80}$/.test(x))&&new Set(r).size===r.length&&prior.every(x=>r.includes(x)),'Legacy revocation removed');
    if(c.mode==='direct'){
      checkDirectControl(c,entry.ledger,entry.envelope);
      need(priorDirect.every(x=>entry.ledger.revoked_decisions.includes(x)),'Direct revocation removed');
      priorDirect=entry.ledger.revoked_decisions;seen=true;
    }else need(!seen&&['v1','v2'].includes(c.mode)&&entry.ledger===null,'Direct control reverted or unexpected legacy state');
    prior=r;
  }
  need(seen&&(!id(decisionId)||!priorDirect.includes(decisionId)),'Direct decision revoked or no direct control');
}
export function records(comments,owner,marker){
  need(Array.isArray(comments)&&id(owner?.id)&&typeof owner.login==='string','Missing owner comments');
  return comments.filter(c=>sameOwner(c.user,owner)&&typeof c.body==='string'&&c.body.startsWith(marker)).map(c=>{
    need(id(c.id)&&time(c.created_at)&&time(c.updated_at),'Invalid authenticated comment');
    const data=JSON.parse(c.body.slice(marker.length).trim());
    need(data&&typeof data==='object'&&!Array.isArray(data),'Invalid owner payload');
    return {data,id:c.id,user:c.user,created_at:c.created_at,immutable:c.created_at===c.updated_at};
  });
}
export function findRevoked(comments,owner,decisionId){
  const rs=records(comments,owner,revokeMarker);
  need(rs.every(r=>exactKeys(r.data,['action','decision_id'])&&r.data.action==='revoke-direct'&&id(r.data.decision_id)),'Malformed direct revocation');
  return rs.some(r=>r.data.decision_id===decisionId);
}
export function reviewActor(user,owner,workflow,event){
  return sameOwner(user,owner)||(workflow===reviewWorkflow&&event==='workflow_run'&&user?.login==='github-actions[bot]'&&user.type==='Bot'&&id(user.id));
}
export function checkRun({run,jobs,source,owner,runId,attempt,workflow,event,required,complete=true,skipped=[]}){
  need(id(runId)&&id(attempt)&&sha(source)&&run?.id===runId&&run.run_attempt===attempt&&run.head_sha===source&&
    run.head_branch==='develop'&&run.path===workflow&&run.repository?.full_name===repository&&
    event.includes(run.event)&&reviewActor(run.actor,owner,workflow,run.event)&&reviewActor(run.triggering_actor,owner,workflow,run.event),'Untrusted exact run');
  need(complete?run.status==='completed'&&run.conclusion==='success':run.status==='in_progress'&&run.conclusion===null,'Unexpected run state');
  need(Array.isArray(jobs)&&required.every(n=>jobs.filter(j=>j.name===n&&j.conclusion==='success').length===1&&jobs.filter(j=>j.name===n).length===1),'Missing successful run job');
  need(skipped.every(n=>jobs.filter(j=>j.name===n&&j.conclusion==='skipped').length===1&&jobs.filter(j=>j.name===n).length===1),'Unexpected publication or validation path');
}
export function mergePayload({pr,base,head,tree,evidence_run,evidence_attempt}){
  need(id(pr)&&[base,head,tree].every(sha)&&id(evidence_run)&&id(evidence_attempt),'Invalid exact merge identity');
  return {action:'merge-direct',pr,base,head,tree,evidence_run,evidence_attempt};
}
export function checkMergeEvidence({payload:v,run,jobs,deadline}){
  need(run?.id===v.evidence_run&&run.run_attempt===v.evidence_attempt&&run.head_sha===v.head&&run.event==='pull_request'&&
    run.path===ciWorkflow&&run.repository?.full_name===repository&&run.status==='completed'&&run.conclusion==='success'&&time(run.updated_at)&&
    time(deadline)&&Date.parse(run.updated_at)<=Date.parse(deadline),'Merge CI or decision chronology mismatch');
  for(const name of ['test','container','pr-classify','pr-fast-shadow','pr-gate']){
    need(jobs.filter(j=>j.name===name).length===1&&jobs.some(j=>j.name===name&&j.conclusion==='success'),'Missing full elevated PR check: '+name);
  }
}
export function checkMergeDecision({payload,comments,owner,run,jobs,deadline,decisionId}){
  const matches=records(comments,owner,mergeMarker).filter(r=>r.data.pr===payload.pr&&r.data.head===payload.head);
  need(matches.length===1,'Missing or ambiguous exact merge decision');
  const d=matches[0];
  need(d.immutable&&same(d.data,payload)&&(decisionId===undefined||d.id===decisionId),'Invalid exact merge decision');
  need(time(deadline)&&Date.parse(d.created_at)<=Date.parse(deadline),'Merge CI or decision chronology mismatch');
  checkMergeEvidence({payload,run,jobs,deadline:d.created_at});
  return {pr:payload.pr,decision_id:d.id,evidence_run:payload.evidence_run,evidence_attempt:payload.evidence_attempt};
}
export function checkMerge({source,tree,parents,pr,comments,owner,run,jobs}){
  need(sha(source)&&sha(tree)&&Array.isArray(parents)&&parents.length===2&&parents.every(sha)&&
    id(pr?.number)&&pr.merged===true&&pr.merge_commit_sha===source&&pr.base?.ref==='develop'&&pr.base.sha===parents[0]&&
    pr.base.repo?.full_name===repository&&pr.head?.sha===parents[1]&&sameOwner(pr.merged_by,owner)&&time(pr.merged_at),'Unreviewed source integration');
  const payload=mergePayload({pr:pr.number,base:parents[0],head:parents[1],tree,evidence_run:run?.id,evidence_attempt:run?.run_attempt});
  return checkMergeDecision({payload,comments,owner,run,jobs,deadline:pr.merged_at});
}
export function artifactIdentity(a){return {id:a.id,digest:a.digest,size:a.size_in_bytes};}
export function checkArtifactRef(a,max){
  need(exactKeys(a,['id','digest','size'])&&id(a.id)&&digest(a.digest)&&id(a.size)&&a.size<=max,'Invalid artifact reference');
}
export const smallLimit=16*1024*1024, imageLimit=2*1024*1024*1024;
export function selectArtifact({listing,name,run,source,expected,max}){
  need(id(run)&&sha(source)&&listing&&Array.isArray(listing.artifacts)&&listing.total_count===listing.artifacts.length,'Incomplete artifact listing');
  const found=listing.artifacts.filter(a=>a.name===name);
  need(found.length===1,'Missing or ambiguous artifact: '+name);
  const a=found[0],ref=artifactIdentity(a);
  checkArtifactRef(ref,max);
  need(a.expired===false&&a.workflow_run?.id===run&&a.workflow_run.head_sha===source&&(!expected||same(ref,expected)),'Artifact identity mismatch');
  return a;
}
export function checkDescriptor(d,now=Date.now()){
  need(exactKeys(d,['schema_version','source','tree','upstream','build_run','build_attempt','merge','security','image_archive','tar_sha256','image_id','protected_hash','policy_hash','risk_hash','runtime_hash','scope','expires_at'])&&
    d.schema_version===3&&sha(d.source)&&sha(d.tree)&&sha(d.upstream)&&id(d.build_run)&&id(d.build_attempt)&&
    exactKeys(d.merge,['pr','decision_id','evidence_run','evidence_attempt'])&&Object.values(d.merge).every(id)&&
    hex(d.tar_sha256)&&digest(d.image_id)&&[d.protected_hash,d.policy_hash,d.runtime_hash].every(hex)&&d.risk_hash===riskHash&&
    d.scope===scope&&d.expires_at===expiry&&unexpired(now),'Invalid or expired direct descriptor');
  checkArtifactRef(d.security,smallLimit);checkArtifactRef(d.image_archive,imageLimit);
  need(d.security.id!==d.image_archive.id,'Artifact identities overlap');
  return d;
}
export function approvalPayload(descriptor,descriptorArtifact,reviewRun,reviewAttempt,reviewArtifact,now=Date.now()){
  checkDescriptor(descriptor,now);
  checkArtifactRef(descriptorArtifact,smallLimit);checkArtifactRef(reviewArtifact,smallLimit);
  need(id(reviewRun)&&id(reviewAttempt)&&reviewRun!==descriptor.build_run&&new Set([descriptor.security.id,descriptor.image_archive.id,descriptorArtifact.id,reviewArtifact.id]).size===4,'Independent review identity invalid');
  return {action:'publish-direct',descriptor,descriptor_hash:canonicalHash(descriptor),descriptor_artifact:descriptorArtifact,
    review_run:reviewRun,review_attempt:reviewAttempt,review_artifact:reviewArtifact};
}
export function checkApproval({comments,owner,decisionId,payload,head,now=Date.now(),buildFinished,reviewFinished,history}){
  need(id(decisionId)&&unexpired(now)&&head===payload.descriptor.source,'Superseded or expired direct decision');
  checkHistory(history,decisionId);
  const ds=records(comments,owner,approvalMarker);
  const durable=history.at(-1).ledger.revoked_decisions;
  const matching=ds.filter(d=>d.data.descriptor?.source===head&&!durable.includes(d.id)&&!findRevoked(comments,owner,d.id));
  need(matching.length===1&&matching[0].id===decisionId&&matching[0].immutable&&same(matching[0].data,payload),'Missing, ambiguous, edited or mismatched direct approval');
  const d=matching[0];
  need(time(buildFinished)&&time(reviewFinished)&&Date.parse(buildFinished)<=Date.parse(reviewFinished)&&Date.parse(reviewFinished)<=Date.parse(d.created_at)&&Date.parse(d.created_at)<=now,'Approval predates independent review');
  need(!findRevoked(comments,owner,decisionId),'Direct approval revoked');
  return d;
}
export function checkEvent({event,actor,trigger,owner,issue,commentId,commentBody,source,head}){
  need(sameOwner(actor,owner)&&sameOwner(trigger,owner)&&id(commentId)&&sha(source)&&source===head,'Unauthorized direct event');
  if(event==='issue_comment')need(issue?.number===6&&!issue.pull_request&&typeof commentBody==='string'&&commentBody.startsWith(approvalMarker),'Unauthorized issue comment');
  else need(event==='workflow_dispatch','Unsupported direct event');
}
export function checkLoadedImage(inspect,d){
  const labels=inspect?.Config?.Labels;
  need(inspect?.Id===d.image_id&&inspect.Os==='linux'&&inspect.Architecture==='amd64'&&labels?.['org.opencontainers.image.source']==='https://github.com/'+repository&&
    labels['org.opencontainers.image.revision']===d.source&&labels['io.nootion.upstream.revision']===d.upstream,'Loaded image differs from approved image');
}
export function checkFreshScan(scan,d,original){
  const config=scan?.Metadata?.ImageConfig;
  need(scan?.ArtifactType==='container_image'&&scan.Metadata.ImageID===d.image_id&&config?.architecture==='amd64'&&config.os==='linux'&&
    config.config?.Labels?.['org.opencontainers.image.revision']===d.source&&config.config.Labels['io.nootion.upstream.revision']===d.upstream&&config.config.Labels['org.opencontainers.image.source']==='https://github.com/'+repository&&same(scan.Metadata.OS,original.Metadata.OS),'Fresh scan image mismatch');
  const identities=(report,type)=>{const a=report.Results?.filter(r=>r.Type===type);
    need(a?.length===1&&Array.isArray(a[0].Packages)&&a[0].Packages.length>0&&(!Object.hasOwn(a[0],'Vulnerabilities')||Array.isArray(a[0].Vulnerabilities)&&a[0].Vulnerabilities.length===0),'Missing or failed fresh scan: '+type);
    const values=a[0].Packages.map(p=>type==='alpine'?[p.Name,p.Version,p.Arch,p.SrcName,p.SrcVersion]:[p.Name,p.Version,p.FilePath,p.Identifier?.PURL]);
    need(values.every(v=>v.every(x=>typeof x==='string'&&x.length))&&new Set(values.map(v=>JSON.stringify(v))).size===values.length,'Invalid fresh scan inventory');
    return values.map(v=>JSON.stringify(v)).sort();
  };
  need(scan.Results?.length===2&&['alpine','node-pkg'].every(t=>same(identities(scan,t),identities(original,t))),'Fresh scan inventory differs');
}
export function makeManifest({payload,decisionId,registryDigest,publicationRun,publicationAttempt,freshScan},now=Date.now()){
  const d=payload.descriptor;
  checkDescriptor(d,now);
  checkArtifactRef(freshScan,smallLimit);
  need(id(decisionId)&&digest(registryDigest)&&id(publicationRun)&&id(publicationAttempt)&&publicationRun!==d.build_run&&publicationRun!==payload.review_run,'Invalid promotion identity');
  return {schema_version:3,channel:'candidate',source_sha:d.source,upstream_sha:d.upstream,image,digest:registryDigest,platform:'linux/amd64',
    security:{scope,expires_at:expiry,risk_hash:d.risk_hash},decision_id:decisionId,approval:payload,fresh_scan:freshScan,publication_run:publicationRun,publication_attempt:publicationAttempt};
}

export function checkBuildStatements(statements,d){
  const runUrl='https://github.com/'+repository+'/actions/runs/'+d.build_run+'/attempts/'+d.build_attempt;
  need(Array.isArray(statements)&&statements.some(s=>s.predicateType==='https://slsa.dev/provenance/v1'&&s.predicate?.runDetails?.metadata?.invocationId===runUrl),'Descriptor provenance does not bind exact build attempt');
}
export function checkPromotionStatements(statements,manifest){
  need(Array.isArray(statements)&&statements.some(s=>s.predicateType===predicateType&&same(s.predicate,manifest)),'Promotion attestation does not bind exact approved artifact');
}

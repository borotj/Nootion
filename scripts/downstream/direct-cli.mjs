// Entrypoints run from a trusted checkout. All values from event payloads are data.
import { readFileSync, appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { canonicalHash } from './candidate-v2-gate.mjs';
import { githubEvidenceAdapter } from './restricted-live-evidence.mjs';
import { repository, ciWorkflow, reviewWorkflow, promotionWorkflow, approvalMarker, checkEvent, sameOwner, need, id, sha, digest, same,
  makeManifest, checkDescriptor } from './direct-gate.mjs';
import { prepareDescriptor, reviewBuild, authorized, checkPromotionRun, inspectLocal, checkScanFile, verifyPromotionProof,
  writeJson, acquire, liveSource, verifyConsumerImage } from './direct-evidence.mjs';
const env=process.env, token=env.GH_TOKEN;
const n=v=>{need(typeof v==='string'&&/^[1-9][0-9]*$/.test(v)&&id(Number(v)),'Invalid numeric identifier');return Number(v);};
const out=(k,v)=>{need(typeof v==='string'||typeof v==='number','Invalid output');need(!/[\r\n]/.test(String(v)),'Multiline output');appendFileSync(env.GITHUB_OUTPUT,k+'='+v+'\n');};
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const exec=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024});
function trustedContext(source,workflow,events){
  need(token&&env.GITHUB_REPOSITORY===repository&&env.GITHUB_REF==='refs/heads/develop'&&env.GITHUB_SHA===source&&
    env.GITHUB_WORKFLOW_REF===repository+'/'+workflow+'@refs/heads/develop'&&events.includes(env.GITHUB_EVENT_NAME)&&
    env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.TRIGGERING_ACTOR===env.GITHUB_REPOSITORY_OWNER,'Unauthorized workflow context');
}
async function main(){
  const [cmd,arg]=process.argv.slice(2),source=env.GITHUB_SHA;
  if(cmd==='prepare'){
    trustedContext(source,ciWorkflow,['push','workflow_dispatch']);
    const d=await prepareDescriptor({source,token,runId:n(env.GITHUB_RUN_ID),attempt:n(env.GITHUB_RUN_ATTEMPT),tarHash:env.TAR_SHA256,imageId:env.EXPECTED_ID,securityId:n(env.SECURITY_ID),imageArchiveId:n(env.IMAGE_ARCHIVE_ID)});
    writeJson('direct-descriptor.json',d);return;
  }
  if(cmd==='review'){
    trustedContext(source,reviewWorkflow,['workflow_run','workflow_dispatch']);
    const buildId=n(env.BUILD_RUN),reviewId=n(env.GITHUB_RUN_ID),reviewAttempt=n(env.GITHUB_RUN_ATTEMPT);
    if(env.GITHUB_EVENT_NAME==='workflow_run'){
      const e=read(env.GITHUB_EVENT_PATH).workflow_run;
      need(e.id===buildId&&e.head_sha===source&&e.path===ciWorkflow&&e.conclusion==='success','Unexpected review trigger');
    }
    const result=await reviewBuild({source,token,buildId,reviewId,reviewAttempt});
    writeJson('direct-review.json',result);return;
  }
  if(cmd==='event'){
    trustedContext(source,promotionWorkflow,['issue_comment','workflow_dispatch']);
    const e=read(env.GITHUB_EVENT_PATH),api=githubEvidenceAdapter(token),owner=api.owner();
    const actor={id:n(env.GITHUB_ACTOR_ID),login:env.GITHUB_ACTOR};
    const decisionId=env.GITHUB_EVENT_NAME==='issue_comment'?e.comment?.id:n(env.INPUT_DECISION);
    checkEvent({event:env.GITHUB_EVENT_NAME,actor,trigger:{id:owner.id,login:env.TRIGGERING_ACTOR},owner,issue:e.issue,commentId:decisionId,commentBody:e.comment?.body,source,head:api.head()});
    if(env.GITHUB_EVENT_NAME==='issue_comment')need(e.action==='created'&&sameOwner(e.comment?.user,owner),'Untrusted comment author');
    else need(env.INPUT_SOURCE===source,'Manual source mismatch');
    out('decision',decisionId);return;
  }
  trustedContext(source,promotionWorkflow,['issue_comment','workflow_dispatch']);
  const decisionId=n(env.DECISION_ID),runId=n(env.GITHUB_RUN_ID),attempt=n(env.GITHUB_RUN_ATTEMPT);
  const ctx=await authorized({source,token,decisionId,load:['validate','load'].includes(cmd)});
  if(cmd==='validate'||cmd==='load'||cmd==='guard'||cmd==='scan'||cmd==='manifest'){
    checkPromotionRun(ctx,runId,attempt,cmd==='validate'||cmd==='scan'?'validate':'publish');
    if(cmd==='validate'||cmd==='load'){
      out('source',source);out('image_id',ctx.descriptor.image_id);out('expires_at',ctx.descriptor.expires_at);
    }else if(cmd==='scan'){
      checkScanFile(arg,ctx);inspectLocal(ctx.descriptor);
    }else if(cmd==='guard'){
      inspectLocal(ctx.descriptor);
    }else{
      inspectLocal(ctx.descriptor);
      const manifest=makeManifest({payload:ctx.payload,decisionId,registryDigest:env.IMAGE_DIGEST,publicationRun:runId,publicationAttempt:attempt});
      writeJson('candidate.json',manifest);
    }
    return;
  }
  throw Error('Unknown direct command');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});

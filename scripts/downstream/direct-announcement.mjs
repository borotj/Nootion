// Announce an approved direct promotion using the existing immutable release recovery.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { announceById } from './release-recovery.mjs';
import { releaseApi } from './candidate-announcement.mjs';
import { inspectManifest } from './registry-manifest.mjs';
import { authorized, checkPromotionRun, verifyPromotionProof, acquire, verifyFreshScanArtifact } from './direct-evidence.mjs';
import { repository, promotionWorkflow, ciWorkflow, smallLimit, need, id, sha, same, makeManifest } from './direct-gate.mjs';
const env=process.env,token=env.GH_TOKEN;
const n=v=>{need(typeof v==='string'&&/^[1-9][0-9]*$/.test(v)&&id(Number(v)),'Invalid ID');return Number(v);};
const api=path=>JSON.parse(execFileSync('gh',['api',path],{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024}));
function firstAnnouncement(source,runId,attempt){
  if(attempt!==1)return false;
  try{
    const root='repos/'+repository+'/actions/';
    for(const workflow of [ciWorkflow,promotionWorkflow]){
      const file=workflow.split('/').at(-1),r=api(root+'workflows/'+file+'/runs?head_sha='+source+'&per_page=100');
      if(!Array.isArray(r.workflow_runs)||r.total_count!==r.workflow_runs.length)return false;
      if(workflow===promotionWorkflow&&!r.workflow_runs.some(x=>x.id===runId))return false;
      for(const run of r.workflow_runs){
        if(run.id===runId||run.head_branch!=='develop'||!['push','workflow_dispatch','issue_comment'].includes(run.event))continue;
        if(run.status!=='completed'||!id(run.run_attempt)||run.run_attempt>10)return false;
        for(let a=1;a<=run.run_attempt;a++){
          const jobs=api(root+'runs/'+run.id+'/attempts/'+a+'/jobs?per_page=100');
          if(!Array.isArray(jobs.jobs)||jobs.total_count!==jobs.jobs.length)return false;
          const matches=jobs.jobs.filter(j=>j.name==='announce');
          if(matches.length!==1||matches[0].conclusion!=='skipped')return false;
        }
      }
    }
    return true;
  }catch{return false;}
}
async function main(){
  const source=env.GITHUB_SHA,runId=n(env.GITHUB_RUN_ID),attempt=n(env.GITHUB_RUN_ATTEMPT),decisionId=n(env.DECISION_ID);
  need(token&&sha(source)&&env.GITHUB_REPOSITORY===repository&&env.GITHUB_REF==='refs/heads/develop'&&
    env.GITHUB_WORKFLOW_REF===repository+'/'+promotionWorkflow+'@refs/heads/develop'&&
    ['issue_comment','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.TRIGGERING_ACTOR===env.GITHUB_REPOSITORY_OWNER,'Unauthorized direct announcement');
  const artifact=await acquire({token,run:runId,source,name:'direct-promotion',member:'candidate.json',max:smallLimit});
  try{
    const bytes=readFileSync(artifact.path),manifest=JSON.parse(bytes.toString('utf8'));
    const guard=async()=>{
      const ctx=await authorized({source,token,decisionId});
      checkPromotionRun(ctx,runId,attempt,'announce');
      const freshScan=await verifyFreshScanArtifact(ctx,runId,token,manifest.fresh_scan);
      const expected=makeManifest({payload:ctx.payload,decisionId,registryDigest:manifest.digest,publicationRun:runId,publicationAttempt:attempt,freshScan});
      need(same(expected,manifest),'Promotion manifest differs from exact approval');
      need(await inspectManifest({revision:source,imageId:ctx.descriptor.image_id,actor:env.GITHUB_ACTOR,token})===manifest.digest,'Registry identity changed');
      verifyPromotionProof(manifest,token);
      // Re-read live state after registry/provenance checks, not just before them.
      const last=await authorized({source,token,decisionId});
      need(same(last.payload,ctx.payload)&&last.state.api.head()===source,'Authorization changed before announcement');
    };
    await guard();
    const tag='candidate-'+source;
    await announceById({api:releaseApi({tag,revision:source,token,guard}),tag,revision:source,
      content:bytes,allowCreate:firstAnnouncement(source,runId,attempt)});
    console.log('Announced '+tag+' / '+manifest.digest);
  }finally{artifact.cleanup();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});

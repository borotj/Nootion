// Separate workflow acceptance evidence. The verifier is obtained from the protected checkout.
import { readFileSync } from 'node:fs';
import { githubEvidenceAdapter } from './restricted-live-evidence.mjs';
import { verifyFromTrustedCheckout } from './verify-candidate-direct.mjs';
import { writeJson } from './direct-evidence.mjs';
import { repository, reviewWorkflow, promotionWorkflow, need, id, sha, checkRun } from './direct-gate.mjs';
const env=process.env,token=env.GH_TOKEN;
const n=v=>{need(typeof v==='string'&&/^[1-9][0-9]*$/.test(v)&&id(Number(v)),'Invalid ID');return Number(v);};
async function main(){
  const source=env.GITHUB_SHA,runId=n(env.GITHUB_RUN_ID),attempt=n(env.GITHUB_RUN_ATTEMPT),promotion=n(env.PROMOTION_RUN);
  need(token&&sha(source)&&env.GITHUB_REPOSITORY===repository&&env.GITHUB_REF==='refs/heads/develop'&&
    env.GITHUB_WORKFLOW_REF===repository+'/'+reviewWorkflow+'@refs/heads/develop'&&
    ['workflow_run','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)&&[env.GITHUB_ACTOR,env.TRIGGERING_ACTOR].every(a=>a===env.GITHUB_REPOSITORY_OWNER||(env.GITHUB_EVENT_NAME==='workflow_run'&&a==='github-actions[bot]')),'Unauthorized consumer workflow');
  if(env.GITHUB_EVENT_NAME==='workflow_run'){
    const e=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,'utf8')).workflow_run;
    need(e.id===promotion&&e.head_sha===source&&e.path===promotionWorkflow&&e.conclusion==='success','Unexpected consumer trigger');
  }
  const api=githubEvidenceAdapter(token),owner=api.owner(),run=api.run(runId);
  checkRun({run,jobs:api.jobs(runId,attempt),source,owner,runId,attempt,workflow:reviewWorkflow,
    event:['workflow_run','workflow_dispatch'],required:[],complete:false});
  const result=await verifyFromTrustedCheckout({tag:'candidate-'+source,token});
  need(result.publication_run===promotion&&api.head()===source,'Consumer run does not match exact promotion');
  writeJson('direct-consumer.json',{...result,consumer_run:runId,consumer_attempt:attempt,verifier_revision:source});
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

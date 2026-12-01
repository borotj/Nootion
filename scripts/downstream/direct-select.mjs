// Read-only workflow-run selector. Skipped or unrelated workflows never become review evidence.
import { readFileSync, appendFileSync } from 'node:fs';
import { githubEvidenceAdapter } from './restricted-live-evidence.mjs';
import { repository, reviewWorkflow, ciWorkflow, promotionWorkflow, need, id, sha, checkRun } from './direct-gate.mjs';
const env=process.env,token=env.GH_TOKEN,source=env.GITHUB_SHA;
const output=(key,value)=>appendFileSync(env.GITHUB_OUTPUT,key+'='+value+'\n');
function main(){
  need(token&&sha(source)&&env.GITHUB_REPOSITORY===repository&&env.GITHUB_REF==='refs/heads/develop'&&
    env.GITHUB_WORKFLOW_REF===repository+'/'+reviewWorkflow+'@refs/heads/develop'&&
    ['workflow_run','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)&&[env.GITHUB_ACTOR,env.TRIGGERING_ACTOR].every(a=>a===env.GITHUB_REPOSITORY_OWNER||(env.GITHUB_EVENT_NAME==='workflow_run'&&a==='github-actions[bot]')),'Unauthorized review selection');
  const manual=env.GITHUB_EVENT_NAME==='workflow_dispatch',api=githubEvidenceAdapter(token),owner=api.owner();
  const e=manual?null:JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,'utf8')).workflow_run;
  const mode=manual?env.INPUT_PURPOSE:e?.path===ciWorkflow?'review':e?.path===promotionWorkflow?'consumer':'none';
  const runId=manual?Number(env.INPUT_RUN):e?.id;
  need(id(runId)&&['review','consumer'].includes(mode),'Invalid review selection');
  if(manual)need(/^[1-9][0-9]*$/.test(env.INPUT_RUN??'')&&env.INPUT_SOURCE===source,'Manual review source mismatch');
  else if(e.head_sha!==source||e.head_branch!=='develop'||e.head_repository?.full_name!==repository||e.conclusion!=='success'||api.head()!==source){output('mode','none');return;}
  const run=api.run(runId),jobs=api.jobs(runId,run.run_attempt);
  const required=mode==='review'?['test','container','direct-prepare']:['validate','publish','announce'];
  if(!required.every(n=>jobs.filter(j=>j.name===n&&j.conclusion==='success').length===1)){
    if(manual)throw Error('Selected workflow has no completed direct evidence');
    output('mode','none');return;
  }
  checkRun({run,jobs,source,owner,runId,attempt:run.run_attempt,workflow:mode==='review'?ciWorkflow:promotionWorkflow,
    event:mode==='review'?['push','workflow_dispatch']:['issue_comment','workflow_dispatch'],required,
    skipped:mode==='review'?['v2-gate','publish','announce']:[]});
  need(api.head()===source,'Review source superseded');
  output('mode',mode);output('run',runId);output('source',source);
}
try{main();}catch(e){console.error(e.message);process.exitCode=1;}

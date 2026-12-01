// Scheduled drift comparison is not publication authorization.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { githubEvidenceAdapter } from './restricted-live-evidence.mjs';
import { acquire, verifyPromotionProof } from './direct-evidence.mjs';
import { discoverPublicDirect } from './verify-candidate-direct.mjs';
import { repository, reviewWorkflow, promotionWorkflow, need, id, sha, hex, smallLimit, checkRun } from './direct-gate.mjs';
const token=process.env.GH_TOKEN, root='repos/'+repository+'/actions/';
const request=path=>JSON.parse(execFileSync('gh',['api',path],{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024}));
async function main(){
  need(token,'Monitoring requires read-only GitHub credential');
  const current=JSON.parse(readFileSync(process.argv[2],'utf8'));
  need(hex(current.runtime_sha256),'Missing current runtime fingerprint');
  const api=githubEvidenceAdapter(token),owner=api.owner();
  // Bounded newest-first discovery of independently completed consumer runs. Absence or
  // expired evidence is reported as unavailable; never fall back to a legacy approved hash.
  const response=request(root+'workflows/'+reviewWorkflow.split('/').at(-1)+'/runs?branch=develop&status=success&per_page=100');
  need(Array.isArray(response.workflow_runs)&&response.total_count===response.workflow_runs.length,'Consumer baseline listing incomplete');
  const runs=response.workflow_runs.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  for(const run of runs){
    need(id(run.id)&&id(run.run_attempt)&&sha(run.head_sha),'Invalid consumer run identity');
    const jobs=api.jobs(run.id,run.run_attempt);
    if(!jobs.some(j=>j.name==='consumer'&&j.conclusion==='success'))continue;
    checkRun({run,jobs,source:run.head_sha,owner,runId:run.id,attempt:run.run_attempt,workflow:reviewWorkflow,
      event:['workflow_run','workflow_dispatch'],required:['consumer'],skipped:['review']});
    const a=await acquire({token,run:run.id,source:run.head_sha,name:'direct-consumer',member:'direct-consumer.json',max:smallLimit});
    try{
      const v=JSON.parse(readFileSync(a.path,'utf8')), {manifest,bytes}=await discoverPublicDirect('candidate-'+run.head_sha);
      need(v.verified===true&&v.source===run.head_sha&&v.consumer_run===run.id&&v.consumer_attempt===run.run_attempt&&v.verifier_revision===run.head_sha&&
        v.digest===manifest.digest&&v.manifest_sha256==='sha256:'+createHash('sha256').update(bytes).digest('hex')&&
        v.decision_id===manifest.decision_id&&v.publication_run===manifest.publication_run&&v.publication_attempt===manifest.publication_attempt&&
        v.runtime_hash===manifest.approval?.descriptor?.runtime_hash&&v.scope===manifest.security?.scope&&v.expires_at===manifest.security?.expires_at,'Historical consumer evidence mismatch');
      const p=api.run(v.publication_run);
      checkRun({run:p,jobs:api.jobs(p.id,v.publication_attempt),source:v.source,owner,runId:p.id,attempt:v.publication_attempt,workflow:promotionWorkflow,
        event:['issue_comment','workflow_dispatch'],required:['validate','publish','announce']});
      verifyPromotionProof(manifest,token);
      console.log('Last independently accepted direct runtime: '+v.runtime_hash+' from '+v.source);
      need(current.runtime_sha256===v.runtime_hash,'Scheduled direct runtime drift; review required');
      return;
    }finally{a.cleanup();}
  }
  throw Error('No independently accepted direct candidate baseline');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

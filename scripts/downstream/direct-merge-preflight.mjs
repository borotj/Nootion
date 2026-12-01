// Read-only premerge decision generation and verification. Never posts, merges or publishes.
import { pathToFileURL } from 'node:url';
import { githubEvidenceAdapter } from './restricted-live-evidence.mjs';
import { repository, mergeMarker, need, id, sha, same, records, mergePayload, checkMergeEvidence, checkMergeDecision } from './direct-gate.mjs';

function openRefs(pr,expected,current){
  need(current===expected.base,'Current develop changed');
  need(pr?.number===expected.pr&&pr.state==='open'&&pr.draft===false&&pr.merged===false&&pr.mergeable===true&&
    pr.base?.repo?.full_name===repository&&pr.base.ref==='develop'&&pr.base.sha===expected.base&&
    pr.head?.sha===expected.head&&sha(pr.merge_commit_sha),'Open PR or exact merge preview changed or unavailable');
  return pr.merge_commit_sha;
}

export function preflightMerge(api,expected,{decisionId,now=Date.now()}={}){
  const payload=mergePayload(expected);
  need(Number.isFinite(now)&&(decisionId===undefined||id(decisionId)),'Invalid preflight input');
  const deadline=new Date(now).toISOString();
  const owner=api.owner(), pr=api.pr(payload.pr);
  const preview=openRefs(pr,payload,api.head());
  const head=api.commit(payload.head), merge=api.commit(preview);
  need(head?.sha===payload.head&&head.tree?.sha===payload.tree&&merge?.sha===preview&&merge.tree?.sha===payload.tree&&
    same(merge.parents?.map(p=>p.sha),[payload.base,payload.head]),'Reviewed head or prospective merge tree/parents differ');
  const run=api.run(payload.evidence_run), jobs=api.jobs(payload.evidence_run,payload.evidence_attempt);
  const comments=api.issueComments(payload.pr);
  let result;
  if(decisionId===undefined){
    checkMergeEvidence({payload,run,jobs,deadline});
    need(!records(comments,owner,mergeMarker).some(r=>r.data.pr===payload.pr&&r.data.head===payload.head),'Exact decision already recorded; verify it instead');
    result=mergeMarker+'\n'+JSON.stringify(payload);
  }else result=checkMergeDecision({payload,comments,owner,run,jobs,deadline,decisionId});
  need(openRefs(api.pr(payload.pr),payload,api.head())===preview,'Prospective merge changed during preflight');
  return result;
}

function positive(value){
  need(typeof value==='string'&&/^[1-9][0-9]*$/.test(value)&&id(Number(value)),'Invalid numeric identifier');
  return Number(value);
}
function main(){
  const [mode,pr,base,head,tree,run,attempt,decision,...extra]=process.argv.slice(2);
  need(extra.length===0&&((mode==='generate'&&decision===undefined)||(mode==='check'&&decision!==undefined)),
    'Usage: direct-merge-preflight.mjs generate|check PR BASE HEAD TREE CI_RUN CI_ATTEMPT [DECISION_ID]');
  const result=preflightMerge(githubEvidenceAdapter(process.env.GH_TOKEN),{
    pr:positive(pr),base,head,tree,evidence_run:positive(run),evidence_attempt:positive(attempt)
  },{decisionId:decision===undefined?undefined:positive(decision)});
  process.stdout.write((typeof result==='string'?result:JSON.stringify(result))+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{main();}catch(e){console.error(e.message);process.exitCode=1;}
}

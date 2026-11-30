// Trusted-base classifier. This script and dependencies must come from the base checkout.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkControl, envelopePayloadHash } from './candidate-v2-gate.mjs';
import { githubEvidenceAdapter, readDecisions, readRevocations, readGitTree, protectedTreeFingerprint } from './restricted-live-evidence.mjs';
import { policyFingerprint, riskFingerprint } from './candidate-v2-shadow.mjs';
import { gitSemanticEvidence } from './semantic-classifier.mjs';
import { classifyChange, evaluateEnvelope } from './restricted-envelope.mjs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024});
const read=p=>JSON.parse(readFileSync(p,'utf8'));
export function classifyTrustedPr({base,head,token,now=Date.now()}){
  if(!/^[0-9a-f]{40}$/.test(base)||!/^[0-9a-f]{40}$/.test(head)||git('rev-parse','HEAD').trim()!==base)throw Error('Incorrect trusted base checkout');
  git('merge-base','--is-ancestor',base,head);
  const control=read('docs/downstream/candidate-delivery.json');
  if(control.mode!=='v2')return 'elevated';
  const record=read('docs/downstream/restricted-envelope.json');
  checkControl(control,record);
  const api=githubEvidenceAdapter(token), owner=api.owner(), envelopeHash=envelopePayloadHash(record);
  const comments=api.issueComments(6);
  const approvals=readDecisions(comments,owner).filter(d=>d.action==='activate'&&d.envelope_id===record.id&&d.envelope_hash===envelopeHash);
  if(approvals.length!==1)return 'elevated';
  const envelope={...record,decision_id:approvals[0].id},entries=readGitTree(base);
  // No runtime claim is made by this pre-merge classifier. The full integrated build independently verifies it.
  evaluateEnvelope({current:{source:base,current_head:api.head(),upstream:read('docs/downstream/baseline.json').stable_revision,
    protected_hash:protectedTreeFingerprint(entries),policy_hash:policyFingerprint(entries),
    risk_hash:riskFingerprint(read('docs/downstream/security-review.json')),runtime_hash:envelope.runtime_hash,envelope_hash:envelopeHash},
    envelope,approval:approvals[0],owner,revocations:readRevocations(comments,owner),complete:true,now});
  const paths=git('diff','--name-only','--no-renames','-z',base,head).split('\0').filter(Boolean);
  return classifyChange({paths,semantic:gitSemanticEvidence(base,head),
    protectedUnchanged:protectedTreeFingerprint(entries)===protectedTreeFingerprint(readGitTree(head))});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(classifyTrustedPr({base:process.argv[2],head:process.argv[3],token:process.env.GH_TOKEN}));}
  catch(e){console.error('Escalating PR: '+e.message);console.log('elevated');}
}

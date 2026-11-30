// Trusted-base classifier. This script and dependencies must come from the base checkout.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readGitTree, protectedTreeFingerprint } from './restricted-live-evidence.mjs';
import { loadLivePolicy } from './candidate-v2-shadow.mjs';
import { gitSemanticEvidence } from './semantic-classifier.mjs';
import { classifyChange } from './restricted-envelope.mjs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024});
const read=p=>JSON.parse(readFileSync(p,'utf8'));
export async function classifyTrustedPr({base,head,token,now=Date.now()}){
  if(!/^[0-9a-f]{40}$/.test(base)||!/^[0-9a-f]{40}$/.test(head)||git('rev-parse','HEAD').trim()!==base)throw Error('Incorrect trusted base checkout');
  git('merge-base','--is-ancestor',base,head);
  const control=read('docs/downstream/candidate-delivery.json');
  if(control.mode!=='v2')return 'elevated';
  const state=await loadLivePolicy({revision:base,token,now});
  if(!state)return 'elevated';
  const entries=readGitTree(base);
  const paths=git('diff','--name-only','--no-renames','-z',base,head).split('\0').filter(Boolean);
  return classifyChange({paths,semantic:gitSemanticEvidence(base,head),
    protectedUnchanged:protectedTreeFingerprint(entries)===protectedTreeFingerprint(readGitTree(head))});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(await classifyTrustedPr({base:process.argv[2],head:process.argv[3],token:process.env.GH_TOKEN}));}
  catch(e){console.error('Escalating PR: '+e.message);console.log('elevated');}
}

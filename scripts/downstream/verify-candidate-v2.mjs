// Reference independent consumer CLI. Execute from a trusted, pinned verifier checkout,
// with the candidate Git checkout as working directory (data only). Never run the candidate.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { verifyIndependentCandidate } from './candidate-v2-consumer.mjs';
import { downloadSecurityArtifact } from './candidate-artifact-evidence.mjs';
import { readRuntime,evaluateLiveV2 } from './candidate-v2-shadow.mjs';
import { githubEvidenceAdapter } from './restricted-live-evidence.mjs';
const repo='borotj/Nootion', image='ghcr.io/borotj/nootion';
const need=(ok,message)=>{if(!ok)throw Error(message);};
const exec=(cmd,args,timeout=30000)=>execFileSync(cmd,args,{encoding:'utf8',timeout,maxBuffer:16*1024*1024});
async function publicRequest(url,binary=false){
  const res=await fetch(url,{headers:{Accept:binary?'application/octet-stream':'application/vnd.github+json',
    'User-Agent':'nootion-independent-verifier'},redirect:binary?'follow':'error',signal:AbortSignal.timeout(20000)});
  need(res.ok&&new URL(res.url).protocol==='https:'&&res.body,'Public candidate evidence unavailable');
  const reader=res.body.getReader(), chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      need(size<=256*1024,'Public candidate evidence exceeded bound');
      chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel();}
  const bytes=Buffer.concat(chunks);
  return binary?bytes:JSON.parse(bytes.toString('utf8'));
}
export async function verifyFromTrustedCheckout({tag,token}){
  need(/^candidate-[0-9a-f]{40}$/.test(tag)&&typeof token==='string'&&token.length>0,'Exact candidate tag and read-only GitHub credential required');
  const source=tag.slice('candidate-'.length);
  need(exec('git',['rev-parse','HEAD']).trim()===source,'Candidate Git data checkout is not the exact source');
  const root='https://api.github.com/repos/'+repo;
  let download;
  try{
    const adapter={
      publicRelease: t=>publicRequest(root+'/releases/tags/'+t),
      publicAsset: asset=>{
        const url='https://github.com/'+repo+'/releases/download/'+tag+'/candidate.json';
        need(asset.browser_download_url===url&&asset.name==='candidate.json','Unexpected public asset URL');
        return publicRequest(url,true);
      },
      tagRef:t=>publicRequest(root+'/git/ref/tags/'+t),
      exactRunEvidence:async(runId,revision)=>{
        download=await downloadSecurityArtifact({token,runId,source:revision});
        // Read actual runtime evidence with the independently resolved upstream label.
        const baseline=JSON.parse(exec('git',['show',revision+':docs/downstream/baseline.json']));
        return {normalized:readRuntime(download.dir,revision,baseline.stable_revision),artifact:download.artifact};
      },
      verifyProvenance:async({digest,source,workflow,ref})=>{
        exec('gh',['attestation','verify','oci://'+image+'@'+digest,'--repo',repo,'--signer-workflow',workflow,
          '--source-ref',ref,'--source-digest',source],120000);
        return true;
      },
      pullInspect:async(ref)=>{
        exec('docker',['pull','--platform','linux/amd64',ref],180000);
        const result=JSON.parse(exec('docker',['image','inspect',ref]));
        need(Array.isArray(result)&&result.length===1,'Ambiguous local image inspection');
        return result[0];
      },
      verifyLivePolicy:({manifest})=>evaluateLiveV2({revision:source,dir:download.dir,token,runId:manifest.workflow_run,
        phase:'consumer',imageDigest:manifest.digest,manifest,artifact:download.artifact}),
      currentHead:()=>githubEvidenceAdapter(token).head()
    };
    return await verifyIndependentCandidate({adapter,tag});
  }finally{download?.cleanup();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  verifyFromTrustedCheckout({tag:process.argv[2],token:process.env.GH_TOKEN}).then(m=>{
    console.log(JSON.stringify({verified:true,source:m.source_sha,digest:m.digest,scope:m.security.scope,expires_at:m.security.expires_at},null,2));
  }).catch(e=>{console.error(e.message);process.exitCode=1;});
}

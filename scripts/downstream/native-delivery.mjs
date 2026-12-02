// Small native delivery guards. No approval envelope or manifest protocol.
import {execFileSync} from 'node:child_process';
import {appendFileSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inspectManifest,requireLocalIdentity} from './registry-manifest.mjs';
const repo='borotj/Nootion', image='ghcr.io/borotj/nootion', workflow='.github/workflows/ci.yml';
const sha=/^[a-f0-9]{40}$/, digest=/^sha256:[a-f0-9]{64}$/;
const need=(v,m)=>{if(!v)throw Error(m);};
const exec=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',timeout:60000,maxBuffer:16*1024*1024}).trim();
const git=(...args)=>exec('git',args);
const api=path=>JSON.parse(exec('gh',['api',path]));
export function planDelivery({event,purpose,current,source,actor,trigger,owner,protectedRef,transition,channel,exact}){
  need(sha.test(source)&&source===current&&actor===owner&&trigger===owner&&protectedRef,'Untrusted or stale develop delivery');
  if(event==='push'){
    if(!channel){
      need(transition&&!exact,'Missing established develop channel or partial bootstrap; explicit reconciliation required');
      return 'validate';
    }
    need(!transition,'Unexpected existing channel at transition');
  } else {
    need(event==='workflow_dispatch'&&['bootstrap','retry'].includes(purpose),'Invalid native delivery event');
    if(purpose==='bootstrap'){
      need(transition&&!channel&&!exact,'Bootstrap is allowed once on the exact transition merge before any native tag exists');
      return 'build';
    }
    need(channel,'Retry requires initialized channel; partial bootstrap needs reconciliation');
  }
  return exact?'reuse':'build';
}
export function requireChannelIdentity(actual,expected){
  need(actual&&expected&&['digest','platform_digest','config','source'].every(k=>actual[k]===expected[k]),
    'Channel root/platform/config/source identity differs');
}
export function requirePreviousChannel(before,previousDigest){
  need((before?.digest||'')===previousDigest,'Channel changed during delivery');
}
export function verifyCopyPreview(preview,expectedDigest){
  const hash=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
  need(hash(preview)===expectedDigest||(preview.at(-1)===10&&hash(preview.subarray(0,-1))===expectedDigest),
    'Native manifest copy would change root bytes');
}
export function invocationId(verified,sourceDigest){
  need(Array.isArray(verified)&&verified.length>0&&digest.test(sourceDigest),'Missing verified provenance');
  const ids=new Set();
  for(const v of verified){
    const s=v.verificationResult?.statement;
    need(s?.predicateType==='https://slsa.dev/provenance/v1'&&Array.isArray(s.subject)&&
      s.subject.some(x=>x.name===image&&x.digest?.sha256===sourceDigest.slice(7)),'Provenance subject mismatch');
    const invocation=s.predicate?.runDetails?.metadata?.invocationId;
    const match=/^https:\/\/github\.com\/borotj\/Nootion\/actions\/runs\/([1-9]\d*)\/attempts\/([1-9]\d*)$/.exec(invocation||'');
    need(match,'Invalid native build invocation');
    ids.add(match[1]+'/'+match[2]);
  }
  need(ids.size===1,'Ambiguous build provenance');
  const [run,attempt]=[...ids][0].split('/');return {run,attempt};
}
export function verifyBuildJobs({run,jobs,artifacts,source,runId,attempt}){
  need(String(run?.id)===runId&&String(run.run_attempt)===attempt&&run.head_sha===source&&
    run.head_branch==='develop'&&run.path===workflow&&run.repository?.full_name===repo&&
    ['push','workflow_dispatch'].includes(run.event),'Wrong build run identity');
  need(Array.isArray(jobs)&&['test','delivery'].every(name=>jobs.filter(j=>j.name===name&&j.conclusion==='success').length===1),
    'Missing successful native test or delivery job');
  need(Array.isArray(artifacts)&&['audit-','image-security-'].every(prefix=>artifacts.filter(a=>
    a.name===prefix+attempt&&!a.expired&&a.size_in_bytes>0&&String(a.workflow_run?.id)===runId&&a.workflow_run?.head_sha===source).length===1),
    'Native security evidence missing or expired');
}
function checkHead(source){
  need(sha.test(source)&&git('rev-parse','HEAD')===source&&
    api('repos/'+repo+'/branches/develop').commit?.sha===source,'Develop source is no longer current');
}
function transition(source){
  const parents=git('rev-list','--parents','-n','1',source).split(' ');
  if(parents.length!==3)return false;
  const previous=JSON.parse(git('show',parents[1]+':docs/downstream/security-review.json'));
  return !previous.native_policy&&Boolean(JSON.parse(readFileSync('docs/downstream/security-review.json','utf8')).native_policy);
}
function ownerIntegration(source,owner){
  const prs=api('repos/'+repo+'/commits/'+source+'/pulls');
  const merged=prs.filter(p=>p.merge_commit_sha===source&&p.base?.ref==='develop'&&p.merged_at);
  need(merged.length===1,'Source is not a unique protected PR merge');
  const p=api('repos/'+repo+'/pulls/'+merged[0].number);
  need(p.merged===true&&p.merged_by?.login===owner&&p.merge_commit_sha===source,'Integration was not merged by owner');
}
export async function verifyProvenance(identity){
  need(identity&&digest.test(identity.digest)&&sha.test(identity.source),'Invalid image identity');
  const verified=JSON.parse(exec('gh',['attestation','verify','oci://'+image+'@'+identity.digest,
    '--repo',repo,'--signer-workflow',repo+'/'+workflow,'--source-ref','refs/heads/develop',
    '--source-digest',identity.source,'--deny-self-hosted-runners','--predicate-type','https://slsa.dev/provenance/v1','--format','json']));
  const {run,attempt}=invocationId(verified,identity.digest);
  const root='repos/'+repo+'/actions/runs/'+run;
  const metadata=api(root+'/attempts/'+attempt), jobList=api(root+'/attempts/'+attempt+'/jobs?per_page=100'),
    artifactList=api(root+'/artifacts?per_page=100');
  need(jobList.total_count===jobList.jobs?.length&&artifactList.total_count===artifactList.artifacts?.length,'Incomplete native evidence listing');
  verifyBuildJobs({run:metadata,jobs:jobList.jobs,artifacts:artifactList.artifacts,source:identity.source,runId:run,attempt});
  return {run,attempt};
}
function verifyChannelAcceptance(source){
  const list=api('repos/'+repo+'/actions/workflows/ci.yml/runs?head_sha='+source+'&branch=develop&status=success&per_page=100');
  need(Array.isArray(list.workflow_runs)&&list.total_count===list.workflow_runs.length,'Incomplete channel acceptance history');
  for(const run of list.workflow_runs){
    if(run.head_sha!==source||run.head_branch!=='develop'||run.path!==workflow||run.repository?.full_name!==repo||
      run.conclusion!=='success'||!['push','workflow_dispatch'].includes(run.event))continue;
    const jobs=api('repos/'+repo+'/actions/runs/'+run.id+'/attempts/'+run.run_attempt+'/jobs?per_page=100');
    need(jobs.total_count===jobs.jobs?.length,'Incomplete channel job history');
    if(['verify','channel'].every(name=>jobs.jobs.filter(j=>j.name===name&&j.conclusion==='success').length===1))return;
  }
  throw Error('Channel has no independently verified successful native advance; explicit reconciliation required');
}
async function channelState(source){
  const channel=await inspectManifest('develop');
  if(channel){
    await verifyProvenance(channel);
    verifyChannelAcceptance(channel.source);
    git('merge-base','--is-ancestor',channel.source,source);
    const exact=await inspectManifest('develop-'+channel.source);
    need(exact?.digest===channel.digest,'Channel is not bound to its immutable tag');
  }
  return channel;
}
const output=values=>appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(values).map(([k,v])=>k+'='+v+'\n').join(''));
async function main(){
  const [command,source,expectedDigest,expectedConfig,expectedLocal]=process.argv.slice(2);
  checkHead(source);
  if(command==='plan'){
    const owner=process.env.OWNER;
    ownerIntegration(source,owner);
    const channel=await channelState(source), exact=await inspectManifest('develop-'+source);
    const mode=planDelivery({event:process.env.GITHUB_EVENT_NAME,purpose:process.env.PURPOSE,current:source,source,
      actor:process.env.GITHUB_ACTOR,trigger:process.env.TRIGGERING_ACTOR,owner,protectedRef:process.env.PROTECTED_REF==='true',
      transition:transition(source),channel,exact});
    if(mode==='reuse')await verifyProvenance(exact);
    output({mode,digest:exact?.digest||'',config:exact?.config||'',platform:exact?.platform_digest||'',channel:channel?.digest||''});
  }else if(command==='verify'){
    const exact=await inspectManifest('develop-'+source);
    need(exact?.digest===expectedDigest&&exact.config===expectedConfig,'Published image identity differs from tested image');
    requireLocalIdentity(expectedLocal,exact);
    const provenance=await verifyProvenance(exact);
    output({digest:exact.digest,config:exact.config,run:provenance.run,attempt:provenance.attempt});
    console.log(JSON.stringify({...exact,...provenance}));
  }else if(command==='monitor'){
    const channel=await channelState(source);
    need(channel,'No accepted native channel; qualification or reconciliation required');
    const proof=await verifyProvenance(channel);
    const dir=mkdtempSync(join(tmpdir(),'nootion-native-monitor-'));
    try{
      exec('gh',['run','download',proof.run,'--repo',repo,'--name','image-security-'+proof.attempt,'--dir',dir]);
      const previous=JSON.parse(readFileSync(join(dir,'normalized.json'),'utf8'));
      const current=JSON.parse(readFileSync('security-evidence/normalized.json','utf8'));
      requireLocalIdentity(previous.image_id,channel);
      need(previous.source_sha===channel.source&&
        /^[a-f0-9]{64}$/.test(previous.runtime_sha256)&&current.runtime_sha256===previous.runtime_sha256,
        'Scheduled runtime drift or missing native evidence; review required');
      const policy=JSON.parse(readFileSync('docs/downstream/security-review.json','utf8'));
      const vendor=JSON.parse(readFileSync('security-evidence/vendor.json','utf8'));
      need(vendor.sha256===policy.native_policy?.reviewed_vendor_sha256,'Installed vendor security evidence changed');
      console.log('Runtime unchanged from accepted '+channel.digest);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }else if(command==='advance'){
    const exact=await inspectManifest('develop-'+source);
    need(exact?.digest===expectedDigest&&exact.config===expectedConfig,'Exact image changed before channel update');
    const before=await channelState(source);
    requirePreviousChannel(before,process.env.PREVIOUS_CHANNEL);
    await verifyProvenance(exact);
    checkHead(source);
    if(before?.digest!==exact.digest){
      const args=['buildx','imagetools','create','--prefer-index=false','--tag',image+':develop',image+'@'+exact.digest];
      const preview=execFileSync('docker',[...args,'--dry-run'],{timeout:60000});
      verifyCopyPreview(preview,exact.digest);
      checkHead(source);
      exec('docker',args);
    }
    const after=await inspectManifest('develop');
    requireChannelIdentity(after,exact);
    checkHead(source);
    console.log('Accepted '+image+'@'+exact.digest+' from '+source);
  }else throw Error('Unknown native delivery operation');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(e=>{console.error(e.message);process.exitCode=1;});

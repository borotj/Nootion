import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { repository, image, scope, expiry, riskHash, legacyRevocations, ciWorkflow, reviewWorkflow, promotionWorkflow,
  mergeMarker, approvalMarker, revokeMarker, checkDirectControl, checkHistory, checkMerge, checkRun, checkDescriptor, selectArtifact,
  approvalPayload, checkApproval, checkEvent, checkLoadedImage, checkFreshScan, makeManifest, smallLimit, predicateType, checkBuildStatements, checkPromotionStatements } from './direct-gate.mjs';
import { preflightMerge } from './direct-merge-preflight.mjs';
import { directPrepareRequest, candidateRequest } from './candidate-policy.mjs';
import { checkControl } from './candidate-v2-gate.mjs';
import { checkPublicDirect } from './verify-candidate-direct.mjs';
import { alpineSecuritySnapshot } from './direct-vendor.mjs';
const now=Date.parse('2026-12-01T10:00:00Z'), owner={id:123,login:'maintainer'};
const source='a'.repeat(40), base='b'.repeat(40), head='c'.repeat(40), tree='d'.repeat(40), upstream='e'.repeat(40);
const h=c=>c.repeat(64), dg=c=>'sha256:'+h(c);
const ref=(id,c)=>({id,digest:dg(c),size:1024});
const control={schema_version:2,mode:'direct',envelope:null,revoked_envelopes:[...legacyRevocations]};
const ledger={schema_version:1,revoked_decisions:[]};
const history=[{control:{schema_version:2,mode:'v2',envelope:legacyRevocations.at(-1),revoked_envelopes:legacyRevocations.slice(0,-1)},ledger:null,envelope:{}},{control,ledger,envelope:null}];
const descriptor={schema_version:3,source,tree,upstream,build_run:101,build_attempt:1,
  merge:{pr:58,decision_id:700,evidence_run:90,evidence_attempt:1},security:ref(1,'a'),image_archive:ref(2,'b'),tar_sha256:h('c'),image_id:dg('d'),
  protected_hash:h('e'),policy_hash:h('f'),risk_hash:riskHash,runtime_hash:h('1'),scope,expires_at:expiry};
const payload=approvalPayload(descriptor,ref(3,'3'),102,1,ref(4,'4'),now);
const comment=(marker,data,changes={})=>({id:900,user:owner,created_at:'2026-12-01T09:30:00Z',updated_at:'2026-12-01T09:30:00Z',body:marker+'\n'+JSON.stringify(data),...changes});
const approved=comment(approvalMarker,payload);
const state={comments:[approved],owner,decisionId:900,payload,head:source,now,buildFinished:'2026-12-01T09:00:00Z',reviewFinished:'2026-12-01T09:20:00Z',history};
const run=(id,path,event,changes={})=>({id,run_attempt:1,head_sha:source,head_branch:'develop',path,repository:{full_name:repository},event,
  actor:owner,triggering_actor:owner,status:'completed',conclusion:'success',updated_at:'2026-12-01T09:00:00Z',...changes});
const jobs=(required,skipped=[])=>[...required.map(name=>({name,conclusion:'success'})),...skipped.map(name=>({name,conclusion:'skipped'}))];
const labels={'org.opencontainers.image.source':'https://github.com/'+repository,'org.opencontainers.image.revision':source,'io.nootion.upstream.revision':upstream};
const scan={ArtifactType:'container_image',Metadata:{ImageID:descriptor.image_id,ImageConfig:{architecture:'amd64',os:'linux',config:{Labels:labels}},OS:{Family:'alpine',Name:'3.24.4'}},
  Results:[{Type:'alpine',Packages:[{Name:'busybox',Version:'1.37.0-r32',Arch:'x86_64',SrcName:'busybox',SrcVersion:'1.37.0-r32'}]},{Type:'node-pkg',Packages:[{Name:'cross-spawn',Version:'7.1.0',FilePath:'node_modules/cross-spawn/package.json',Identifier:{PURL:'pkg:npm/cross-spawn@7.1.0'}}]}]};
test('direct migration is exclusive, with five sticky legacy revocations and direct ledger continuity',()=>{
  assert.doesNotThrow(()=>checkDirectControl(control,ledger));
  assert.throws(()=>checkControl(control,null),/Invalid|Unknown/);
  assert.throws(()=>checkDirectControl({...control,revoked_envelopes:legacyRevocations.slice(0,4)},ledger));
  assert.throws(()=>checkDirectControl(control,ledger,{}));
  assert.throws(()=>checkDirectControl(control,{...ledger,revoked_decisions:[2,2]}));
  assert.doesNotThrow(()=>checkHistory(history,900));
  assert.throws(()=>checkHistory([...history,{control:{...control,mode:'v1'},ledger:null,envelope:null}],900));
  const revoked={control,ledger:{...ledger,revoked_decisions:[900]},envelope:null};
  assert.throws(()=>checkHistory([...history,revoked],900),/revoked/);
  assert.throws(()=>checkHistory([...history,revoked,history.at(-1)],901),/removed/);
  assert.throws(()=>checkHistory(history.slice(0,1),900));
});
test('only exact owner develop push or prepare dispatch can preserve a direct artifact',()=>{
  const env={GITHUB_REPOSITORY:repository,REF:'refs/heads/develop',OWNER:owner.login,ACTOR:owner.login,TRIGGERING_ACTOR:owner.login,EVENT:'push',GITHUB_SHA:source};
  assert.equal(directPrepareRequest(env),true);
  const retry={...env,EVENT:'workflow_dispatch',PURPOSE:'prepare',REQUESTED:source};
  assert.equal(directPrepareRequest(retry),true);assert.equal(candidateRequest(retry),false);
  for(const x of [{EVENT:'pull_request'},{EVENT:'schedule'},{REF:'refs/heads/main'},{ACTOR:'other'},{TRIGGERING_ACTOR:'other'}])assert.equal(directPrepareRequest({...env,...x}),false);
  for(const x of [{PURPOSE:'publish'},{REQUESTED:base},{REF:'refs/heads/main'}])assert.equal(directPrepareRequest({...retry,...x}),false);
});
test('exact elevated merge needs reviewed parents/tree and completed full PR CI',()=>{
  const p={number:58,merged:true,merge_commit_sha:source,base:{ref:'develop',sha:base,repo:{full_name:repository}},head:{sha:head},merged_by:owner,merged_at:'2026-12-01T08:30:00Z'};
  const d={action:'merge-direct',pr:58,base,head,tree,evidence_run:90,evidence_attempt:1};
  const c=comment(mergeMarker,d,{id:700,created_at:'2026-12-01T08:20:00Z',updated_at:'2026-12-01T08:20:00Z'});
  const args={source,tree,parents:[base,head],pr:p,comments:[c],owner,run:run(90,ciWorkflow,'pull_request',{head_sha:head,updated_at:'2026-12-01T08:00:00Z'}),jobs:jobs(['test','container','pr-classify','pr-fast-shadow','pr-gate'])};
  assert.deepEqual(checkMerge(args),descriptor.merge);
  for(const delta of [{parents:[head,base]},{tree:base},{comments:[]},{comments:[c,c]},{comments:[{...c,updated_at:p.merged_at}]},{pr:{...p,merged_by:{id:5,login:'other'}}},{jobs:jobs(['test','pr-gate'])},{run:{...args.run,run_attempt:2}},{run:{...args.run,conclusion:'failure'}}])assert.throws(()=>checkMerge({...args,...delta}));
});

test('read-only premerge preflight generates raw JSON and reuses exact decision evidence',()=>{
  const expected={pr:58,base,head,tree,evidence_run:90,evidence_attempt:1};
  const d={action:'merge-direct',...expected};
  const p={number:58,state:'open',draft:false,merged:false,mergeable:true,merge_commit_sha:source,
    base:{ref:'develop',sha:base,repo:{full_name:repository}},head:{sha:head}};
  const c=comment(mergeMarker,d,{id:700,created_at:'2026-12-01T08:20:00Z',updated_at:'2026-12-01T08:20:00Z'});
  const api={owner:()=>owner,head:()=>base,pr:()=>p,commit:revision=>revision===head
    ?{sha:head,tree:{sha:tree}}:{sha:source,tree:{sha:tree},parents:[{sha:base},{sha:head}]},
    issueComments:()=>[c],run:()=>run(90,ciWorkflow,'pull_request',{head_sha:head,updated_at:'2026-12-01T08:00:00Z'}),
    jobs:()=>jobs(['test','container','pr-classify','pr-fast-shadow','pr-gate'])};
  const generated=preflightMerge({...api,issueComments:()=>[]},expected,{now});
  assert.equal(generated,mergeMarker+'\n'+JSON.stringify(d));
  assert.deepEqual(JSON.parse(generated.slice(mergeMarker.length)),d);
  assert.deepEqual(preflightMerge(api,expected,{decisionId:700,now}),descriptor.merge);
  // Generation is not approval; a previously recorded exact decision must be checked, not duplicated.
  assert.throws(()=>preflightMerge(api,expected,{now}));
  for(const delta of [
    {issueComments:()=>[]},
    {issueComments:()=>[{...c,body:mergeMarker+'\n\x60\x60\x60json\n'+JSON.stringify(d)+'\n\x60\x60\x60'}]},
    {issueComments:()=>[{...c,updated_at:'2026-12-01T08:21:00Z'}]},
    {issueComments:()=>[c,{...c,id:701}]},
    {issueComments:()=>[{...c,user:{...owner,id:999}}]},
    {issueComments:()=>[comment(mergeMarker,{...d,tree:base},{id:700})]},
    {issueComments:()=>[comment(mergeMarker,{...d,extra:true},{id:700})]},
    {issueComments:()=>[{...c,created_at:'2026-12-01T07:59:00Z',updated_at:'2026-12-01T07:59:00Z'}]},
    {issueComments:()=>[{...c,created_at:'2026-12-01T10:01:00Z',updated_at:'2026-12-01T10:01:00Z'}]},
    {head:()=>upstream},
    {pr:()=>({...p,head:{sha:upstream}})},
    {pr:()=>({...p,mergeable:null})},
    {pr:()=>({...p,state:'closed'})},
    {commit:revision=>({...api.commit(revision),tree:{sha:base}})},
    {commit:revision=>revision===head?api.commit(revision):{...api.commit(revision),parents:[{sha:upstream},{sha:head}]}},
    {run:()=>({...api.run(),run_attempt:2})},
    {run:()=>({...api.run(),conclusion:'failure'})},
    {jobs:()=>jobs(['test','container','pr-gate'])},
  ])assert.throws(()=>preflightMerge({...api,...delta},expected,{decisionId:700,now}));
  assert.throws(()=>preflightMerge(api,expected,{decisionId:701,now}));
  let reads=0;
  assert.throws(()=>preflightMerge({...api,head:()=>++reads===1?base:upstream},expected,{decisionId:700,now}),/changed|current/i);
  let prReads=0;
  assert.throws(()=>preflightMerge({...api,pr:()=>++prReads===1?p:{...p,head:{sha:upstream}}},expected,{decisionId:700,now}));
});

test('run evidence must bind exact source, workflow, owner, attempt and required checks',()=>{
  const args={run:run(101,ciWorkflow,'push'),jobs:jobs(['test','container','direct-prepare'],['v2-gate','publish','announce']),source,owner,runId:101,attempt:1,workflow:ciWorkflow,event:['push','workflow_dispatch'],required:['test','container','direct-prepare'],skipped:['v2-gate','publish','announce']};
  assert.doesNotThrow(()=>checkRun(args));
  for(const r of [{head_sha:head},{head_branch:'main'},{actor:{id:7,login:'other'}},{triggering_actor:{id:7,login:'other'}},{run_attempt:2},{path:promotionWorkflow},{event:'pull_request'},{status:'in_progress'},{conclusion:'failure'}])assert.throws(()=>checkRun({...args,run:{...args.run,...r}}));
  assert.throws(()=>checkRun({...args,jobs:jobs(['test','container','direct-prepare','publish'],['v2-gate','announce'])}));
  assert.throws(()=>checkRun({...args,jobs:[...args.jobs,{name:'test',conclusion:'failure'}]}));
});
test('descriptor is exact, risk-bounded, unexpired, with distinct artifact identities',()=>{
  assert.equal(checkDescriptor(descriptor,now),descriptor);
  for(const delta of [{risk_hash:h('0')},{expires_at:'2026-12-15T00:00:00Z'},{scope:'stable'},{tree:'x'},{tar_sha256:'x'},{image_id:'x'},{security:{...descriptor.security,size:smallLimit+1}},{image_archive:{...descriptor.image_archive,id:1}},{extra:true},{build_attempt:0}])assert.throws(()=>checkDescriptor({...descriptor,...delta},now));
  assert.throws(()=>checkDescriptor(descriptor,Date.parse(expiry)));
  assert.throws(()=>approvalPayload(descriptor,ref(3,'3'),101,1,ref(4,'4'),now));
  assert.throws(()=>approvalPayload(descriptor,ref(1,'3'),102,1,ref(4,'4'),now));
});
test('archive metadata binds unique nonexpired exact run/source and digest',()=>{
  const a={name:'direct-image',id:2,digest:descriptor.image_archive.digest,size_in_bytes:1024,expired:false,workflow_run:{id:101,head_sha:source}};
  const args={listing:{total_count:1,artifacts:[a]},name:a.name,run:101,source,expected:descriptor.image_archive,max:4096};
  assert.equal(selectArtifact(args),a);
  for(const changes of [{expired:true},{digest:dg('f')},{size_in_bytes:4097},{workflow_run:{id:102,head_sha:source}},{workflow_run:{id:101,head_sha:head}}])assert.throws(()=>selectArtifact({...args,listing:{total_count:1,artifacts:[{...a,...changes}]}}));
  assert.throws(()=>selectArtifact({...args,listing:{total_count:2,artifacts:[a]}}));
  assert.throws(()=>selectArtifact({...args,listing:{total_count:2,artifacts:[a,a]}}));
});
test('one-shot approval is unique, authentic, immutable, reviewed, current, and revocable',()=>{
  assert.equal(checkApproval(state).id,900);
  for(const delta of [{head:head},{now:Date.parse(expiry)},{reviewFinished:'2026-12-01T09:31:00Z'},{comments:[]},{comments:[approved,{...approved,id:901}]},{comments:[{...approved,user:{id:2,login:'other'}}]},{comments:[{...approved,updated_at:'2026-12-01T09:31:00Z'}]},{payload:{...payload,descriptor:{...descriptor,tar_sha256:h('7')}}},{comments:[approved,comment(revokeMarker,{action:'revoke-direct',decision_id:900},{id:901,updated_at:'2026-12-01T09:32:00Z'})]}])assert.throws(()=>checkApproval({...state,...delta}));
  const retired=comment(revokeMarker,{action:'revoke-direct',decision_id:901},{id:902});
  assert.equal(checkApproval({...state,comments:[approved,{...approved,id:901},retired]}).id,900);
});
test('unauthenticated or unrelated comments cannot select a privileged delivery',()=>{
  const e={event:'issue_comment',actor:owner,trigger:owner,owner,issue:{number:6},commentId:900,commentBody:approved.body,source,head:source};
  assert.doesNotThrow(()=>checkEvent(e));
  for(const d of [{issue:{number:53}},{issue:{number:6,pull_request:{}}},{commentBody:'hello'},{actor:{id:99,login:owner.login}},{trigger:{id:99,login:'other'}},{head},{event:'pull_request'}])assert.throws(()=>checkEvent({...e,...d}));
  assert.doesNotThrow(()=>checkEvent({...e,event:'workflow_dispatch'}));
});
test('a later package in the repository cannot replace reviewed bytes; fresh relevant finding blocks',()=>{
  const inspect={Id:descriptor.image_id,Os:'linux',Architecture:'amd64',Config:{Labels:labels}};
  assert.doesNotThrow(()=>checkLoadedImage(inspect,descriptor));
  assert.throws(()=>checkLoadedImage({...inspect,Id:dg('7')},descriptor));
  assert.throws(()=>checkLoadedImage({...inspect,Architecture:'arm64'},descriptor));
  assert.doesNotThrow(()=>checkFreshScan(structuredClone(scan),descriptor,scan));
  const newer=structuredClone(scan);newer.Results[0].Packages[0].Version='1.37.0-r33';
  assert.throws(()=>checkFreshScan(newer,descriptor,scan),/inventory differs/);
  const vulnerable=structuredClone(scan);vulnerable.Results[1].Vulnerabilities=[{VulnerabilityID:'SYNTHETIC'}];
  assert.throws(()=>checkFreshScan(vulnerable,descriptor,scan),/failed fresh scan/);
  assert.throws(()=>checkFreshScan({...scan,Results:[scan.Results[0]]},descriptor,scan));
});
test('elevated source can produce v3 promotion manifest without a later ordinary integration',()=>{
  const m=makeManifest({payload,decisionId:900,registryDigest:dg('5'),publicationRun:103,publicationAttempt:1,freshScan:ref(5,'5')},now);
  assert.equal(m.schema_version,3);assert.equal(m.image,image);assert.equal(m.source_sha,source);assert.equal(m.approval.descriptor.merge.pr,58);
  const bytes=Buffer.from(JSON.stringify(m)),tag='candidate-'+source;
  const release={draft:false,prerelease:true,tag_name:tag,target_commitish:source,assets:[{id:100,name:'candidate.json',state:'uploaded',size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex'),browser_download_url:'https://github.com/'+repository+'/releases/download/'+tag+'/candidate.json'}]};
  const args={release,tagRef:{ref:'refs/tags/'+tag,object:{type:'commit',sha:source}},assetBytes:bytes,manifest:m};
  assert.doesNotThrow(()=>checkPublicDirect(args));
  assert.throws(()=>checkPublicDirect({...args,manifest:{...m,schema_version:2}}));
  assert.throws(()=>checkPublicDirect({...args,assetBytes:Buffer.from('{}')}));
  assert.throws(()=>checkPublicDirect({...args,release:{...release,draft:true}}));
  assert.throws(()=>checkPublicDirect({...args,tagRef:{...args.tagRef,object:{type:'commit',sha:head}}}));
});
test('archive helper permits one bounded member and rejects paths, links, duplicate and foreign image tar',()=>{
  const dir=mkdtempSync(join(tmpdir(),'direct-archive-test-'));
  const helper=fileURLToPath(new URL('./direct-archive.py',import.meta.url));
  const python=(...args)=>execFileSync('python3',args,{stdio:'pipe'});
  try{
    const zip=join(dir,'a.zip'),target=join(dir,'out');
    python('-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr(sys.argv[2],"{}"); z.close()',zip,'direct-descriptor.json');
    python(helper,'zip',zip,target,'direct-descriptor.json','1000');
    assert.equal(readFileSync(target,'utf8'),'{}');
    python('-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("../direct-descriptor.json","{}"); z.close()',zip);
    assert.throws(()=>python(helper,'zip',zip,join(dir,'bad'),'direct-descriptor.json','1000'));
    const tar=join(dir,'image.tar');
    const code='import tarfile,io,json,sys; t=tarfile.open(sys.argv[1],"w"); files={"config.json":b"{}","layer.tar":b"data","manifest.json":json.dumps([{"RepoTags":[sys.argv[2]],"Config":"config.json","Layers":["layer.tar"]}]).encode()}; files.update({"../bad":b"x"} if sys.argv[3]=="bad" else {}); [(lambda i,b:(setattr(i,"size",len(b)),t.addfile(i,io.BytesIO(b))))(tarfile.TarInfo(n),b) for n,b in files.items()]; t.close()';
    python('-c',code,tar,'nootion-candidate:tested','ok');
    python(helper,'tar',tar,'100000');
    python('-c',code,tar,'other:tag','ok');assert.throws(()=>python(helper,'tar',tar,'100000'));
    python('-c',code,tar,'nootion-candidate:tested','bad');assert.throws(()=>python(helper,'tar',tar,'100000'));
    assert.throws(()=>python(helper,'tar',tar,'1'));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('workflow boundary: direct preparation cannot publish, promotion does not build or run image',()=>{
  const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
  const ci=read(ciWorkflow),review=read(reviewWorkflow),promote=read(promotionWorkflow);
  const job=(s,n)=>s.match(new RegExp('^  '+n+':\\n([\\s\\S]*?)(?=^  [a-z][a-z-]*:\\n|$(?![\\s\\S]))','m'))?.[1]??'';
  assert.match(job(ci,'direct-prepare'),/needs\.test\.outputs\.candidate == 'false'/);
  assert.doesNotMatch(job(ci,'direct-prepare'),/packages: write|contents: write|docker push|push-to-registry: true/);
  assert.doesNotMatch(review,/packages: write|contents: write|id-token: write|docker push/);
  assert.match(review,/path: trusted/);assert.match(review,/path: candidate/);
  assert.doesNotMatch(promote,/docker build|docker run|pull_request_target/);
  assert.match(job(promote,'validate'),/github\.event\.issue\.number == 6/);
  assert.match(job(promote,'validate'),/pnpm audit --prod --audit-level high/);
  assert.match(job(promote,'validate'),/severity: HIGH,CRITICAL[\s\S]*exit-code: '1'[\s\S]*ignore-unfixed: 'false'/);
  assert.doesNotMatch(job(promote,'validate'),/packages: write|contents: write|id-token: write/);
  assert.match(job(promote,'publish'),/needs\.validate\.result == 'success'/);
  assert.match(job(promote,'publish'),/direct-cli\.mjs load/);
  assert.match(job(promote,'publish'),/direct-cli\.mjs guard[\s\S]*docker push/);
  assert.doesNotMatch(job(promote,'publish'),/contents: write/);
  assert.match(job(promote,'announce'),/needs\.publish\.result == 'success'/);
  assert.doesNotMatch(job(promote,'announce'),/packages: write|id-token: write/);
});

test('only installed Alpine origins bind the vendor security snapshot; new relevant advisory changes it',()=>{
  const db=(repo,packages)=>({distroversion:'v3.24',reponame:repo,packages});
  const pkg=(name,secfixes)=>({pkg:{name,secfixes}});
  const main=db('main',[pkg('busybox',{'1.37.0-r32':['CVE-SYNTHETIC-1']}),pkg('unrelated',{'2-r0':['CVE-SYNTHETIC-2']})]);
  const community=db('community',[]);
  const first=alpineSecuritySnapshot(scan,[main,community]);
  const different=structuredClone(main);different.packages[1].pkg.secfixes['3-r0']=['CVE-SYNTHETIC-3'];
  assert.deepEqual(alpineSecuritySnapshot(scan,[different,community]),first);
  different.packages[0].pkg.secfixes['1.37.0-r33']=['CVE-SYNTHETIC-4'];
  assert.notDeepEqual(alpineSecuritySnapshot(scan,[different,community]),first);
  assert.throws(()=>alpineSecuritySnapshot(scan,[main]));
  assert.throws(()=>alpineSecuritySnapshot(scan,[{...main,distroversion:'v3.23'},community]));
});

test('provenance must bind the exact build attempt and approved promotion predicate',()=>{
  const statement={predicateType:'https://slsa.dev/provenance/v1',predicate:{runDetails:{metadata:{invocationId:'https://github.com/'+repository+'/actions/runs/101/attempts/1'}}}};
  assert.doesNotThrow(()=>checkBuildStatements([statement],descriptor));
  assert.throws(()=>checkBuildStatements([],descriptor));
  assert.throws(()=>checkBuildStatements([statement],{...descriptor,build_attempt:2}));
  const manifest=makeManifest({payload,decisionId:900,registryDigest:dg('5'),publicationRun:103,publicationAttempt:1,freshScan:ref(5,'5')},now);
  assert.doesNotThrow(()=>checkPromotionStatements([{predicateType,predicate:manifest}],manifest));
  assert.throws(()=>checkPromotionStatements([{predicateType,predicate:{...manifest,digest:dg('8')}}],manifest));
  assert.throws(()=>checkPromotionStatements([{predicateType:'https://slsa.dev/provenance/v1',predicate:manifest}],manifest));
});
test('only independent read-only workflow_run may use authenticated GitHub Actions bot identity',()=>{
  const bot={id:12345,login:'github-actions[bot]',type:'Bot'};
  const args={run:run(102,reviewWorkflow,'workflow_run',{actor:bot,triggering_actor:bot}),jobs:jobs(['review'],['consumer']),source,owner,runId:102,attempt:1,workflow:reviewWorkflow,event:['workflow_run'],required:['review'],skipped:['consumer']};
  assert.doesNotThrow(()=>checkRun(args));
  assert.throws(()=>checkRun({...args,run:{...args.run,actor:{...bot,type:'User'}}}));
  assert.throws(()=>checkRun({...args,workflow:promotionWorkflow,run:{...args.run,path:promotionWorkflow}}));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ownerIntegration,planDelivery,invocationId,verifyBuildJobs,acceptanceStatus,channelAcceptance,historicalMetadata,requireChannelIdentity,requirePreviousChannel,verifyCopyPreview} from './native-delivery.mjs';
const source='a'.repeat(40), base={source,current:source,actor:'owner',trigger:'owner',owner:'owner',protectedRef:true,event:'push',transition:false,channel:{},exact:null};
test('bootstrap, retry and ordinary delivery distinguish absent and incomplete channels',()=>{
  const exact={source,digest:'sha256:'+'1'.repeat(64),platform_digest:'sha256:'+'2'.repeat(64),config:'sha256:'+'3'.repeat(64)};
  const prior={...exact,source:'b'.repeat(40)};
  assert.equal(planDelivery({...base,channel:prior,acceptance:'unavailable'}),'build');
  assert.equal(planDelivery({...base,channel:prior,exact,acceptance:'accepted'}),'reuse');
  assert.equal(planDelivery({...base,transition:true,channel:null}),'validate');
  const bootstrap={...base,event:'workflow_dispatch',purpose:'bootstrap',transition:true,channel:null};
  assert.equal(planDelivery(bootstrap),'build');
  assert.equal(planDelivery({...bootstrap,exact,acceptance:'incomplete'}),'reuse');
  assert.equal(planDelivery({...bootstrap,purpose:'retry',exact,acceptance:'incomplete'}),'reuse');
  assert.equal(planDelivery({...bootstrap,channel:exact,exact,acceptance:'incomplete'}),'reuse');
  assert.equal(planDelivery({...base,event:'workflow_dispatch',purpose:'retry',channel:exact,exact,acceptance:'incomplete'}),'reuse');
  assert.throws(()=>planDelivery({...bootstrap,exact,acceptance:'accepted'}));
  assert.throws(()=>planDelivery({...bootstrap,exact,acceptance:'unavailable'}));
  assert.throws(()=>planDelivery({...bootstrap,channel:exact,exact,acceptance:'accepted'}));
  assert.throws(()=>planDelivery({...base,channel:null}));
  assert.throws(()=>planDelivery({...base,event:'workflow_dispatch',purpose:'retry',channel:null,exact}));
  assert.throws(()=>planDelivery({...base,channel:prior,acceptance:'incomplete'}));
  assert.throws(()=>planDelivery({...base,channel:exact,exact:{...exact,digest:'wrong'},acceptance:'accepted'}));
  assert.throws(()=>planDelivery({...base,attempt:'2'}));
});
test('stale, unprotected, untrusted, or unsupported events cannot publish',()=>{
  for(const change of [{current:'b'.repeat(40)},{protectedRef:false},{actor:'bot'},{trigger:'other'},{event:'pull_request'},{event:'schedule'},{event:'workflow_dispatch',purpose:'validate'}])
    assert.throws(()=>planDelivery({...base,...change}));
});
test('native provenance binds exact subject and single invocation',()=>{
  const digest='sha256:'+'b'.repeat(64);
  const statement={predicateType:'https://slsa.dev/provenance/v1',subject:[{name:'ghcr.io/borotj/nootion',digest:{sha256:digest.slice(7)}}],
    predicate:{runDetails:{metadata:{invocationId:'https://github.com/borotj/Nootion/actions/runs/10/attempts/1'}}}};
  assert.deepEqual(invocationId([{verificationResult:{statement}}],digest),{run:'10',attempt:'1'});
  assert.throws(()=>invocationId([{verificationResult:{statement}}],'sha256:'+'c'.repeat(64)));
  assert.throws(()=>invocationId([],digest));
});
test('native reuse requires original successful jobs, not historical artifact retention',()=>{
  const r={run:{id:10,run_attempt:1,head_sha:source,head_branch:'develop',path:'.github/workflows/ci.yml',
    repository:{full_name:'borotj/Nootion'},event:'push'},source,runId:'10',attempt:'1',
    jobs:[{name:'test',conclusion:'success'},{name:'delivery',conclusion:'success'}],
    artifacts:['audit-1','image-security-1'].map(name=>({name,expired:false,size_in_bytes:1,workflow_run:{id:10,head_sha:source}}))};
  verifyBuildJobs(r);
  assert.throws(()=>verifyBuildJobs({...r,jobs:r.jobs.slice(0,1)}));
  verifyBuildJobs({...r,artifacts:[]});
  verifyBuildJobs({...r,artifacts:r.artifacts.map(a=>({...a,expired:true}))});
  assert.throws(()=>verifyBuildJobs({...r,run:{...r.run,head_sha:'b'.repeat(40)}}));
});

test('concurrent channel changes and nonidentical root copies stop',()=>{
  const identity={digest:'sha256:'+'b'.repeat(64),platform_digest:'sha256:'+'c'.repeat(64),config:'sha256:'+'d'.repeat(64),source};
  requirePreviousChannel(null,'');
  requirePreviousChannel(identity,identity.digest);
  assert.throws(()=>requirePreviousChannel(identity,''));
  assert.throws(()=>requirePreviousChannel(null,identity.digest));
  requireChannelIdentity({...identity},identity);
  for(const key of Object.keys(identity))assert.throws(()=>requireChannelIdentity({...identity,[key]:'wrong'},identity));
  const raw=Buffer.from('{"schemaVersion":2}');
  const digest='sha256:'+createHash('sha256').update(raw).digest('hex');
  verifyCopyPreview(raw,digest);
  verifyCopyPreview(Buffer.concat([raw,Buffer.from('\n')]),digest);
  assert.throws(()=>verifyCopyPreview(Buffer.from('{"schemaVersion":2,"manifests":[]}'),digest));
});

test('historical acceptance is never invented from absent or failed runs',()=>{
  const jobs=['test','delivery','verify','channel'].map(name=>({name,conclusion:'success'}));
  assert.equal(acceptanceStatus([]),'unavailable');
  assert.equal(acceptanceStatus([{run:{conclusion:'failure'},jobs}]),'incomplete');
  assert.equal(acceptanceStatus([{run:{conclusion:'success'},jobs}]),'accepted');
  assert.equal(acceptanceStatus([{run:{conclusion:'success'},jobs:jobs.slice(2)}]),'incomplete');
  assert.equal(acceptanceStatus([{run:{conclusion:'success'},jobs:[{name:'delivery',conclusion:'skipped'}]}]),'unavailable');
});

test('historical attempt or job absence is unavailable, not acceptance or an outage waiver',()=>{
  const prior='b'.repeat(40);
  const channel={source:prior};
  const run={id:10,run_attempt:1,head_sha:prior,head_branch:'develop',path:'.github/workflows/ci.yml',
    repository:{full_name:'borotj/Nootion'},event:'push',status:'completed',conclusion:'success'};
  const absent=endpoint=>Object.assign(Error('gh failed'),{status:1,stderr:'gh: Not Found (HTTP 404)\n',
    stdout:JSON.stringify({message:'Not Found',status:'404',documentation_url:'https://docs.github.com/rest/actions/'+endpoint})});
  const list=records=>path=>[{workflow_runs:path.endsWith('event=push')?records:[]}];
  const missingJobs=()=>{throw absent('workflow-jobs#list-jobs-for-a-workflow-run-attempt');};
  const missingAttempt=()=>{throw absent('workflow-runs#get-a-workflow-run-attempt');};
  for(const [record,read] of [[run,missingJobs],[{...run,run_attempt:2},missingAttempt]]){
    const acceptance=channelAcceptance(prior,read,list([record]));
    assert.equal(acceptance,'unavailable');
    assert.equal(planDelivery({...base,channel,acceptance}),'build');
  }
  const jobs=['test','delivery','verify','channel'].map(name=>({name,conclusion:'success'}));
  assert.equal(channelAcceptance(prior,()=>({total_count:4,jobs}),list([run])),'accepted');
  assert.equal(channelAcceptance(prior,()=>({total_count:4,jobs}),list([{...run,conclusion:'failure'}])),'incomplete');
  assert.throws(()=>channelAcceptance(prior,()=>({total_count:5,jobs}),list([run])));
  assert.throws(()=>channelAcceptance(prior,()=>({total_count:4,jobs}),list([{...run,head_sha:source}])));
  for(const error of [
    Object.assign(absent('workflow-runs'),{stderr:'gh: Forbidden (HTTP 403)'}),
    Object.assign(absent('workflow-runs'),{stderr:'gh: Server Error (HTTP 500)'}),
    Object.assign(absent('workflow-runs'),{stdout:'not JSON'}),
    Object.assign(absent('workflow-runs'),{stdout:'{"message":"Not Found","status":"404"}'}),
    Object.assign(absent('workflow-runs'),{code:'ETIMEDOUT',status:null})
  ])assert.throws(()=>channelAcceptance(prior,()=>{throw error;},list([run])));
  for(const invalid of [null,[],false,'not an object'])
    assert.throws(()=>channelAcceptance(prior,()=>invalid,list([run])));
  assert.throws(()=>channelAcceptance(prior,missingJobs,()=>{throw absent('workflow-runs');}));
  assert.equal(historicalMetadata('historical',missingJobs),null);
  // A missing original build is never accepted by the exact-current reuse path.
  assert.throws(()=>verifyBuildJobs({run:null,jobs:[],source,runId:'10',attempt:'1'}));
});

const integrationRepo='borotj/Nootion', integrationPath='repos/'+integrationRepo;
const mergedAt='2026-01-01T12:00:00Z';
const pr=(number=7,changes={})=>({number,state:'closed',base:{ref:'develop',repo:{full_name:integrationRepo}},
  merge_commit_sha:source,merged_at:mergedAt,...changes});
const detail=(p=pr(),changes={})=>({...p,merged:true,merged_by:{login:'owner'},...changes});
const associated=integrationPath+'/commits/'+source+'/pulls?per_page=100';
const closed=integrationPath+'/pulls?state=closed&base=develop&sort=created&direction=desc&per_page=100';
function integrationFixture({association=[[]],fallback=[[pr()]],individual=detail(),error}={}){
  const calls=[];
  const list=path=>{
    calls.push(path);
    if(path===associated){if(error)throw error;return association;}
    if(path===closed)return fallback;
    throw Error('Unexpected list '+path);
  };
  const read=path=>{
    calls.push(path);
    if(path===integrationPath+'/pulls/7')return individual;
    throw Error('Unexpected read '+path);
  };
  return {calls,run:()=>ownerIntegration(source,'owner',read,list)};
}
test('missing commit association recovers only from unique complete native closed PR evidence',()=>{
  const f=integrationFixture();
  f.run();
  assert.deepEqual(f.calls,[associated,closed,integrationPath+'/pulls/7']);
});
test('existing native association remains the primary path',()=>{
  const f=integrationFixture({association:[[pr()]]});
  f.run();
  assert.deepEqual(f.calls,[associated,integrationPath+'/pulls/7']);
});
test('checks every page before accepting an exact merged PR',()=>{
  const other=number=>pr(number,{merge_commit_sha:'b'.repeat(40)});
  const full=Array.from({length:100},(_,i)=>other(100+i));
  for(const pages of [[full,[pr()]],[ [pr(),...full.slice(1)],[other(300)] ]]){
    integrationFixture({fallback:pages}).run();
    integrationFixture({association:pages}).run();
  }
  for(const pages of [[[pr(),...full.slice(1)],[pr(8)]],[full,[pr(),pr()]],[[pr()],[]],[full,null]]){
    assert.throws(()=>integrationFixture({fallback:pages}).run());
  }
});
test('absence, malformed lists, conflicts and API errors cannot authorize fallback',()=>{
  for(const response of [null,{},[],[null],[{}],[[null]],[[{number:7}]],[[pr(7,{merged_at:null})]],[[pr(7,{state:'open'})]],[[pr(7,{base:{ref:'main',repo:{full_name:integrationRepo}}})]]]){
    assert.throws(()=>integrationFixture({fallback:response}).run());
  }
  for(const response of [null,{},[],[null],[{}],[[null]],[[{number:7}]],[[pr(7,{merge_commit_sha:'b'.repeat(40)})]],[[pr(),pr(8)]],[[pr(7,{merged_at:null})]]]){
    const f=integrationFixture({association:response});
    assert.throws(()=>f.run());
    assert(!f.calls.includes(closed));
  }
  for(const error of [Error('HTTP 403'),Error('HTTP 404'),Error('HTTP 500'),Error('timeout'),SyntaxError('invalid JSON')]){
    const f=integrationFixture({error});
    assert.throws(()=>f.run(),e=>e===error);
    assert.deepEqual(f.calls,[associated]);
  }
});
test('the individual PR must independently confirm owner and exact list identity',()=>{
  for(const changes of [{number:8},{state:'open'},{merged:false},{merged:undefined},{merged_by:{login:'other'}},{merged_by:null},
    {merge_commit_sha:'b'.repeat(40)},{merged_at:null},{merged_at:'2026-01-02T12:00:00Z'},
    {base:{ref:'main',repo:{full_name:integrationRepo}}},{base:{ref:'develop',repo:{full_name:'other/repo'}}}]){
    for(const association of [[[]],[[pr()]]])
      assert.throws(()=>integrationFixture({association,individual:detail(pr(),changes)}).run());
  }
});

test('closed-list failures and conflicting exact candidates stop without individual lookup',()=>{
  const failure=Error('closed PR listing unavailable');
  const calls=[];
  assert.throws(()=>ownerIntegration(source,'owner',()=>{throw Error('unexpected individual read');},path=>{
    calls.push(path);
    if(path===associated)return [[]];
    throw failure;
  }),e=>e===failure);
  assert.deepEqual(calls,[associated,closed]);
  for(const bad of [
    pr(8,{base:{ref:'main',repo:{full_name:integrationRepo}}}),
    pr(8,{merged_at:null}),
    pr(8,{merged:false}),
    pr(8,{merge_commit_sha:undefined}),
    pr(8,{base:{ref:'develop',repo:{full_name:'other/repo'}}}),
  ]){
    const f=integrationFixture({association:[[pr(),bad]]});
    assert.throws(()=>f.run());
    assert.deepEqual(f.calls,[associated]);
  }
  assert.throws(()=>integrationFixture({fallback:[[pr(7,{merged_by:{login:'other'}})]]}).run());
  assert.throws(()=>ownerIntegration(source,'owner',()=>{throw failure;},()=>[[pr()]]),e=>e===failure);
});

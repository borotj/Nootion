import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {planDelivery,invocationId,verifyBuildJobs,acceptanceStatus,requireChannelIdentity,requirePreviousChannel,verifyCopyPreview} from './native-delivery.mjs';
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

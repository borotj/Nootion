import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {planDelivery,invocationId,verifyBuildJobs,requireChannelIdentity,requirePreviousChannel,verifyCopyPreview} from './native-delivery.mjs';
const source='a'.repeat(40), base={source,current:source,actor:'owner',trigger:'owner',owner:'owner',protectedRef:true,event:'push',transition:false,channel:{},exact:null};
test('first native publication is explicitly dispatched, normal push is automatic',()=>{
  assert.equal(planDelivery(base),'build');
  assert.equal(planDelivery({...base,exact:{}}),'reuse');
  assert.equal(planDelivery({...base,transition:true,channel:null}),'validate');
  assert.equal(planDelivery({...base,event:'workflow_dispatch',purpose:'bootstrap',transition:true,channel:null}),'build');
  assert.throws(()=>planDelivery({...base,channel:null}));
  assert.throws(()=>planDelivery({...base,event:'workflow_dispatch',purpose:'bootstrap',transition:true,channel:null,exact:{}}));
  assert.throws(()=>planDelivery({...base,event:'workflow_dispatch',purpose:'retry',channel:null}));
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
test('native proof requires exact successful jobs and live evidence',()=>{
  const r={run:{id:10,run_attempt:1,head_sha:source,head_branch:'develop',path:'.github/workflows/ci.yml',
    repository:{full_name:'borotj/Nootion'},event:'push'},source,runId:'10',attempt:'1',
    jobs:[{name:'test',conclusion:'success'},{name:'delivery',conclusion:'success'}],
    artifacts:['audit-1','image-security-1'].map(name=>({name,expired:false,size_in_bytes:1,workflow_run:{id:10,head_sha:source}}))};
  verifyBuildJobs(r);
  assert.throws(()=>verifyBuildJobs({...r,jobs:r.jobs.slice(0,1)}));
  assert.throws(()=>verifyBuildJobs({...r,artifacts:r.artifacts.slice(0,1)}));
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

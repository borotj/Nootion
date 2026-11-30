import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { selectSecurityArtifact,checkArchiveBytes,checkArchiveNames,checkAnchorReference } from './candidate-artifact-evidence.mjs';
const sha=n=>n.repeat(40),hash=n=>n.repeat(64),bytes=Buffer.from('fixture');
const digest='sha256:'+createHash('sha256').update(bytes).digest('hex'),source=sha('a'),upstream=sha('b');
const artifact={id:7,name:'security-evidence',expired:false,digest,size_in_bytes:bytes.length,workflow_run:{id:5,head_sha:source}};
const response={total_count:1,artifacts:[artifact]};
test('exact artifact ID/run/source and archive digest required',()=>{
  assert.equal(selectSecurityArtifact({response,runId:5,source,artifactId:7,archiveDigest:digest}),artifact);
  assert.doesNotThrow(()=>checkArchiveBytes(bytes,artifact));
  assert.throws(()=>checkArchiveBytes(Buffer.from('another'),artifact));
  for(const a of [{...artifact,expired:true},{...artifact,workflow_run:{id:6,head_sha:source}},{...artifact,digest:null}])
    assert.throws(()=>selectSecurityArtifact({response:{total_count:1,artifacts:[a]},runId:5,source}));
  assert.throws(()=>selectSecurityArtifact({response:{total_count:2,artifacts:[artifact]},runId:5,source}));
  assert.throws(()=>selectSecurityArtifact({response:{total_count:2,artifacts:[artifact,artifact]},runId:5,source}));
});
test('archive member contract refuses unexpected paths and duplicates',()=>{
  const names=['image.txt','normalized.json','runtime.txt','trivy.json','v2-reference.json'];
  assert.doesNotThrow(()=>checkArchiveNames(names));
  assert.throws(()=>checkArchiveNames([...names,'../evil']));
  assert.throws(()=>checkArchiveNames([...names.slice(0,4),'image.txt']));
});
test('anchor CI and reference bind real fingerprints',()=>{
  const owner={id:42,login:'owner'};
  const envelope={anchor:source,upstream,evidence_run:5,anchor_artifact_id:7,anchor_archive_digest:digest,
    protected_hash:hash('c'),policy_hash:hash('d'),risk_hash:hash('e'),runtime_hash:hash('f')};
  const reference={status:'reference-only-not-approved-envelope',source,upstream,image_id:'sha256:'+hash('1'),
    protected_hash:envelope.protected_hash,policy_hash:envelope.policy_hash,risk_hash:envelope.risk_hash,runtime_hash:envelope.runtime_hash};
  const normalized={source_sha:source,upstream_sha:upstream,image_id:reference.image_id,runtime_sha256:reference.runtime_hash,runtime:{fixture:true}};
  const run={id:5,head_sha:source,head_branch:'develop',event:'push',path:'.github/workflows/ci.yml',repository:{full_name:'borotj/Nootion'},
    status:'completed',conclusion:'success',actor:owner,triggering_actor:owner,run_attempt:1};
  const input={envelope,reference,normalized,run,jobs:['test','container'].map(name=>({name,conclusion:'success'})),artifact,owner};
  assert.doesNotThrow(()=>checkAnchorReference(input));
  assert.throws(()=>checkAnchorReference({...input,reference:{...reference,policy_hash:hash('0')}}));
  assert.throws(()=>checkAnchorReference({...input,run:{...run,head_sha:sha('0')}}));
  assert.throws(()=>checkAnchorReference({...input,jobs:input.jobs.slice(0,1)}));
});

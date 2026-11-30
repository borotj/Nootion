import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256, verifyIndependentCandidate } from './candidate-v2-consumer.mjs';
const sha=n=>n.repeat(40),digest=n=>'sha256:'+n.repeat(64);
const source=sha('a'),upstream=sha('b'),tag='candidate-'+source;
const manifest={schema_version:2,channel:'candidate',source_sha:source,upstream_sha:upstream,image:'ghcr.io/borotj/nootion',
  platform:'linux/amd64',digest:digest('c'),workflow_run:12,evidence:{runtime_sha256:'d'.repeat(64),tested_image_id:digest('e'),artifact_id:8,archive_digest:digest('f')}};
function fixture(){
  const bytes=Buffer.from(JSON.stringify(manifest));
  const release={tag_name:tag,target_commitish:source,draft:false,prerelease:true,assets:[{id:7,name:'candidate.json',state:'uploaded',size:bytes.length,digest:sha256(bytes)}]};
  const normalized={source_sha:source,upstream_sha:upstream,runtime_sha256:manifest.evidence.runtime_sha256,image_id:digest('e')};
  const inspect={Os:'linux',Architecture:'amd64',Id:normalized.image_id,RepoDigests:[manifest.image+'@'+manifest.digest],
    Config:{Labels:{'org.opencontainers.image.source':'https://github.com/borotj/Nootion','org.opencontainers.image.revision':source,'io.nootion.upstream.revision':upstream}}};
  const calls=[];
  const adapter={publicRelease:async()=>release,publicAsset:async()=>bytes,tagRef:async()=>({ref:'refs/tags/'+tag,object:{type:'commit',sha:source}}),
    exactRunEvidence:async()=>({normalized,artifact:{id:8,digest:digest('f'),workflow_run:{id:12,head_sha:source}}}),verifyProvenance:async()=>true,pullInspect:async()=>{calls.push('pull');return inspect;},
    verifyLivePolicy:async()=>({eligible:true,manifest}),currentHead:async()=>source};
  return {adapter,release,normalized,inspect,calls};
}
test('consumer checks public bytes, exact image, provenance and current live decision without deployment',async()=>{
  const f=fixture();assert.deepEqual(await verifyIndependentCandidate({adapter:f.adapter,tag}),manifest);
  assert.deepEqual(f.calls,['pull']);
});
test('partial publication, wrong tag, unknown manifest, invalid digest or provenance and revocation block',async()=>{
  for(const change of [
    f=>f.release.draft=true,f=>f.release.assets.pop(),f=>f.release.assets[0].digest=digest('0'),
    f=>f.adapter.tagRef=async()=>({ref:'refs/tags/'+tag,object:{type:'commit',sha:sha('0')}}),
    f=>f.adapter.publicAsset=async()=>Buffer.from(JSON.stringify({...manifest,schema_version:3})),
    f=>f.adapter.verifyProvenance=async()=>false,f=>f.inspect.RepoDigests=[],
    f=>f.normalized.image_id=digest('0'),f=>f.inspect.Config.Labels['org.opencontainers.image.revision']=sha('0'),
    f=>f.adapter.verifyLivePolicy=async()=>({eligible:false}),f=>f.adapter.currentHead=async()=>sha('0')
  ]){const f=fixture();change(f);await assert.rejects(verifyIndependentCandidate({adapter:f.adapter,tag}));}
});

test('consumer rejects durable retirement, unavailable or ambiguous live policy after immutable image verification',async()=>{
  for (const verifyLivePolicy of [
    async()=>({eligible:false,reason:'v2 is not active'}),
    async()=>({eligible:false,reason:'Envelope durably revoked'}),
    async()=>null,
    async()=>{throw Error('Live history unavailable');},
    async()=>{throw Error('Missing or ambiguous activation approval');},
    async()=>({eligible:true,manifest:{...manifest,workflow_run:999}}),
  ]) {
    const f=fixture();
    f.adapter.verifyLivePolicy=verifyLivePolicy;
    await assert.rejects(verifyIndependentCandidate({adapter:f.adapter,tag}));
    assert.deepEqual(f.calls,['pull']);
  }
});

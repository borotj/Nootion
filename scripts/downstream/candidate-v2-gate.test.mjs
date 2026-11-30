import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalHash, envelopePayloadHash, checkControl, checkDeliveryEvidence, checkVendorEvidence, checkActivationTransition, checkRevocationHistory, checkActivationCi, checkEnvelopeRecord, evaluatePreparedGate } from './candidate-v2-gate.mjs';
const sha = n => n.repeat(40), hash = n => n.repeat(64);
const expiry = '2026-12-14T00:00:00Z';
const owner = {id: 42, login: 'owner'};
const revision = sha('a'), anchor = sha('b'), activation = sha('c');
const now = Date.parse('2026-11-30T12:00:00Z');
const envelope = {schema_version:2,id:'fixture',status:'approved',scope:'restricted-test-candidate-only',
  expires_at:expiry,anchor,evidence_run:12,owner_id:42,decision_id:99,upstream:sha('d'),
  protected_hash:hash('e'),runtime_hash:hash('f'),policy_hash:hash('1'),risk_hash:hash('2')};
const policy = {schema_version:2,mode:'v2',envelope:envelope.id,revoked_envelopes:[]};
test('v1 remains inactive; malformed or unexpected control fails closed', () => {
  assert.equal(checkControl({schema_version:2,mode:'v1',envelope:null},null),'v1');
  assert.equal(checkControl(policy,envelope),'v2');
  for(const p of [{...policy,mode:'unknown'},{...policy,envelope:null},{...policy,revoked_envelopes:['fixture']},
    {...policy,extra:true},{...policy,revoked_envelopes:['x','x']},{...policy,revoked_envelopes:null}])
    assert.throws(()=>checkControl(p,envelope));
  assert.throws(()=>checkControl({schema_version:2,mode:'v1',envelope:null},envelope));
});
test('canonical hashing is deterministic and activation comment ID is not self-referential',()=>{
  assert.equal(canonicalHash({b:1,a:2}),canonicalHash({a:2,b:1}));
  assert.notEqual(canonicalHash({a:[1,2]}),canonicalHash({a:[2,1]}));
  assert.equal(envelopePayloadHash(envelope),envelopePayloadHash({...envelope,decision_id:100}));
  assert.notEqual(envelopePayloadHash(envelope),envelopePayloadHash({...envelope,expires_at:'2026-12-15T00:00:00Z'}));
});
const change={sha:activation,parents:[anchor,sha('3')],tree:sha('4'),headTree:sha('4'),
  paths:['docs/downstream/candidate-delivery.json','docs/downstream/restricted-envelope.json'],protectedHash:envelope.protected_hash};
const pr={number:7,merged:true,base:{ref:'develop',sha:anchor,repo:{full_name:'borotj/Nootion'}},
  head:{sha:change.parents[1]},merge_commit_sha:activation,merged_by:owner,merged_at:'2026-11-30T11:59:00Z'};
const approval={id:99,user:owner,immutable:true,action:'activate',envelope_id:envelope.id,envelope_hash:envelopePayloadHash(envelope),
  pr:7,base:anchor,head:change.parents[1],tree:change.tree,created_at:'2026-11-30T11:58:00Z'};
test('activation is a uniquely reviewed control-only integration, not an ordinary PR',()=>{
  const input={change,pr,approval,envelope,owner};
  assert.doesNotThrow(()=>checkActivationTransition(input));
  for(const c of [{change:{...change,paths:[...change.paths,'apps/web/src/A.tsx']}},{change:{...change,headTree:sha('0')}},
    {approval:{...approval,head:sha('0')}},{pr:{...pr,merged_by:{id:99,login:'other'}}},
    {approval:{...approval,immutable:false}}]) assert.throws(()=>checkActivationTransition({...input,...c}));
});
test('durable protected revocation is sticky through subsequent history',()=>{
  const initial={...policy,revoked_envelopes:[]};
  const revoked={...policy,revoked_envelopes:['fixture']};
  assert.doesNotThrow(()=>checkRevocationHistory([initial,initial],envelope.id));
  assert.throws(()=>checkRevocationHistory([initial,revoked,initial],envelope.id));
  assert.throws(()=>checkRevocationHistory([initial,{...policy,revoked_envelopes:['old']},initial],envelope.id));
  assert.throws(()=>checkRevocationHistory([],envelope.id));
});
const run={id:55,head_sha:revision,head_branch:'develop',event:'push',path:'.github/workflows/ci.yml',repository:{full_name:'borotj/Nootion'},
  actor:owner,triggering_actor:owner,status:'completed',conclusion:'success',run_attempt:1};
const jobs=['test','container','v2-gate','publish','announce'].map(name=>({name,conclusion:'success'}));
test('exact integrated delivery evidence rejects stale source, failed checks and unauthorized actors',()=>{
  const input={run,jobs,revision,owner,runId:55,phase:'consumer'};
  assert.doesNotThrow(()=>checkDeliveryEvidence(input));
  for(const c of [{run:{...run,head_sha:anchor}},{run:{...run,actor:{id:99,login:'other'}}},
    {run:{...run,conclusion:'failure'}},{run:{...run,event:'pull_request'}},{jobs:jobs.slice(0,3)},
    {jobs:jobs.map(j=>j.name==='container'?{...j,conclusion:'skipped'}:j)},
    {jobs:[...jobs,jobs[0]]}]) assert.throws(()=>checkDeliveryEvidence({...input,...c}));
  assert.doesNotThrow(()=>checkDeliveryEvidence({...input,phase:'publish',run:{...run,status:'in_progress',conclusion:null},jobs:jobs.slice(0,2)}));
});
test('vendor drift, missing data and stale watch fail closed',()=>{
  const watch={alpine_ref:'3.24-stable',recipes:[{path:'main/sqlite/APKBUILD',blob_sha:sha('1')},{path:'community/tesseract-ocr/APKBUILD',blob_sha:sha('2')}],tesseract_latest:'5.5.5'};
  const evidence={complete:true,checked_at:now,upstream:envelope.upstream,alpine_ref:watch.alpine_ref,recipes:watch.recipes,tesseract_latest:watch.tesseract_latest};
  const input={watch,evidence,upstream:envelope.upstream,now};
  assert.doesNotThrow(()=>checkVendorEvidence(input));
  for(const e of [{...evidence,complete:false},{...evidence,checked_at:now-600001},{...evidence,tesseract_latest:'5.5.6'},
    {...evidence,recipes:evidence.recipes.slice(1)},{...evidence,upstream:anchor}]) assert.throws(()=>checkVendorEvidence({...input,evidence:e}));
});

test('activation must have exact complete PR validation before owner decision',()=>{
  const a={...approval,evidence_run:88};
  const run={id:88,event:'pull_request',head_sha:pr.head.sha,path:'.github/workflows/ci.yml',
    repository:{full_name:'borotj/Nootion'},status:'completed',conclusion:'success',run_attempt:1,updated_at:'2026-11-30T11:57:00Z'};
  const jobs=['test','container','pr-classify','pr-fast-shadow','pr-gate'].map(name=>({name,conclusion:'success'}));
  const input={run,jobs,approval:a,pr};
  assert.doesNotThrow(()=>checkActivationCi(input));
  assert.throws(()=>checkActivationCi({...input,run:{...run,head_sha:sha('0')}}));
  assert.throws(()=>checkActivationCi({...input,jobs:jobs.filter(j=>j.name!=='container')}));
  assert.throws(()=>checkActivationCi({...input,run:{...run,updated_at:'2026-11-30T11:59:30Z'}}));
});

test('strict activation record excludes its own approval ID and binds archive evidence',()=>{
  const {decision_id:_decisionId,...payload}=envelope;
  const record={...payload,anchor_artifact_id:12,anchor_archive_digest:'sha256:'+hash('a')};
  assert.doesNotThrow(()=>checkEnvelopeRecord(record));
  assert.throws(()=>checkEnvelopeRecord({...record,decision_id:99}));
  assert.throws(()=>checkEnvelopeRecord({...record,anchor_artifact_id:null}));
  assert.throws(()=>checkEnvelopeRecord({...record,expires_at:'2026-12-15T00:00:00Z'}));
});

test('composed gate rejects missing exact review, runtime drift and revoked envelope before registry eligibility',()=>{
  const current={source:revision,current_head:revision,upstream:envelope.upstream,protected_hash:envelope.protected_hash,
    runtime_hash:envelope.runtime_hash,policy_hash:envelope.policy_hash,risk_hash:envelope.risk_hash,envelope_hash:envelopePayloadHash(envelope)};
  const integrated={sha:revision,parents:[activation,sha('5')],tree:sha('6')};
  const decision={id:123,pr:8,evidence_run:90,immutable:true,user:owner,action:'ordinary-merge',envelope_id:envelope.id,
    envelope_hash:current.envelope_hash,base:activation,head:integrated.parents[1],tree:integrated.tree};
  const watch={alpine_ref:'3.24-stable',recipes:[{path:'main/sqlite/APKBUILD',blob_sha:sha('1')},{path:'community/tesseract-ocr/APKBUILD',blob_sha:sha('2')}],tesseract_latest:'5.5.5'};
  const vendor={complete:true,checked_at:now,upstream:envelope.upstream,alpine_ref:watch.alpine_ref,recipes:watch.recipes,tesseract_latest:watch.tesseract_latest};
  const input={control:policy,envelope,current,owner,approval,revocations:[],controls:[policy],activation:{change,pr},
    run:{...run,status:'in_progress',conclusion:null},jobs:jobs.slice(0,3),phase:'registry',watch,vendor,now,decision,integrated,runId:55,artifact:{id:99,digest:'sha256:'+hash('a'),workflow_run:{id:55,head_sha:revision}},imageId:'sha256:'+hash('b')};
  assert.deepEqual(evaluatePreparedGate(input),{eligible:true});
  for(const c of [{current:{...current,runtime_hash:hash('0')}},{decision:{...decision,tree:sha('0')}},
    {revocations:[{user:owner,action:'revoke',envelope_id:envelope.id}]},{jobs:jobs.slice(0,2)},
    {current:{...current,current_head:sha('0')}},{now:Date.parse(expiry)},{artifact:{...input.artifact,workflow_run:{id:55,head_sha:anchor}}}])assert.throws(()=>evaluatePreparedGate({...input,...c}));
  assert.deepEqual(evaluatePreparedGate({control:{schema_version:2,mode:'v1',envelope:null},envelope:null}),{eligible:false,reason:'v2 is not active'});
});

test('retirement is a v1/null control state with durable prior revocations, not a v2 publication authorization', () => {
  const prior = {...policy, revoked_envelopes:['earlier']};
  const retired = {schema_version:2,mode:'v1',envelope:null,revoked_envelopes:['earlier',envelope.id]};
  const next = {...policy,envelope:'next-envelope',revoked_envelopes:retired.revoked_envelopes};
  assert.equal(checkControl(retired,null),'v1');
  assert.equal(checkControl(next,{...envelope,id:'next-envelope'}),'v2');
  assert.doesNotThrow(()=>checkRevocationHistory([prior,retired,next],'next-envelope'));
  assert.throws(()=>checkRevocationHistory([prior,retired,next],envelope.id),/durably revoked/);
  assert.throws(()=>checkControl({...next,envelope:envelope.id},envelope),/revoked/);
  assert.throws(()=>checkRevocationHistory([prior,retired,{...next,revoked_envelopes:['earlier']}],'next-envelope'),/removed/);
  assert.throws(()=>checkRevocationHistory([prior,retired,{...next,revoked_envelopes:[envelope.id]}],'next-envelope'),/removed/);
  assert.throws(()=>checkRevocationHistory([prior,retired,{...next,revoked_envelopes:[envelope.id,envelope.id]}],'next-envelope'),/ledger/);
  assert.throws(()=>checkRevocationHistory([],'next-envelope'),/Missing/);
  assert.throws(()=>checkControl(retired,envelope));
  for (const phase of ['publish','registry','announce','consumer']) {
    assert.deepEqual(evaluatePreparedGate({control:retired,envelope:null,phase}),{eligible:false,reason:'v2 is not active'});
  }
});

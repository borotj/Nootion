# Restricted candidate delivery — staged implementation

Refs #6/#2; [approved design](https://github.com/borotj/Nootion/issues/6#issuecomment-7286551568), [preparation authorization](https://github.com/borotj/Nootion/issues/6#issuecomment-7286615388).

## Status: shadow, not active

The existing RELEASE.md v1 policy, security-review.json, original residual risk dispositions, expiry, full test/container requirements and branch protections remain authoritative. No new risk is accepted. This branch is an elevated change; its preparation authorization is not a merge, activation, publication, administration or deployment authorization.

This first staging patch implements:

- ID-based announcement recovery, with bounded read reconciliation, exact manifest bytes, no blind repeat of create/upload/publish, authenticated draft reads and public tag readback. A failed prior attempt with no discoverable draft cannot blindly create another one. The existing v1 manifest is unchanged.
- Inactive v2 contract primitives for matching a restricted risk envelope, per-PR semantic decisions, exact merge parent/tree binding and candidate manifest construction. Unit fixtures are not real approvals. No v2 record or publication is activated.
- Read-only fast validation in shadow on develop PRs, plus an aggregate pr-gate that still requires both full existing checks. This deliberately does not optimize the current PR path yet. Main, sync dispatch, scheduled checks and publication continue under v1.

## Remaining implementation before activation

1. Bind v2 primitives to trusted immutable Git trees and paginated live GitHub evidence (owner ID, exact PR merge history from an approved anchor, structured review/activation/revocation decisions, completeness). Do not accept PR-authored assertions as live evidence. The first conservative classification allows only reviewed UI/reference changes; other changes escalate until an independently reviewed semantic contract map exists.
2. Independently download the approved security artifact and normalize actual APK/Node identities, OCR/model hashes, runtime/compile options and strict scan metadata. Establish protected input fingerprints including all noneligible paths and trusted policy code. Never invent fingerprints, compare only paths, or accept an unchanged inventory as proof of unchanged authorization. Preserve all v1 risk/restriction text exactly.
3. Produce an inactive candidate envelope with real anchor and evidence, not synthetic values. Wire full integrated validation and current-head/owner/revocation/vendor checks to the candidate gate, and attest actual evidence. Keep current v1 behavior until explicit activation. A structured GitHub comment is owner-authenticated but editable/deletable, not an immutable ledger. Require unedited exact decisions, durable protected revocation state, and fail closed on missing evidence. The durable revocation mechanism and race behavior need review before activation.
4. Complete tests for live evidence adapters, malformed/unknown inputs, altered protected paths, semantic boundary change, scan failures/skips, archive/provenance mismatches, history completeness and current-head races. Reconcile shadow coverage with the full existing auth/security/SDK/browser suite. Verify no untrusted PR code receives write permissions.
5. Coordinate independent integrator v2 verification and strict unknown-schema rejection. Verify actual consumer readiness before switching policy. No changes to external repositories by this PR.
6. Owner-authorized migration: add branch-specific protection before removing redundant shared checks; keep main fully protected. Exact-source review of this elevated transition remains mandatory. Only after owner approves activation can ordinary PRs skip full premerge validation. Run a real ordinary delivery and independently verify actual digest, manifest, attestation and before/after timings. Do not start #21 before acceptance.

## Recovery limitations

Bounded retries reconcile known IDs and matching existing releases. There is no distributed transaction between GitHub head/revocation state, registry and releases; live rechecks and consumer rejection are mandatory. An ambiguous write that cannot be reconciled stops, with no overwrite/delete. A fresh run may create only when prior run evidence is complete and no previous announcement could have written a draft. A previously completed announcement may be resumed only with matching original manifest bytes and successful provenance. No rebuild or registry write occurs in the announcement recovery module. Tests are synthetic until an authorized real delivery exercises the API.


## Stage 2 — prepared evidence gate and consumer contract

The first shadow PR #31 was integrated at `9ae58cd8b1e4f5b0d76c653b92672f80c2ceed22` under explicit owner authorization. The second stage is still elevated and **not authorized to merge or activate**. The production entry point now explicitly refuses a v2 control record until a separate reviewed switch; no v2 publishing caller or fast-path skip is enabled. Full CI produces v2-reference.json from the raw runtime scan and actual checked-out Git tree, without treating it as an approved envelope. No artificial approval, anchor or evidence run is committed.

### Activation without a self-referential approval

1. Merge the reviewed implementation stage (separate authorization). Complete full exact integrated CI and independently download its security evidence. Its source is the future anchor. The reference report records actual protected tree, policy, risk and runtime fingerprints. Check the original v1 risk text and expiry unchanged.
2. Prepare a control-only activation PR from that exact anchor with candidate-delivery.json and restricted-envelope.json. The latter records approved fingerprints, anchor and evidence run, owner ID and scope; **omit decision_id**. Canonical payload hash uses sorted object keys and preserves array order. The approval is obtained after the activation PR's exact tree/head and CI are known; never embed an approval ID in the commit it approves.
3. An authenticated owner comment in #6 with marker nootion-restricted-decision-v2 and a JSON object contains action=activate, envelope_id, envelope_hash, pr, base, head, tree and exact evidence references. Derive decision ID from the unique matching GitHub comment, not JSON. Verify owner identity and timestamps; edited/missing/duplicate decision blocks. Activation PR must be a two-parent history-preserving merge whose tree equals its reviewed head, touching exactly those two control paths and no policy or runtime source. Ordinary history begins after that activation merge. The activation commit itself is not an ordinary candidate.
4. The eventual trusted gate needs to read exact anchor/activation CI artifact and check the owner decision and all current source/runtime/vendor facts before it can be enabled. Consumer verifier must independently verify actual public manifest bytes, release/tag, trusted run, immutable registry digest, exact image identity/OCI labels, cryptographic provenance, live activation/review and revocation. The adapter contract in candidate-v2-consumer.mjs is not a deployed consumer; external integrator must implement/validate its own trusted adapters and confirm compatibility. No other repository was modified.

### Revocation

Immediate signal: owner posts a structured revocation in #6 with marker nootion-restricted-revocation-v2, action=revoke and envelope_id. Every live read blocks on that signal, including edited matching revocations. Durable signal: owner-approved protected PR appends the envelope ID to revoked_envelopes in candidate-delivery.json; IDs may never be removed/reused. Inspect the protected first-parent history and refuse removed or revoked IDs. Control changes are never ordinary. An owner-approved replacement envelope needs a new reviewed anchor and a new ID. Consumers fail closed if live evidence is unavailable, or source no longer current. A comment can be deleted before the protected update; this interval is not a cryptographically durable revocation and must be treated as an operational limitation. Require the protected append promptly; no claim of immunity to malicious authorized administrators or an atomic distributed publication transaction.

### Prepared stages and remaining implementation

- Pure gate tests cover unexpected policy, expiry/activation binding, sticky revocation, exact CI/jobs and actor, vendor drift and incomplete evidence; consumer contract tests cover wrong tag/asset/image/provenance, revocation and stale head.
- Live read-only acquisition checks immutable Git merge trees, owner/PR decisions, exact run and current vendor metadata; original policy remains v1. The shadow CLI only exposes reference inspection; evaluateLiveV2 is not a production entry point.
- Before enabling the production path, finish independent artifact/attestation verification adapters, anchor CI and activation CI evidence validation, trusted-base PR classification execution and conditional full-check skip, current-head/expiry/revocation rechecks immediately before registry push, attestation and announcement. Verify schema transition and real independent consumer readiness. Retain all current scan, inventory, archive, registry and provenance guards; do not lower required ruleset checks during this stage.
- Real v2 activation and delivery remain separate owner gates. No simulated delivery counts as acceptance, and no new candidate is authorized by this branch.

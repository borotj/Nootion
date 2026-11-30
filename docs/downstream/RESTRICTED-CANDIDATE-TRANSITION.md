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

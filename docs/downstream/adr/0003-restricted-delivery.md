# ADR 0003: Native restricted candidate delivery and security

Status: Implemented.

## Context

The initial downstream approval-gated pipeline added custom candidate and announcement mechanisms. The fork needs reproducible evidence and proportionate security gates without a parallel delivery protocol.

## Decision

Use the native GitHub workflow after one exact, independently reviewed and owner-authorized history-preserving merge. Build once; test and scan the exact image; publish immutable full-SHA identity, attest and independently verify it before moving the channel. Reject ambiguous identity, stale source and unacceptable findings under the reviewed policy. Retain the protected integration and stable-branch boundaries, and reassess residual risks when relevant evidence changes.

Consumer backups, deployment and rollback remain separate responsibilities. Restricted linux/amd64 develop candidates do not constitute a stable release or production clearance.

## Consequences

The authoritative [release policy](../RELEASE.md) and [security review](../SECURITY-REVIEW.md) own the detailed gate, retry, monitoring, exception and identity rules. The recorded decision supersedes the earlier custom approval envelope and archive-transfer workflow; preserve evidence in history, not a second active protocol.

## Evidence

- [#67](https://github.com/borotj/Nootion/issues/67), closed 2026-12-02, [PR #68](https://github.com/borotj/Nootion/pull/68) and [PR #69](https://github.com/borotj/Nootion/pull/69) merged the same day: native delivery and event-driven residual-risk review.
- [#2](https://github.com/borotj/Nootion/issues/2), closed 2026-12-07, records the foundation and active restricted candidate policy, explicitly without stable release or deployment.

# ADR 0005: Native single-instance bulk receipts

Status: Implemented.

## Context

Durable bulk receipts are needed for safe admission and retry, but the original V2 launch-record and persistent lock requirement prevented ordinary Docker startup. A custom startup or recovery protocol conflicted with the native single-instance architecture.

## Decision

Use server-issued operation identities and atomic native SQLite reservations, with bounded capacity/retention, authorized exact replay and explicit uncertainty handling. The normal startup path and additive migration preserve existing receipt information; receipt faults restrict bulk admission or maintenance rather than prevent ordinary application startup.

Do not require an external launch record, persistent recovery lock, another service or special startup configuration. A missing receipt is not proof of nonexecution. The contract does not promise external exactly-once delivery, distributed fencing or arbitrary rollback detection.

## Consequences

[Receipt lifecycle](../RECEIPT-LIFECYCLE.md) is the authoritative retention, reservation, recovery and retry contract. Callers must journal exact intents and reconcile ambiguous outcomes; never treat a fresh identity as a retry.

## Evidence

[#64](https://github.com/borotj/Nootion/issues/64), closed 2026-12-02, documents the initial startup refusal and corrected acceptance. [PR #66](https://github.com/borotj/Nootion/pull/66) introduced V2; [PR #69](https://github.com/borotj/Nootion/pull/69), merged 2026-12-02, removes the launch requirements. The issue records default fresh and upgrade Docker startup, restart and synthetic receipt tests, rather than a general production guarantee.

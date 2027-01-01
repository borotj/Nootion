# ADR 0004: Non-destructive Notion import and explicit fidelity limits

Status: Implemented.

## Context

Notion imports can omit view properties or misread source identities, while a repeat import can conflict with local editing. A seemingly complete import must not hide degraded semantics or imply that unavailable source data was deleted.

## Decision

Use supported source APIs and native identity, storage and permission mechanisms. Preserve stable, unambiguous source identity and distinguish reviewed source-owned state, local edits and incomplete metadata. Keep local edits when the baseline is uncertain; report conflicts rather than overwrite, split ambiguous identities or infer deletion.

Keep representable views with compatible settings. Unsupported filter expressions are omitted whole, never partially applied, and warned as potentially broader; unverified sorts are reported. Support bounded nested Boolean groups without changing legacy flat-filter semantics. Hosted files follow the authorized attachment path; external references are reported omissions.

A reviewer may acknowledge an imported view's current local settings, not certify equivalence to the source.

## Consequences

Current view state and repair behavior are defined in the [MCP](../../MCP.md#views-and-charts) and [API](../../API.md#databases) docs. The acceptance and known limits of the importer remain in the owning issue. A refresh report is not a complete source inventory; source deletion is not propagated, and unsupported or unavailable data is not inferred.

## Evidence

- [#18](https://github.com/borotj/Nootion/issues/18) closed 2026-12-06. [PR #73](https://github.com/borotj/Nootion/pull/73), [#74](https://github.com/borotj/Nootion/pull/74) and [#75](https://github.com/borotj/Nootion/pull/75) deliver provenance, diagnostics and fidelity; [#89](https://github.com/borotj/Nootion/pull/89), [#92](https://github.com/borotj/Nootion/pull/92) merged 2026-12-04 and [#93](https://github.com/borotj/Nootion/pull/93) merged 2026-12-05 support nested groups and additional predicates.
- The 2026-12-06 acceptance in #18 records readback of the imported views, hosted-file byte equality, native mention/callout fidelity, synthetic repeat/refresh and explicit known limits; interrupted/partial source was not exercised live.
- [#217](https://github.com/borotj/Nootion/issues/217) closed 2026-12-16, [PR #219](https://github.com/borotj/Nootion/pull/219): editor/MCP reviewed-baseline flag. It does not prove source equivalence.

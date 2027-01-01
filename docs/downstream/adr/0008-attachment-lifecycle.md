# ADR 0008: Native attachment reference and retention lifecycle

Status: Implemented.

## Context

Unused attachment files accumulate when the native scheduled sweep is disabled. A deletion route using incomplete reference checks can remove a file still needed by another native feature.

## Decision

Use the native scheduled unused-attachment sweep, with a configurable retention delay: default seven days, or disabled explicitly with UNUSED_FILES_DAYS=off/0. Share the native reference/usage checks with manual deletion, including templates, site images and other native stores. A file only uploaded but never used, or referenced solely outside Nootion, is subject to expiry. Saved page versions count as a use for the scheduled sweep. They do not block a deliberate manual deletion, after which restoring such a version may show a missing file.

Keep irreversible deletion subject to the native authorization, lock and usage checks. Do not introduce a parallel cache or silently expand retention guarantees.

## Consequences

[Deployment](../../DEPLOYMENT.md), [API files](../../API.md#files) and [MCP](../../MCP.md) own current operational settings and detailed behavior. The default does not establish a particular consumer's configuration. This decision supersedes the scheduled-sweep-disabled choice recorded in the upstream v6.2.0 integration.

## Evidence

- [PR #265](https://github.com/borotj/Nootion/pull/265), merged 2026-12-22, initially left scheduled deletion disabled.
- [#268](https://github.com/borotj/Nootion/issues/268), closed 2026-12-22, records delivered and accepted; [PR #269](https://github.com/borotj/Nootion/pull/269) merged the same day, restoring the configurable native sweep and unifying reference checks. This is not an inspection of consumer retention settings.

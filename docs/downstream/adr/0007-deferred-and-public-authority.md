# ADR 0007: Token limits and independent public-form approval

Status: Implemented.

## Context

Deferred jobs and copied content can outlive the authorization context that saved them. Public button-form links previously followed later edits without renewed approval, giving anonymous users a write path the creator had not approved.

## Decision

Apply native token scope and permissions consistently to deferred automations, recurrences and template copies. Persist token space limits on newly saved deferred configurations; saving through the signed-in application lifts that token-specific limit. Existing entries without recorded limits retain their prior behavior until saved again. A token must not add or change a webhook step or copy disallowed button steps.

A public button-form link approves a particular form and its steps. Changed form or steps stop anonymous submissions until a signed-in editor approves them again; changing the label/color, password or end date does not itself approve changed steps. Older links need one approval after migration. Token routes cannot approve a public link.

Access-changing page moves across spaces are independently confirmed, with native permission checks. Existing direct shares and public links follow the moved page; confirmation must not be interpreted as permission to publish new links.

## Consequences

The [API](../../API.md), [MCP](../../MCP.md) and [Buttons](../../BUTTONS.md) documents define current endpoint restrictions. The downstream [security policy](../SECURITY-REVIEW.md) remains authoritative; this record explains application authorization decisions, not a new scan policy or retrospective owner clearance.

## Evidence

- [#274](https://github.com/borotj/Nootion/issues/274), closed 2026-12-27, [PR #275](https://github.com/borotj/Nootion/pull/275) merged the same day; issue records maintainer acceptance on a running phone instance.
- [#308](https://github.com/borotj/Nootion/issues/308), closed 2026-12-28, [PR #309](https://github.com/borotj/Nootion/pull/309) merged 2026-12-27: migration 0076 and synthetic behavioral plus required merged-revision checks, with maintainer acceptance reported. No live-instance acceptance is asserted for this change.
- [#296](https://github.com/borotj/Nootion/issues/296), closed 2026-12-27, [PR #304](https://github.com/borotj/Nootion/pull/304) records the across-space move confirmation and native scope, with running-instance acceptance recorded by #296.

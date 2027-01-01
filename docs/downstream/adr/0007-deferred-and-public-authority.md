# ADR 0007: Token limits and independent public-form approval

Status: Implemented.

## Context

Deferred jobs and copied content can outlive the authorization context that saved them. Public button-form links previously followed later edits without renewed approval, giving anonymous users a write path the creator had not approved.

## Decision

Apply native token scope and permissions consistently to deferred automations, recurrences and template copies. Persist token space limits on newly saved deferred configurations; saving through the signed-in application lifts that token-specific limit. Existing entries without recorded limits retain their prior behavior until saved again. A token must not add or change a webhook step or copy disallowed button steps. The same authorization limits apply to the upstream bulk and page-automation paths; token-written buttons cannot copy page content through the page-content variable.

A public button-form link approves a particular form and its steps and runs under the approver's rights. Changed form or steps stop anonymous submissions until a signed-in editor approves them again. Saving one's own button from its settings is itself an approval only when the open link already ran with that editor's rights; a change by somebody else, an agent or a sync, or changing protection, does not itself approve changed steps. Startup never approves links; legacy upstream-approved links start paused. Token routes cannot approve a public link.

Access-changing page moves across spaces are independently confirmed, with native permission checks. Existing direct shares and public links follow the moved page; confirmation must not be interpreted as permission to publish new links.

## Consequences

The [API](../../API.md), [MCP](../../MCP.md) and [Buttons](../../BUTTONS.md) documents define current endpoint restrictions. The downstream [security policy](../SECURITY-REVIEW.md) remains authoritative; this record explains application authorization decisions, not a new scan policy or retrospective owner clearance.

## Evidence

- [#274](https://github.com/borotj/Nootion/issues/274), closed 2026-12-27, [PR #275](https://github.com/borotj/Nootion/pull/275) merged the same day; issue records maintainer acceptance on a running phone instance.
- [#308](https://github.com/borotj/Nootion/issues/308), closed 2026-12-28, [PR #309](https://github.com/borotj/Nootion/pull/309) merged 2026-12-27: migration 0076 and synthetic behavioral plus required merged-revision checks, with maintainer acceptance reported. No live-instance acceptance is asserted for this change.
- [#296](https://github.com/borotj/Nootion/issues/296), closed 2026-12-27, [PR #304](https://github.com/borotj/Nootion/pull/304) records the across-space move confirmation and native scope, with running-instance acceptance recorded by #296.
- [PR #319](https://github.com/borotj/Nootion/pull/319), merged 2027-01-01, preserves downstream explicit approval while integrating upstream security fixes and token limits on deferred and bulk paths. Changed button forms now answer as unknown (404) rather than closed (410); links approved by upstream v6.3.x/v6.4.0 start paused. Running-instance acceptance of this alignment is tracked in [#318](https://github.com/borotj/Nootion/issues/318).

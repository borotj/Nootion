# ADR 0002: Upstream alignment and MCP parity

Status: Implemented.

## Context

The independent fork adds agent-facing and native view capabilities but must remain maintainable against upstream. Maintaining two equivalent implementations increases merge conflicts and maintenance.

## Decision

Integrate upstream stable history into protected develop using reviewed changes, retaining downstream security and delivery policy. Preserve native upgrade paths and record upstream equivalents of renumbered migrations. Resolve conflicting behavior deliberately, rather than automatically merging or silently removing downstream capabilities.

Meaningful agent-usable features receive typed MCP counterparts under the parity rule. Do not expose owner-only publishing or anonymous writes merely for parity; document exclusions. Converge duplicated features on native implementations where practical: for example, Value replaces the former Stat tile, with no silent conversion of retired Stat blocks.

## Consequences

The [governance](../GOVERNANCE.md), [baseline](../baseline.json), [MCP catalogue](../../MCP.md) and [Editor](../../EDITOR.md) own current rules and behavior. [#1](https://github.com/borotj/Nootion/issues/1) and [#215](https://github.com/borotj/Nootion/issues/215) track alignment and remaining parity. The decision does not require every upstream feature to be exposed or every conflict to be resolved automatically.

## Evidence

- [PR #216](https://github.com/borotj/Nootion/pull/216) merged 2026-12-16: migration equivalents, compatibility choices and chart convergence. [PR #252](https://github.com/borotj/Nootion/pull/252) merged the same day: remove Stat; an existing Stat block is skipped and must be recreated as Value.
- [#264](https://github.com/borotj/Nootion/issues/264), [PR #265](https://github.com/borotj/Nootion/pull/265) merged 2026-12-22: v6.2.0 alignment recorded as accepted on a running instance; [PR #267](https://github.com/borotj/Nootion/pull/267) adds associated MCP parity.
- [#271](https://github.com/borotj/Nootion/issues/271) and [#272](https://github.com/borotj/Nootion/issues/272) record the earlier blocked automatic synchronizations; neither authorized publication at that point. [PR #319](https://github.com/borotj/Nootion/pull/319), merged 2027-01-01, integrates v6.4.0 including v6.3.x, retains the downstream MCP contract and records migration equivalents and reviewed security policy. The running-instance acceptance and image delivery remain separate in [#318](https://github.com/borotj/Nootion/issues/318); v6.5.0 and additional MCP parity are out of scope for that merge.

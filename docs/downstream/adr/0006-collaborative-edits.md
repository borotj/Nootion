# ADR 0006: Bounded collaborative content mutations

Status: Implemented.

## Context

Logical block identifiers do not preserve Yjs item identity when content is deleted and reinserted. Full Markdown replacements can also erase structures not expressible in Markdown. Both are poor substitutes for targeted edits.

## Decision

For dashboard widths, edit native attributes in place after full guarded preflight; preserve descendant identity and use native conflict resolution. A JSON revision is not an offline fence or CRDT identity/ABA guard.

For ordinary page operations, expose typed, revision-guarded block edits with page permissions and version history. Logical moves are supported, but not promised to preserve the relocated CRDT items or every concurrent delayed edit. The block edit rewrite changes the differing root span. A cross-page logical move inserts into the target first and removes from the source separately: interruption or stale source can leave a copy. Reconcile both pages after uncertain results. Page-bound content is not moved across pages by this route.

Prefer the targeted operations to full rewrites. Preserve faithfully returned Markdown blocks; reject loss of unsupported content without confirmation, and keep zero-Markdown blocks until explicitly deleted. Preserve indented groups introduced by upstream v6.4.0: an agent must not flatten them through Markdown, and the block tools address the group as one block. This is not a collaborative state-machine redesign or a generic block JSON mutation interface.

## Consequences

The [MCP editing and layout contracts](../../MCP.md) and native [API](../../API.md) define operation-specific constraints. In-place resize and logical block movement are different contracts; do not extend the former's CRDT evidence to the latter.

## Evidence

- [#45](https://github.com/borotj/Nootion/issues/45), closed 2026-12-02, documents the negative CRDT relocation fixture, supported in-place changes, synthetic live MCP acceptance and limits. [PR #72](https://github.com/borotj/Nootion/pull/72) merged the same day.
- [#297](https://github.com/borotj/Nootion/issues/297) closed 2026-12-27; [PR #301](https://github.com/borotj/Nootion/pull/301) merged the same day, introducing logical moves (cross-page writes are ordered target then source). #297 records maintainer acceptance on a running instance, not CRDT-preserving relocation.
- [#298](https://github.com/borotj/Nootion/issues/298) and [#302](https://github.com/borotj/Nootion/issues/302) document running-instance acceptance of protected Markdown updates; [PR #300](https://github.com/borotj/Nootion/pull/300) and [#303](https://github.com/borotj/Nootion/pull/303) merged 2026-12-27.
- [PR #319](https://github.com/borotj/Nootion/pull/319), merged 2027-01-01, integrates indented blocks and keeps downstream rewrite safeguards without expanding the block tool contract. Children of indented groups remain a parity follow-up; running-instance acceptance of the alignment is tracked in [#318](https://github.com/borotj/Nootion/issues/318).

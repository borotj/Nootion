# Downstream governance

The maintainers own this independent fork, not consumer deployments. #1 owns sequencing; each issue owns its scope, acceptance and evidence. Use the existing native architecture and permission boundary, not a parallel identity system or unrestricted API proxy.

## Authorities

| Concern | Source |
| --- | --- |
| Scope, review, decisions, acceptance | GitHub issues and PRs |
| API/MCP behavior | Runtime schemas, native routes, [MCP](../MCP.md), [API](../API.md), regression tests |
| Architecture | [Architecture](../ARCHITECTURE.md), [MCP decision](adr/0001-native-mcp.md) |
| Delivery | [Release policy](RELEASE.md), baseline.json, CI, OCI digests and attestations |
| Security | [Security review](SECURITY-REVIEW.md), security-review.json |
| Receipt operations | [Receipt lifecycle](RECEIPT-LIFECYCLE.md) |
| Deployment, backups and rollback | Independent integrator |

## Changes and review

Follow [AGENTS.md](../../AGENTS.md). Use one issue and a short-lived feature/<slug>, fix/<slug>, sync/upstream-<version>, release/<version> or hotfix/<slug> branch. Match native style; use Conventional Commits and English. Define behavioral acceptance and proportionate tests; review the complete exact diff and CI. Preserve merge history, protected branches and explicit owner authorization; green CI alone is not approval. Follow the release and security policies for activation, risk acceptance and publication. Close issues only when their acceptance criteria are met.

Use the native GitHub issue/PR templates. Issues describe the objective, scope and acceptance; PRs link the issue, summarize the diff, validation and impact. Record decisions, actionable findings and exact evidence links, not work journals, handoff transcripts or duplicated analyses. Prefer native reviews. Preserve required approvals and existing historical evidence. Keep current docs concise; ADRs record durable architecture decisions only.

## CI budget (#60)

Preserve native functional, authorization, security and provenance coverage. Use deterministic synthetic fixtures and existing helpers; avoid sleeps and redundant execution. Remove tests only when the behavior is retained or the guarantee is obsolete. Benchmarks and one-time acceptance workloads are opt-in (e.g. `pnpm --filter @nootion/server bench:bulk`); never bypass rate limiting or add benchmark thresholds to required PR checks.

Normal successful PR CI, first executed job to final required gate, excluding and separately reporting initial queue: upstream reference ~180s, median <=210s, p95 <=270s. Justify 240–270s with measurements; investigate recurring excess rather than skip controls. For material workflow/test changes report exact source/run/attempt, event, sample size, cache state, job/step durations, queue and outliers; compare test jobs with upstream and separate delivery timing. Small-sample percentiles are provisional. Prefer comparable cold/warm runs.

## Public and upstream boundaries

Use synthetic data and example.org placeholders; no personal/workspace data, private links, infrastructure details, secrets or unredacted logs in public artifacts. Report vulnerabilities through [SECURITY.md](../../SECURITY.md) or an owner-approved private channel. No deployment credentials in CI.

Preserve AGPL-3.0 attribution and exact corresponding source. Upstream does not accept unsolicited code PRs. Track native equivalents and remove redundant patches after compatibility/security qualification. Upstream guidance describes upstream, not this fork's delivery procedure.

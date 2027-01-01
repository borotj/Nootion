# Downstream governance

The maintainers own this independent fork, not consumer deployments. #1 owns sequencing; each issue owns its scope, acceptance and evidence. Use the existing native architecture and permission boundary, not a parallel identity system or unrestricted API proxy.

## Authorities

| Concern | Source |
| --- | --- |
| Scope, review, decisions, acceptance | GitHub issues and PRs |
| API/MCP behavior | Runtime schemas, native routes, [MCP](../MCP.md), [API](../API.md), regression tests |
| Architecture | [Architecture](../ARCHITECTURE.md), [Architecture decisions](adr/README.md) |
| Delivery | [Release policy](RELEASE.md), baseline.json, CI, OCI digests and attestations |
| Security | [Security review](SECURITY-REVIEW.md), security-review.json |
| Receipt operations | [Receipt lifecycle](RECEIPT-LIFECYCLE.md) |
| Deployment, backups and rollback | Independent integrator |

## Changes and review

Follow [AGENTS.md](../../AGENTS.md): one owning issue, proportionate design and tests, short-lived branch, one coherent PR, exact-revision CI and independent review. Preserve merge history and protected branches. The owner authorizes the reviewed merge; passing CI alone is not approval. Ordinary delivery then follows the native release policy. Escalate only material scope/risk changes or required decisions. Close issues only on demonstrated acceptance.

Human-first GitHub. Use existing issue/PR templates and native reviews. Keep issue and PR descriptions current: objective, scope, decisions, changes, acceptance and exact evidence. Replace superseded text rather than accumulate progress comments, organizational exchanges or approval transcripts. Preserve genuine approvals, reviews, technical evidence and immutable history. Documentation describes current behavior, with one authority per contract; ADRs record durable decisions only.

## CI budget (#60)

Preserve native functional, authorization, security and provenance coverage. Use deterministic synthetic fixtures and existing helpers; avoid sleeps and redundant execution. Remove tests only when the behavior is retained or the guarantee is obsolete. Benchmarks and one-time acceptance workloads are opt-in (e.g. `pnpm --filter @nootion/server bench:bulk`); never bypass rate limiting or add benchmark thresholds to required PR checks.

Normal successful PR CI, first executed job to final required gate, excluding and separately reporting initial queue: upstream reference ~180s, median <=210s, p95 <=270s. Justify 240-270s with measurements; investigate recurring excess rather than skip controls. For material workflow/test changes report exact source/run/attempt, event, sample size, cache state, job/step durations, queue and outliers; compare test jobs with upstream and separate delivery timing. Small-sample percentiles are provisional. Prefer comparable cold/warm runs.

### Duration guard (#190)

`scripts/downstream/ci-budget.mjs`, run daily and on demand by the `CI duration budget` workflow, samples the last 7 days (at most 60) of successful first-attempt `pull_request` runs of `ci.yml` and publishes median and p95 of the critical path (first executed job start to last executed job end; queue and the `test` job are reported separately). It fails above the budget (median 210 s, p95 270 s) and warns from 200 s median or 255 s p95; fewer than 8 runs only produce a notice. Re-runs are counted apart, as a flakiness signal. The guard reads past runs only: it is not a required check, and it never gates a pull request or adds a threshold to one. Read the run summary before changing the workflow or test scope, and report a recurring warning here with the cause rather than widening the budget.

## Public and upstream boundaries

Use synthetic data and example.org placeholders; no personal/workspace data, private links, infrastructure details, secrets or unredacted logs in public artifacts. Report vulnerabilities through [SECURITY.md](../../SECURITY.md) or an owner-approved private channel. No deployment credentials in CI.

Preserve AGPL-3.0 attribution and exact corresponding source. Upstream does not accept unsolicited code PRs. Track native equivalents and remove redundant patches after compatibility/security qualification. Upstream guidance describes upstream, not this fork's delivery procedure.

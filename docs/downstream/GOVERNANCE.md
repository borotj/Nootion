# Downstream governance

Owner: repository maintainers. Scope: minimal MCP extension and its maintenance, not deployment.
The epic (#1) owns sequencing; individual issues own objectives, acceptance criteria, dependencies and delivery evidence.
Use issue comments for lightweight specs/plans; store substantial specifications here only when needed.
ADRs record durable architecture decisions, not routine implementation choices.

## Canonical ownership

| Concern | Authority |
| --- | --- |
| Scope, status, acceptance and review | GitHub issues and pull requests |
| Native behavior and validation | apps/server, packages/shared, existing API/MCP docs |
| Behavioral contracts | Existing Vitest suites, especially apps/server/test/mcp.test.ts |
| Release and provenance | RELEASE.md, baseline.json, native CI runs, image digests and GitHub attestations |
| Security approval and evidence | security-review.json and SECURITY-REVIEW.md |
| Consumer deployment, backups and rollback | Independent integrator; never this repository |
| License and upstream policy | LICENSE, upstream CONTRIBUTING.md and SECURITY.md |

## Lifecycle

Resolve base and upstream refs, inspect concurrent work, and link one issue. Specify behavior and failure modes;
plan the smallest patch. Use feature/<slug>, fix/<slug>, sync/upstream-<version>, release/<version> or hotfix/<slug>.
Use Conventional Commits and English for new source comments, docs, tests, issues and handoffs.
Add behavioral tests first where practical, then implement and run the native checks.
Review the complete diff and exact tested revision; a green check alone does not authorize merge or publication.
Preserve history; no force pushes or direct integration/release pushes. The owner approves merges, restricted candidate publication policy and risk acceptance; stable releases require individual approval.
Record results, exact revisions, limitations and next steps in the issue; close only when all gates are met. Keep issue bodies as concise acceptance/evidence indexes; do not duplicate policy or maintain progress journals. Preserve historical PRs and evidence links. Owner approval is recorded on the issue or PR; repository PR enforcement is not itself proof of human approval.

## CI performance and test ownership

Permanent regression tests must own an identifiable behavior, failure mode or risk. Preserve upstream tests and unique functional, authorization, security and provenance coverage. Prefer small deterministic synthetic fixtures, native helpers, bounded setup and event-driven assertions; do not introduce real waits, repeated workloads or duplicate suites when equivalent deterministic coverage exists. Do not remove a test solely for its duration: document the retained behavior, replacement or reason that the guarantee is obsolete.

Benchmarks, experiments and one-time acceptance exercises belong outside default test discovery. Record their purpose, opt-in entrypoint, and disposition (remove after acceptance or retain for reproducible measurements). For bulk performance, run `pnpm --filter @nootion/server bench:bulk` explicitly; native rate limiting remains enabled. Do not make a manual benchmark, a timing threshold or a new long governance test a required PR check. The compact bulk behavioral suite remains permanent.

Budget for successful PR CI in normal conditions, from first job start through the final required gate, excluding and separately reporting initial runner queue: aim near the upstream reference (~180 s), median <=210 s and p95 <=270 s. A duration of 240–270 s requires measured justification for essential work; investigate and correct recurring excess rather than skip controls. Compare test-job durations separately against upstream's equivalent jobs. Report sample size, exact source/run/attempt, event, cache state, job/step durations, queue and external outliers; p95 is provisional for small samples. Distinguish PR feedback from integrated preparation, promotion and independent review. Use multiple comparable cold/warm runs where possible.

Each PR that adds or materially changes tests or workflows records their coverage and measured duration impact in review. Justify lasting increases or exceptions, including new fixtures or external setup; remove redundant execution only with a documented mapping. Preserve fail-closed required checks and exact source/attempt evidence. A failed provision, missing artifact or security scan is not an acceptable performance optimization.

## Public-data hygiene

Use synthetic data and example.org placeholders. Never add personal or workspace data, production configuration,
private repository links, private endpoints, real credentials or unredacted logs to any public artifact.
Keep secrets in ignored local configuration; do not add deployment secrets to CI.
Inspect diffs, fixtures, logs, screenshots and artifacts before publication. Report vulnerabilities privately via
the repository Security tab when available; if private reporting is unavailable, ask the owner for a private channel.
Do not put exploitable details in a public issue.

## Upstream compatibility

Keep original license and attribution, and make the exact corresponding modified source available under AGPL-3.0.
Upstream does not accept code PRs; do not send unsolicited ones. Existing upstream documentation remains attribution
and reference material, not downstream release instructions. Follow RELEASE.md for the fork.
Track upstream equivalents per feature; remove redundant patches only after compatibility and security tests pass.
Keep the native server and shared validation; no parallel identity boundary or unrestricted REST proxy.


## Native Docker delivery governance (#67)

The reviewed native policy becomes authoritative only after the explicitly authorized transition merge. Before that merge, the old-base [Schema 3 contract](https://github.com/borotj/Nootion/blob/937e6fcdd929817df98fcabbe89d6ee3d4de013e/docs/downstream/DIRECT-DELIVERY.md), exact owner merge preflight and strict full elevated PR qualification remain mandatory. No approval follows from green CI alone. Preserve the exact historic owner decisions, failed evidence, five legacy revocations and direct ledger. The old control JSON and transition documents are historical, not active gates after transition.

Develop retains strict pr-gate, PR-only history-preserving merges, no force push/deletion or bypass; main retains test/container. Keep the five named checks during transition; pr-classify verifies exact immutable base/head and active policy instead of classifying ordinary/elevated changes. pr-fast-shadow owns parallel lint/typecheck/i18n/build/browser persistence; test owns native regressions, audit and required host OCR; container owns exact image smoke/PDF/OCR and complete scan. No skipped required evidence. Independent review and exact owner merge approval remain mandatory; ordinary compliant develop integrations then publish automatically under [RELEASE.md](RELEASE.md). The first native channel initialization requires separate explicit owner authorization after transition integration, with no stable or deployment authority. Risk changes require independently reviewed exact owner decisions; the three existing restricted test dispositions have unchanged restrictions and event-triggered reassessment after activation only. See [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

Issue #67 owns the delivery transition and witness of a later genuine ordinary integration. The first native successor's successful independent digest verification and channel confirmation permit #64's separate integration and operational Q5; #67 closure is not a prerequisite. #42 remains gated on complete #64 acceptance. No artificial PR merely to witness automation.

# Downstream release policy

## Baseline and branches

See [baseline.json](baseline.json) for the immutable upstream stable revision and initial develop base.
At bootstrap the fork had only develop, one commit ahead of stable. Preserve that history.
Develop is the integration branch. Feature/fix/sync PRs target develop. Main is the protected stable release branch, initialized at the reviewed downstream commit recorded below.
Release and hotfix PRs target main; merge with history intact and merge back into develop via PR.
A branch bootstrap is not a stable release or security clearance.

Use distinct downstream release identifiers, e.g. 4.3.1-downstream.1, and tags downstream-v4.3.1-1
only after the owner approves the stable release procedure. Keep upstream tags and version metadata intact.
Candidate images are identified by full downstream commit SHA, never by latest. Consumers must use the verified registry digest rather than rely on tags. No upstream registry writes. Keep develop as the default branch so scheduled monitoring runs against downstream workflows.

## Candidate delivery

**Current control: direct restricted delivery (schema 3).** The protected discriminator and revocation ledgers control eligibility. [DIRECT-DELIVERY.md](DIRECT-DELIVERY.md) defines the one-shot exact artifact protocol, permission boundaries and independent verification. Legacy v1/v2 publication and the ordinary fast path are disabled in direct mode; their rules and evidence below remain historical. Shared security, source, provenance, immutable tags, no-overwrite and restricted scope requirements still apply.


Full integrated CI must validate typecheck, lint, translations, production dependency audit, all upstream tests (including
native MCP/OAuth), build, container health and image vulnerability checks. No skipped or failed required check counts
as success. Trusted ordinary PR classification may explicitly skip full premerge test/container only when the fast path and pr-gate succeed; elevated PRs require full premerge validation. PR execution is read-only and never publishes. Independent test and container validation may execute concurrently on the exact same source; downstream candidate preparation and publication require both successful checks with matching source evidence. Direct-mode duplicate checks are removed; the named shadow job runs ancestry, typecheck, lint, i18n, build and browser persistence in parallel with the full regression and audit job. The named shadow and pr-gate checks remain required; non-PR validation retains all checks in test. See the [CI performance and test ownership policy](GOVERNANCE.md#ci-performance-and-test-ownership). In direct mode an owner push to protected develop prepares a retained tested image and its signed evidence only; `purpose=prepare` with exact `expected_sha` is the read-only preparation retry. A separate exact artifact-specific owner decision and promotion workflow are required for registry writes. The automatic v1/v2 push/`purpose=publish` paths are historical and unavailable in direct mode. Stable releases remain manually authorized. The initial candidate targets linux/amd64; arm64 is not certified by this foundation.
Do not publish Desktop installers, request upstream signing, deploy Pages or deploy any environment.

Record the exact source SHA, upstream stable base, image digest, workflow run and provenance.
Retain the runtime package inventory and machine-readable security scan; review upstream advisories for native
libraries and document scanner coverage gaps, distro support (including community repositories) and unresolved
findings. A green scanner alone is not security approval. No candidate publication while a known security
review blocker remains. Under v1, publication fails closed unless [security-review.json](security-review.json) records approved status and no blockers, after a reviewed owner-authorized change. A restricted test approval additionally requires its expiry, reviewed source and exact runtime inventory to match; it is not general security clearance. The review binds the upstream revision and an ancestor source commit. Only MCP reference documentation and the two security review records may differ from that commit; any application, test, dependency, build, workflow or other path change requires renewed source review through a PR. An ineligible push still runs validation; provisional v2 evidence or verified-image artifact preparation is not publication eligibility and cannot authorize registry writes. Inventory mismatch or scan failure blocks publication. See [security review](SECURITY-REVIEW.md). Refresh the pinned base through a reviewed
change; package repositories are mutable, so record the exact built image and package versions.
Prefer supported distribution packages and upstream fixes; do not maintain a custom OCR build or mix stable
and edge repositories without an independently reviewed architecture change. Issue #6 owns ongoing upstream
and distribution security update monitoring.
Include the license in the image and point OCI source/revision labels at the public corresponding source.
For any future network deployment ensure users can obtain that modified source (AGPL section 13).
Do not claim a public package until its visibility and digest have actually been verified.

## Administration gate

The active protected-branches ruleset 28364607 applies to main with strict test/container checks. Ruleset 28417305 applies to develop with strict pr-gate and merge commits only. Both require PRs, prevent force pushes and deletion, and have no bypass actors. Both currently require zero approving reviews; owner approval must therefore be recorded explicitly. Do not equate branch protection with independent review. The owner administers repository settings. Both branches must retain their reviewed branch-specific protections; main must retain full release checks before a release PR is merged. Before publication, verify GHCR package visibility and review the candidate workflow permissions.
A first GHCR package can be private; the owner may need to make it public. Never add personal registry tokens
or deployment credentials. The owner authorizes the restricted candidate policy and any renewed risk acceptance; stable releases require explicit individual authorization. Issue #6 owns automated synchronization and candidate publication.

## Upstream synchronization

The upstream synchronization workflow detects stable release tags from the upstream releases API and resolves the tag to a commit. It serializes attempts, creates or reuses `sync/upstream-vX.Y.Z`, opens one PR to develop and dispatches read-only exact-SHA validation once per candidate revision, independently of any approval-required PR workflow. The repository token cannot trigger ordinary push CI; workflow_dispatch is the documented exception. A moved tag, history divergence, stale candidate branch, conflict, protected-path change, failed CI or permission error stops the attempt and reports an actionable issue. It never merges or publishes. GitHub's repository setting allowing Actions to create pull requests must be enabled for unattended PR creation; the workflow uses only its repository-scoped token, including actions:write for validation dispatch. No personal token or deployment credentials are used. CI also exercises real upstream release/tag discovery with read-only permissions.

Every new upstream candidate resets independent security approval, retaining previous blockers. A maintainer reviews the actual package inventory, vendor advisories, upstream changes and any redundant downstream patch before approving a merge or publication. The post-merge CI and restricted candidate gate still apply. The scheduled synchronization workflow cannot merge or publish; only eligible owner integration pushes or explicit publication retries can publish. Use the GitHub Actions workflow's manual dispatch on develop to retry after a permission or discovery failure; fix an existing candidate on its own branch after review rather than recreating or force-pushing it. Registry publication/recovery must be verified separately, without weakening security gates.

## Release channels and discovery

| Channel | GitHub release / Git tag | GHCR tag | Meaning |
| --- | --- | --- | --- |
| Candidate | Prerelease / candidate-<full SHA> | sha-<full SHA> | Exact tested restricted candidate; not stable |
| Integration alias | None | develop (reserved; not currently published) | Optional convenience pointer to newest eligible candidate, never a trust anchor |
| Stable | Non-prerelease / downstream-vX.Y.Z-N | X.Y.Z-downstream.N | Owner-approved stable downstream version |
| Stable alias | Latest stable GitHub Release | latest (reserved until stable promotion is approved) | Convenience only, never a candidate |

The stable version identifier is namespaced from upstream, and the explicit release channel, not SemVer prerelease ordering, defines its stability. Never move a source or version tag to a different digest. GHCR tags are technically mutable, so consumers must independently verify a digest. A retry may reuse an existing SHA tag only if the remote manifest identifies the same scanned image: a leaf manifest must match the tested image configuration digest (classic image store) or exact manifest digest (containerd image store); an OCI index or Docker manifest list must match the exact tested root digest. Indexes must contain exactly one linux/amd64 runtime manifest and at most one bound, non-runnable BuildKit in-toto attestation manifest. Verify the raw root and child manifest digests, descriptor sizes and media types; a matching child alone never authorizes reuse of a different index. Negotiate all four manifest/index media types; only explicit, unambiguous manifest absence permits initial push. A negotiation error, different image, unexpected platform or ambiguous registry response fails closed. The separate GitHub build attestation remains mandatory. Never rebuild a different image to overwrite a previously published SHA tag.

Candidate publication and announcement require the exact reviewed develop head to remain current. A superseded or revoked run cannot proceed when the head check detects the change; the consumer still rechecks live approval. Candidate announcement is a separate step after successful registry publication and attestation. It creates a draft prerelease, uploads candidate.json once, and makes the prerelease public only after the metadata is complete. It never sets Latest. A partial push, attestation failure, incomplete draft, failed run, or expired approval is not an eligible announcement. A retry must reuse the exact verified image and matching manifest; recover mismatches by owner review, not tag or asset replacement. Existing candidates predating the announcement mechanism require an explicitly reviewed backfill, not a rebuild or invented release.

The develop and latest aliases are deliberately reserved until a reviewed promotion implementation can verify exact digest equality and prevent stale publication races. Stable promotion requires a separate owner-approved implementation and a complete security clearance, protected main release PR, exact revision CI and verified provenance. It must not reuse restricted approval or automatically promote a candidate. Prefer promotion of the exact approved tested image by digest; if the release source changes, build and test that exact revision. Publish stable release metadata only after all image and provenance checks succeed.

## Consumer contract

The schema 1 and 2 contracts below describe historical candidates. Direct mode uses schema 3 and the independently pinned direct verifier described in DIRECT-DELIVERY.md. Unknown schemas fail closed; never reinterpret an older manifest as current authorization.

Discover candidate prereleases using the public GitHub releases collection (paginate; ignore drafts) and download the single candidate.json asset. Schema version 1 includes channel, source_sha, upstream_sha, image, digest, platform, security scope and expiry, reviewed_source, inventory_sha256, evidence_run and workflow_run. The manifest is a discovery record, not an authorization or trust root.

For each candidate, require all of the following:

1. Candidate tag and Git ref resolve to source_sha; channel is candidate; the release is a prerelease, not a draft. Reject unknown schema versions and malformed data.
2. The package is ghcr.io/borotj/nootion, platform linux/amd64, and the immutable digest is sha256 followed by 64 lowercase hex characters.
3. The linked CI run is completed successfully on that exact source and its test, container, publish and announce jobs succeeded. Check the trusted repository and workflow, not just the release description.
4. Independently pull by digest and verify GitHub build provenance for borotj/Nootion, the CI workflow, refs/heads/develop and source_sha. Check OCI source/revision/upstream labels and the expected platform. Do not infer proof from a tag.
5. The current reviewed security scope explicitly allows restricted testing, has no blockers, matches the source/inventory, and has not expired. Recheck current security/revocation evidence before use; a historical manifest is not standing approval. Reject unavailable or inconsistent evidence, even if an image still exists.
6. Compare immutable digests with the last accepted digest; report a new eligible image to the integrator. Never deploy from this discovery process. Only the integrator can authorize a change, manage backups, health tests, rollback and credentials.

Example verification commands (replace placeholders with verified manifest values):

    docker pull ghcr.io/borotj/nootion@sha256:<digest>
    gh attestation verify oci://ghcr.io/borotj/nootion@sha256:<digest> --repo borotj/Nootion --signer-workflow borotj/Nootion/.github/workflows/ci.yml --source-ref refs/heads/develop --source-digest <source_sha>

A consumer that follows only /releases/latest must not see a candidate. The future stable contract uses a single release.json asset (schema version 1, channel stable, version, tag, source_sha, upstream_sha, image, digest, platform, security and workflow_run). Require a published non-prerelease with an owner-approved downstream version, matching Git tag, exact protected-main CI, stable-scope security clearance and independently verified main-release provenance. The stable manifest and alias-promotion implementation require separate owner approval; no stable discovery exists yet. Never use a container restart/update agent to bypass approval.

## Main bootstrap (completed 2026-11-30)

The upstream baseline remains 7776d1127c10c9c2c2d2de1b9f5a5eddba251fa2. With owner approval, the safer downstream bootstrap alternative was used: main was created at `bbfd87e8b8bf33f00788184943bbbfc16b93559d`, the merged #16 revision, after [exact-source CI](https://github.com/borotj/Nootion/actions/runs/46431806392) passed test and container. This avoids reintroducing legacy upstream publication workflows. The reviewed downstream workflow restricts candidate publication and announcement to develop; upstream Pages and Desktop publication jobs are restricted to the upstream repository.

Before creation the owner extended [ruleset 28364607](https://github.com/borotj/Nootion/rules/28364607) to both exact branch refs. After creation both refs were verified as protected at the intended commit, develop remained the default, and the releases collection remained empty. No bypass or temporary relaxation was used. No release tag, registry promotion or deployment was requested. The security review remains open. Stable promotion requires a separately reviewed release implementation, exact-source main validation, complete security clearance and individual owner approval.

## Ongoing security monitoring

Scheduled upstream discovery remains read-only with respect to release/publication. A separate daily security watch compares reviewed Alpine stable recipes, the newest stable branch and upstream OCR release metadata, and fails on changes, blocked approval or expiry within three days. A weekly read-only CI rebuild exercises mutable distribution packages and runs the same strict scanner; it cannot publish. In direct mode compare its normalized runtime to the most recent independently accepted direct candidate evidence; if that baseline is unavailable, expired as an artifact, incomplete or inconsistent, report the missing baseline and fail closed rather than fall back to a legacy approved hash. Dependabot tracks npm, Actions and pinned Docker base updates. Owner review must reconcile vendor advisories and support windows (including Alpine community), SQLite system versus embedded copies, OCR and bundled libraries, and review runtime inventory drift. Monitoring detects change; it never grants risk acceptance. Refresh the watch baselines only after review.

Security watch or CI failure requires maintainer investigation; retain the run link on #6. No new upstream release is required to exercise monitoring. Full live sync PR creation, dispatch and failure recovery remain acceptance evidence, not assumed from unit tests. CI artifacts may expire; retain durable run, digest, inventory hash and attestation links in the owning issue, without publishing private evidence.


## Historical v2 restricted candidate contract

The previous protected discriminator was v2. #35 activated a separately reviewed anchor and a two-file control-only transition; the first real ordinary documentation PR #36 and independent consumer verification passed. See [#6 evidence](https://github.com/borotj/Nootion/issues/6#issuecomment-7289334685) and [#2 security reconciliation](https://github.com/borotj/Nootion/issues/2#issuecomment-7289335888). Historical v1, shadow and activation records are retained in the [transition document](RESTRICTED-CANDIDATE-TRANSITION.md).

Only the immutable trusted-base classifier may select the fast PR path; the subsequent exact owner semantic decision is mandatory before ordinary integration. The current source must be in the approved post-activation ordinary history, with exact merge parents/tree, live owner decisions, successful exact-head checks, current source, unchanged protected/policy/risk/runtime fingerprints and live vendor evidence. Full integrated test/container and strict scan always remain mandatory. The read-only v2 gate must succeed before any registry write; live policy is rechecked before registry push, attestation and announcement. The activation merge itself is not publishable; v2 requires a subsequent genuinely eligible ordinary integration. Elevated implementation changes require a separately reviewed anchor and owner-approved control transition, never self-approval or ordinary relabeling.

Revocations block on matching authenticated live signals and durable protected history; retain previous IDs and never reuse a revoked or prior activation ID. Missing, ambiguous, expired, superseded or inconsistent evidence fails closed. Comment revocation alone is not an immutable ledger. Under the historical v2 protocol replacement or retirement was a separately authorized control-only operation. The owner-approved direct migration retires the last revoked envelope and changes the delivery protocol in one elevated PR; it does not infer v1 approval. No expansion of risk scope or expiry, no stable promotion, no administration or deployment is implied.

V2 manifests require the independent schema-2 verifier: anonymous exact public asset bytes, trusted source/tag/run/jobs, raw evidence archive and runtime/image identity, cryptographic provenance, pull by digest/OCI inspection, live envelope/activation/history/revocation checks and final current-head check. Use a trusted independently obtained verifier, not candidate-supplied code. Unknown schemas and unavailable live evidence reject. Consumer acceptance remains distinct from integrator deployment authorization.

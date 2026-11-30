# Downstream release policy

## Baseline and branches

See [baseline.json](baseline.json) for the immutable upstream stable revision and initial develop base.
At bootstrap the fork had only develop, one commit ahead of stable. Preserve that history.
Develop is the integration branch. Feature/fix/sync PRs target develop. Proposed main is the stable release
branch, initialized at the recorded upstream stable commit after owner approval and protection setup.
Release and hotfix PRs target main; merge with history intact and merge back into develop via PR.
Do not create main from a mutable upstream ref or pretend it already exists.

Use distinct downstream release identifiers, e.g. 4.3.1-downstream.1, and tags downstream-v4.3.1-1
only after the owner approves the stable release procedure. Keep upstream tags and version metadata intact.
Candidate images are identified by full downstream commit SHA, never by latest, and consumers must use
the verified registry digest rather than rely on a mutable tag. No upstream registry writes.

## Candidate delivery

CI must validate typecheck, lint, translations, production dependency audit, all upstream tests (including
native MCP/OAuth), build, container health and image vulnerability checks. No skipped or failed check counts
as success. PR execution is read-only and never publishes. An owner push to protected develop automatically publishes an eligible restricted candidate from the same tested, built and scanned image. An explicit owner dispatch (`purpose=publish`, matching `expected_sha`) remains a retry path, with the same checks. Stable releases remain manually authorized. The initial candidate targets linux/amd64; arm64 is not certified by this foundation.
Do not publish Desktop installers, request upstream signing, deploy Pages or deploy any environment.

Record the exact source SHA, upstream stable base, image digest, workflow run and provenance.
Retain the runtime package inventory and machine-readable security scan; review upstream advisories for native
libraries and document scanner coverage gaps, distro support (including community repositories) and unresolved
findings. A green scanner alone is not security approval. No candidate publication while a known security
review blocker remains. Publication fails closed unless [security-review.json](security-review.json) records approved status and no blockers, after a reviewed owner-authorized change. A restricted test approval additionally requires its expiry, reviewed source and exact runtime inventory to match; it is not general security clearance. The review binds the upstream revision and an ancestor source commit. Only MCP reference documentation and the two security review records may differ from that commit; any application, test, dependency, build, workflow or other path change requires renewed source review through a PR. An ineligible push still runs validation but cannot upload or publish a candidate. Inventory mismatch or scan failure blocks publication. See [security review](SECURITY-REVIEW.md). Refresh the pinned base through a reviewed
change; package repositories are mutable, so record the exact built image and package versions.
Prefer supported distribution packages and upstream fixes; do not maintain a custom OCR build or mix stable
and edge repositories without an independently reviewed architecture change. Issue #6 owns ongoing upstream
and distribution security update monitoring.
Include the license in the image and point OCI source/revision labels at the public corresponding source.
For any future network deployment ensure users can obtain that modified source (AGPL section 13).
Do not claim a public package until its visibility and digest have actually been verified.

## Administration gate

Before merge, owner must enable fork Actions if needed, require the CI test and container checks on develop
and future main, prevent direct/force pushes and require review. At bootstrap branch listing showed develop
unprotected, rulesets empty and the protection endpoint returned 403. The integration cannot administer
these settings. Before publication, verify GHCR package visibility and review the candidate workflow permissions.
A first GHCR package can be private; the owner may need to make it public. Never add personal registry tokens
or deployment credentials. The owner authorizes the restricted candidate policy and any renewed risk acceptance; stable releases require explicit individual authorization. Issue #6 owns automated synchronization and candidate publication.

## Upstream synchronization

The upstream synchronization workflow detects stable release tags from the upstream releases API and resolves the tag to a commit. It serializes attempts, creates or reuses `sync/upstream-vX.Y.Z`, opens one PR to develop and dispatches read-only exact-SHA validation once per candidate revision, independently of any approval-required PR workflow. The repository token cannot trigger ordinary push CI; workflow_dispatch is the documented exception. A moved tag, history divergence, stale candidate branch, conflict, protected-path change, failed CI or permission error stops the attempt and reports an actionable issue. It never merges or publishes. GitHub's repository setting allowing Actions to create pull requests must be enabled for unattended PR creation; the workflow uses only its repository-scoped token, including actions:write for validation dispatch. No personal token or deployment credentials are used. CI also exercises real upstream release/tag discovery with read-only permissions.

Every new upstream candidate resets independent security approval, retaining previous blockers. A maintainer reviews the actual package inventory, vendor advisories, upstream changes and any redundant downstream patch before approving a merge or publication. The post-merge CI and restricted candidate gate still apply. The scheduled synchronization workflow cannot merge or publish; only eligible owner integration pushes or explicit publication retries can publish. Use the GitHub Actions workflow's manual dispatch on develop to retry after a permission or discovery failure; fix an existing candidate on its own branch after review rather than recreating or force-pushing it. Registry publication/recovery must be verified separately, without weakening security gates.

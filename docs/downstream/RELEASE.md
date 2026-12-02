# Downstream release policy

## Baseline and branches

See [baseline.json](baseline.json) for the immutable upstream stable revision and initial develop base.
At bootstrap the fork had only develop, one commit ahead of stable. Preserve that history.
Develop is the integration branch. Feature/fix/sync PRs target develop. Main is the protected stable release branch, initialized at the reviewed downstream commit recorded below.
Release and hotfix PRs target main; merge with history intact and merge back into develop via PR.
A branch bootstrap is not a stable release or security clearance.

Use distinct downstream release identifiers, e.g. 4.3.1-downstream.1, and tags downstream-v4.3.1-1
only after the owner approves the stable release procedure. Keep upstream tags and version metadata intact.
Candidate images are identified by full downstream commit SHA. The develop alias is convenient for manual integration, never a trust anchor; verify and pin the digest for reproducibility. No upstream registry writes. Keep develop as the default branch so scheduled monitoring runs against downstream workflows.

## Native candidate delivery (#67)

Activation requires the exact owner-approved transition merge under the [immutable Schema 3 contract](https://github.com/borotj/Nootion/blob/937e6fcdd929817df98fcabbe89d6ee3d4de013e/docs/downstream/DIRECT-DELIVERY.md). Use its old-base preflight generator/checker for that merge, not code from the PR under review. Until then full elevated strict checks, existing scope and expiry (2026-12-14T00:00:00Z) remain authoritative. Review the exact base/head/tree and CI attempt; verify actual parents/tree after merge. A policy that has not been authorized and merged cannot certify itself. No registry writes follow merely from this transition merge.

After activation, one independently reviewed, exact owner-authorized protected PR merge authorizes ordinary compliant delivery. Required PR checks remain read-only, no publication credentials. On protected develop, full exact integrated tests/typecheck/lint/i18n/build/native persistence, production audit and host OCR/PDF must succeed. Build the amd64 container once using pinned official Docker actions; on the same runner perform health, PDF/OCR, nonroot, runtime inventory, full image scan, native risk gate and installed vendor review. Push exactly that tested local image (no rebuild or archive transfer). Bind the Docker push root to the registry and verify its tested local identity, whether the runner uses a classic config ID or containerd manifest ID; on reuse pull the exact attested root. Refresh the mutable vendor installation stage rather than trusting a cached APK upgrade. Bind native GitHub SLSA build provenance to the observed GHCR root digest and actual source/workflow. Separate read-only verification of root/platform/config, public registry access, source/subject provenance and exact successful job/report evidence is required before the channel writer moves develop. Verify the copy would preserve the root, and verify actual root/platform/config again after writing. Preserve complete native audit and Trivy JSON, package/runtime evidence, policy disposition and CI run/attempt in GitHub Actions artifacts (requested 90 days; actual repository/organization maximum and artifact availability apply). Retain concise issue links, digest, provenance and security disposition; GitHub Releases and custom candidate.json are not acceptance dependencies.

Only native CI's protected develop delivery/channel jobs may write GHCR. Serialize all native develop push/bootstrap/retry writers with one workflow concurrency group; do not cancel running publication. Queued runs may be superseded, ordering is not assumed. Check current protected head at write boundaries and verify the previously accepted channel's attested source is an ancestor (or same SHA). Fail closed on stale/divergent source, failed/skipped required work, missing/mismatched evidence, unknown registry results or external interference. This is not a distributed transaction against out-of-band registry administration. Keep branch-specific protection and the existing downstream-candidate environment; no new secret, PAT, deployment credential, automatic merge, release or runtime update.

| Channel | GHCR tag | Meaning |
| --- | --- | --- |
| Candidate | develop-<full 40-character source SHA> | Immutable by policy, linux/amd64 |
| Integration | develop | Latest fully validated restricted candidate; digest must be verified |
| Stable | Reserved pending separate reviewed procedure | No automatic latest or version publication |

Only explicit unambiguous absence permits initial exact-tag push. Existing exact tags are never overwritten, deleted or rebuilt for repair. Reuse an existing digest only after verifying its original native attestation, source/workflow, successful original test/delivery jobs and retained native evidence, then freshly scan/test that exact pulled image. No new build attestation for a reused image. Otherwise stop, including missing provenance after a partial push. No automatic channel bootstrap if the established alias is missing. A partial advance without successful verification/channel jobs requires reconciliation, not silent acceptance. Legacy sha-* tags and releases remain untouched.

### First native initialization

The initial integrated transition push runs full read-only validation when no native tags exist; it cannot publish. Independently review that integration and obtain separate owner approval for its exact SHA. Only owner-triggered native workflow_dispatch on current protected develop with purpose=bootstrap and expected_sha=<exact full transition source> may initialize the empty channel. The source must be the owner-merged transition from the old policy, no existing native exact tag or alias. No additional integration before initialization. After the first successful channel verification, ordinary eligible develop pushes publish automatically. Manual retry is owner-only on current exact develop with an initialized channel, using purpose=retry and expected_sha. Missing channel after initialization, conflicting exact tag or partial bootstrap needs explicit reconciliation. Connector dispatch may require the owner's GitHub Actions UI; do not invent alternate routes.

#64's original partial publication from 937e6fcdd929817df98fcabbe89d6ee3d4de013e at sha256:13c8ac57263cdb830278bdbaf32c2a6c6fd14159cc005df27da528d86a11d6e0 remains historical and unaccepted. Preserve both failed announcement attempts, release, manifest, attestation and original evidence; no reconstruction, overwrite or recovery in parallel. The first independently accepted native successor contains the merged #64 functionality. Separate integrator deployment authority, migration/recovery qualification and Q5/live MCP acceptance remain required before closing #64 or activating #42. #67 can remain open for the next genuinely authorized ordinary automatic publication witness.

## Administration and stable branch

Preserve main and develop rulesets (28364607 and 28417305), exact PR review and owner decisions. Main is test-only and retains strict security checks without inheriting historical restricted-test expiry; no stable/latest, installer or Pages deployment. Verify public GHCR visibility and workflow permissions; do not add credentials. Stable publication requires separate owner-approved implementation, complete security clearance, protected main PR, exact revision CI and verified provenance. Preserve exact corresponding AGPL-3.0 source and attribution in the public repository and image.

## Upstream synchronization and monitoring

Keep the existing scheduled/manual stable discovery, immutable upstream revision, serialized sync candidate PR, protected-path/conflict/stale branch checks and read-only exact-SHA workflow_dispatch (purpose=validate, expected_sha). It cannot merge or publish. Actions must be allowed to create PRs; repository token actions:write is used only for validation dispatch. Upstream changes reset security review status and require review of runtime/advisories/compatibility before eligible publication. When relevant package/runtime/vendor evidence changes, use the same PR's exact read-only reports for a scoped reviewed update of the security record; no per-image reapproval for unchanged risk evidence. Prefer supported upstream/vendor fixes, no custom OCR build or stable/edge mixing. Watch installed origins, Alpine recipes/support, OCR releases, CISA KEV and complete audit/scan reports. Scheduled CI compares current normalized runtime with the last successfully verified native channel's retained evidence. Missing or expired evidence and relevant changes fail closed and require review, never historical fallback. See SECURITY-REVIEW.md.

## Consumer verification

Use standard tooling against the exact registry digest, never just the alias or a GitHub Release:

    gh attestation verify oci://ghcr.io/borotj/nootion@sha256:<digest> --repo borotj/Nootion --signer-workflow borotj/Nootion/.github/workflows/ci.yml --source-ref refs/heads/develop --source-digest <full-sha> --deny-self-hosted-runners --predicate-type https://slsa.dev/provenance/v1
    docker buildx imagetools inspect ghcr.io/borotj/nootion@sha256:<digest>

Verify root/platform/config, exact source and original run/attempt, successful verification/channel jobs and security disposition. External integrators own optional manual channel use, digest pinning, backups, operational migration, deployment and rollback. No implied authority or stable clearance.

Historical contracts, revocations and approvals remain preserved in Git history and issues #2/#6; the legacy control files and [transition history](RESTRICTED-CANDIDATE-TRANSITION.md) are inert evidence after #67 activation.

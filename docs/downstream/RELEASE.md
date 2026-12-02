# Downstream release policy

[baseline.json](baseline.json) records the immutable upstream stable revision. Develop is the protected integration/default branch; main remains protected and test-only. Feature/fix/sync PRs target develop; release/hotfix PRs target main only under a separately approved stable procedure. Keep upstream version metadata and attribution. No automatic stable/latest publication or upstream registry writes.

## Native delivery

One independently reviewed, exact owner-authorized, history-preserving PR merge authorizes ordinary compliant delivery. Preserve rulesets 28417305 (develop: strict pr-gate, merge commits) and 28364607 (main: strict test/container), PR-only changes, no force push/deletion or bypass. PRs run all five transition checks: pr-classify verifies exact base/head and active policy; pr-fast-shadow handles lint/typecheck/i18n/build/browser persistence; test handles regression, audit and host PDF/OCR; container handles image health/PDF/OCR/nonroot/runtime and scan; pr-gate requires exact successful results. Main retains strict security checks. No publication credentials in PR/schedule/sync jobs.

On protected develop, exact integrated validation must pass. Build linux/amd64 once using pinned official Docker actions, refreshing vendor APK installation even with a warm cache. Test and scan that same local image under the [security policy](SECURITY-REVIEW.md); push only after success, never rebuild or transfer an archive. Bind the actual registry root to the pushed/tested identity (config or manifest ID, depending on Docker store). Attest the root using native GitHub SLSA build provenance. An independent read-only job verifies source, subject, root/platform/config, public access, original successful build/test jobs and fresh complete audit/scan evidence. Only then advance the channel, verifying root bytes before and after the copy.

| Tag | Contract |
| --- | --- |
| `develop-<full source SHA>` | Immutable by policy; never overwrite or delete to repair |
| `develop` | Moving alias to the fully validated digest; not a provenance anchor |

Use one non-cancelling native concurrency group for all develop writers. Check current protected head at write boundaries, attested previous-channel source ancestry and equality with its immutable tag. Queue order is not authority. Fail on stale/divergent source, failed checks, invalid/ambiguous evidence or registry conflict. Only the protected delivery/channel jobs may write GHCR; external registry administration is outside the serialization guarantee. Keep the existing downstream-candidate environment; verify its settings allow ordinary delivery without recurring approval before activation. No new secrets or credentials.

Store complete current audit, Trivy, runtime and vendor reports and policy disposition in native Actions artifacts (requested 90 days; actual retention bounded). Record concise digest, source, provenance and run/attempt links. Prior-channel ordering uses trusted native provenance and immutable identity, not expired ZIPs. Use historical acceptance evidence when available; a verified GitHub not-found for an already-listed historical attempt/job is unavailable, not acceptance. Reject outages, malformed or conflicting evidence and known incomplete states; exact-current reuse still requires original successful build/test metadata. No custom archive, announcement or renewal protocol.

## Transition and retry

The [immutable Schema 3 contract](https://github.com/borotj/Nootion/blob/937e6fcdd929817df98fcabbe89d6ee3d4de013e/docs/downstream/DIRECT-DELIVERY.md) governs #67's exact transition merge: old-base preflight, five strict checks including the immutable base semantic classifier and its test (transition only), separate authenticated owner approval, expiry 2026-12-14T00:00:00Z until activation, exact reviewed tree and ordered parents. No self-authorization. Historical control records, revocations and contracts remain at that revision and in issues #2/#6; they are not active after approved integration.

The first transition push validates read-only. After independent integration review and separate exact-source owner approval, dispatch CI on current protected develop with purpose=bootstrap and expected_sha=<full transition SHA>. No further integration before first acceptance. Initial absence must be unambiguous. After verified initialization, ordinary eligible merges publish automatically.

For a partial publication use a **fresh** owner dispatch on the exact current develop SHA (purpose=retry, or bootstrap for the initial transition). An existing exact tag must have trusted original native provenance and successful original test/delivery jobs. Pull and freshly qualify that digest, finish a known incomplete first channel movement or confirm an already identical alias. If an exact first tag exists but channel history is unavailable, reconcile rather than assume initialization never happened. Never rebuild, overwrite or issue new build provenance for reused content. A non-transition missing alias, deleted established alias, missing original proof, conflicting identity or uncertain registry response requires reconciliation. Blind failed-job reruns are unsupported; they may inherit old jobs and artifacts. No implicit first-publication authorization.

#64's [historical partial publication](https://github.com/borotj/Nootion/issues/6#issuecomment-7340588151) and [failed retry](https://github.com/borotj/Nootion/issues/6#issuecomment-7340721436) remain unaccepted and unchanged. The verified native successor enables independent integrator Q5/live acceptance under [receipt lifecycle](RECEIPT-LIFECYCLE.md); #42 remains gated on complete #64 acceptance. #67 may remain open for the next genuine ordinary automatic delivery witness; no artificial PR or closure dependency.

## Synchronization and monitoring

Keep the existing stable upstream discovery, immutable revision, serialized sync PR and conflict/protected-path checks. The repository token may dispatch read-only CI (purpose=validate, expected_sha) for the exact sync branch; it cannot merge or publish. Actions must be allowed to create PRs. Upstream changes reset security review; review compatibility and runtime/advisories in the same PR. No new deployment credentials or custom build.

Daily vendor watch and weekly CI scan remain distinct. Fresh current-source scan/runtime/vendor evidence is compared with the reviewed security baseline; prior-channel provenance and available historical acceptance are checked separately. Missing historical reports are not a failed fresh scan or proof of historical acceptance. Changed risk evidence and failed current checks require review.

## Consumer verification

Use [GHCR packages](https://github.com/borotj/Nootion/pkgs/container/nootion) and verify the exact digest, never just a tag or Release:

    gh attestation verify oci://ghcr.io/borotj/nootion@sha256:<digest> --repo borotj/Nootion --signer-workflow borotj/Nootion/.github/workflows/ci.yml --source-ref refs/heads/develop --source-digest <full-sha> --deny-self-hosted-runners --predicate-type https://slsa.dev/provenance/v1
    docker buildx imagetools inspect ghcr.io/borotj/nootion@sha256:<digest>

Verify root/platform/config, source and available run/attempt, verification/channel and security disposition evidence. Do not claim a historical pass when reports are unavailable. Integrators own optional manual channel use, digest pinning, backups, migration, deployment and rollback. Restricted testing only; no stable or production clearance.

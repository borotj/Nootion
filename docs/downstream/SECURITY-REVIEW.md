# Container security review — 2026-11-30

Owner: issue #2. Status: **owner-approved restricted test renewal, subject to exact-source CI and publication gates; not general security clearance**.

## Verified evidence

| Source revision | CI | OS/runtime | HIGH | CRITICAL | Result |
| --- | --- | --- | ---: | ---: | --- |
| d02a5c0aeb6bd5faa69a300b6da4d5564b977784 | [46336312934](https://github.com/borotj/Nootion/actions/runs/46336312934) | Debian 12 | 147 | 4 | scan blocked |
| d621d7074bf27fd5d8f128d126fe04b776b3b6ad | [46337292252](https://github.com/borotj/Nootion/actions/runs/46337292252) | Debian 13 | 89 | 1 | scan blocked |
| d08ec1f44e1cb704cf06377423d12661d9db3f81 | [46337747191](https://github.com/borotj/Nootion/actions/runs/46337747191) | Alpine 3.24.4 | 0 | 0 | CI passed; independent security review open |

Alpine build and health passed; 76 server test files (490 tests), 13 web test files (81 tests), including four attachment-search tests on the CI host. Runtime tool/language/non-root checks passed. Trivy detected Alpine and 68 OS packages; it warned that the OS version was not on its EOL list. This is not evidence of universal advisory coverage or unsupported status.

The visible Debian 13 text log yielded 82 package/advisory rows and 37 distinct CVE IDs against 90 reported findings. Do not claim complete reconciliation. The subsequent Alpine run retained JSON and a full runtime inventory (see below). No CVE exclusions or risk acceptances have been introduced.

## Verified artifact — 2edc56b

[CI 46338496909](https://github.com/borotj/Nootion/actions/runs/46338496909) passed all tests including isolated PDF and OCR fixtures. The [security-evidence artifact](https://github.com/borotj/Nootion/actions/runs/46338496909/artifacts/15341247948) was downloaded, inspected, and verified against SHA-256 `823fadb5ff7857190442019e73ca7b9ec7f5fad9ed21c6c1bba7b5ba0e2cc1b2`. JSON reports two result types (alpine, node-pkg) with zero findings. Image ID `sha256:fa0dfd747ceb2105e1dae1dcea149cf88e2ea91a95647a3952df98052f9d31b9`. Runtime inventory confirms Alpine 3.24.4, Node 26.13.1, OpenSSL 3.5.9, system SQLite 3.53.4-r0, and better-sqlite3 embedded SQLite 3.54.1 (FTS5 enabled; session extension not listed). libxml2 is not an installed APK; bundled copy status is not established.

## Owner architecture decision — vendor packages first

On 2026-11-30 the owner selected the standard Alpine stable Tesseract packages rather than a downstream source build. The source-build experiment at `f88ccac984d07bb64bf1408be357fbdb0c0b9e52` is superseded; its CI was queued when this decision was implemented. Restore the Dockerfile from the successfully tested `2edc56b4a054e8cc88ed4523cfa8b184a96894fc` revision. Keep the pinned base, runtime functional checks, inventory, JSON scan and fail-closed publication gate. Verify package ownership and record actual executable/model hashes; do not require a fixed OCR version in ordinary functional checks.

Tesseract 5.5.4 is available in Alpine edge, not in the tested stable package inventory. [Upstream release](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.4) and [upstream advisories](https://github.com/tesseract-ocr/tesseract/security/advisories) document security fixes. Follow the supported stable vendor package updates instead of mixing repositories or owning a custom build. Some advisories involve model files, which are supplied by the image; others involve document/image inputs. Review each advisory and vendor patch status rather than treating authentication or trusted models as universal mitigation. The owner decision is about implementation and maintenance, not blanket risk acceptance or publication authority. Any residual exception requires individual evidence, expiry, and explicit approval. Issue #6 should incorporate upstream and distro security/package monitoring, including community support windows and base digest refresh.

[SQLite upstream CVE list](https://www.sqlite.org/cves.html) records CVE-2026-119373, CVE-2026-119374 and CVE-2026-119379 as fixed in 3.54.0. The embedded SQLite 3.54.1 meets that version threshold; system SQLite 3.53.4-r0 still requires vendor patch and dependency/reachability review. Do not treat these two copies as interchangeable. Remaining advisory families and the post-5.5.4 OCR advisories are open.

A fail-closed publication check now reads `security-review.json`; PR verification remains read-only and may succeed while independent review is open. Closing this gate requires reviewed evidence and owner approval through a PR, not merely a green scan.

## Independent advisory reconciliation

| Family | Evidence and disposition |
| --- | --- |
| libxml2 | [Debian CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653) confirms the Debian version affected and a newer fixed branch. Its severity assessment differs from Trivy. Alpine installation log did not list libxml2; verify complete inventory and bundled copies before marking absent. |
| Tesseract | Alpine installed 5.5.2-r0. [Upstream 5.5.4 release](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.4) includes security fixes; [upstream advisories](https://github.com/tesseract-ocr/tesseract/security/advisories) also include subsequent findings. [Debian tracker](https://security-tracker.debian.org/tracker/source-package/tesseract) and [Alpine package index](https://pkgs.alpinelinux.org/packages?name=tesseract-ocr) support further verification. Version alone is not a complete patch or applicability assessment. Open; no exemption. |
| util-linux | Multiple binary-package findings in the Debian baseline; [Debian tracker](https://security-tracker.debian.org/tracker/source-package/util-linux). Alpine installed libblkid/libmount 2.42.3-r1. Verify binary inventory and vendor patch status, not source-package counts alone. Open. |
| SQLite | Alpine installed sqlite-libs 3.53.4-r0; [Debian tracker](https://security-tracker.debian.org/tracker/source-package/sqlite3) includes findings fixed in newer versions. Separately query better-sqlite3's actual embedded SQLite version and compile options; package scanner alone cannot settle applicability. Open. |
| TIFF and OpenSSL | Alpine installed tiff 4.7.2-r0 and upgraded libssl/libcrypto to 3.5.9-r1. Review [TIFF](https://security-tracker.debian.org/tracker/source-package/tiff) and [OpenSSL](https://security-tracker.debian.org/tracker/source-package/openssl) advisories and vendor patches before accepting. Open. |
| Remaining families | Reconcile against full inventory and machine-readable results, including native/bundled libraries. Open. |

Trivy's [documented OS vendor advisory selection](https://trivy.dev/docs/latest/guide/scanner/vulnerability/) means a distro change can change coverage. Alpine [release policy](https://www.alpinelinux.org/releases/) distinguishes main from community support; track the latter for OCR dependencies. Do not mix edge repositories into stable or compile untracked third-party binaries merely to obtain a green scan.

## Closure criteria

- Record exact tested revision, base digest, package inventory, JSON scan and end-to-end runtime fixture checks.
- Reconcile every relevant advisory by package/version, vendor patch status and applicable functionality; use private security reporting for any product-specific vulnerability details.
- No blanket ignore-unfixed, severity relaxation, or unsupported false-positive claims.
- Prefer supported vendor fixes; any proposed exception requires individual evidence, expiry and explicit owner approval under governance.
- No publication or deployment while unresolved security blockers remain. Review branch protection and release authorization separately.

## Restricted first candidate — owner decision, 2026-11-30

The owner approved retaining vendor packages and accepting the documented residual risk for the first restricted test candidate. Approval expires **2026-12-14 00:00 UTC** or when the reviewed source or runtime inventory changes, whichever comes first. It does not authorize deployment, internet exposure or unrestricted third-party uploads. The date is a conservative review deadline, not a prediction of vendor patch availability.

Evidence: [integrated CI 46348839549](https://github.com/borotj/Nootion/actions/runs/46348839549), source `84e95601d6eb12909038720c9953cee057bedd8f`, [artifact 15345094775](https://github.com/borotj/Nootion/actions/runs/46348839549/artifacts/15345094775), SHA-256 `543b588056c2f0367be3a51a1d0fe71f198e56c81a282289361188e60c948499`. Both Alpine and node-pkg results have zero HIGH/CRITICAL findings. The 68-package sorted APK inventory hash is recorded in security-review.json, alongside Node, OpenSSL and embedded SQLite versions. This is not a registry digest.

| Residual risk | Evidence and limited disposition |
| --- | --- |
| Tesseract 5.5.2-r0 | [5.5.3–5.5.5 upstream releases](https://github.com/tesseract-ocr/tesseract/releases) describe fixes involving models and images. Alpine stable recipe remains 5.5.2-r0 at alpinelinux/aports@f78788228441bcbc80f3ed732bb25f4859460eeb. Models are vendor-packaged; document processing still exposes image parsers. Trusted inputs and trusted uploaders only; not a claim of non-exploitability. |
| SQLite system 3.53.4-r0 | [SQLite advisory list](https://www.sqlite.org/cves.html) records the three previously identified issues as fixed in 3.54.0. Embedded 3.54.1 meets that threshold. Stable system recipe remains 3.53.4-r0; its complete reachability is unresolved. No untrusted database imports. |
| Native-library coverage | Full APK inventory inspected; libxml2 is not an installed APK, but bundled-library absence is not established. Scanner coverage and exhaustive advisory reconciliation remain incomplete. Owner accepts this uncertainty only for restricted testing; no additional known vulnerability is pre-approved or suppressed. |

Keep the existing strict scan, authenticated access, vendor packages and source availability. Use network restriction, trusted users and trusted input files for testing. Before expiry, or earlier when fixes become available, review and rebuild; never reuse this approval for a new upstream release. A published digest is immutable and does not receive patches by itself. The expiry blocks subsequent publication, not execution of an already downloaded image. The owner must explicitly dispatch publication for the reviewed revision.

## Restricted candidate renewal and automatic publication — owner decision, 2026-11-30

The owner renewed the restricted approval for the MCP portability fix (#13, #14) and authorized automatic publication of eligible integration candidates (#6). The expiry and accepted residual risks are unchanged. The new source gate permits only the documented non-runtime review/reference paths to differ from the reviewed delivery revision; all other changes require renewed source review. No deployment, internet exposure, unrestricted production use or new risk acceptance is authorized.

Evidence: [integration CI 46408460971](https://github.com/borotj/Nootion/actions/runs/46408460971), application source `060473851da55c2f5e2653a5c87bf29e362967b1`, [security artifact 15372997930](https://github.com/borotj/Nootion/actions/runs/46408460971/artifacts/15372997930), archive SHA-256 `77b9f3a39fee42b81e5aab5835a35cd7ad4a5a9d5e0eb00412aa12ac7afa36fa`. Zero HIGH/CRITICAL findings in both scanner result types; exact APK and runtime versions match the previous approval. The delivery-policy-only revision is bound in security-review.json; the complete CI, inventory check and strict scan must pass again before its image is published. The earlier approval and manual-dispatch instructions above are historical. See RELEASE.md for the current gate.

## Release-governance review — 2026-11-30

The [Alpine stable recipes](https://github.com/alpinelinux/aports/tree/3.24-stable) still identify Tesseract 5.5.2-r0 and SQLite 3.53.4-r0 (exact recipe blob IDs in security-watch.json). Upstream OCR is [5.5.5](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.5). [Alpine support policy](https://www.alpinelinux.org/releases/) lists 3.24.4 and currently supports main and community; community support normally ends at the next stable release, not the main EOL date.

The [SQLite upstream CVE table](https://www.sqlite.org/cves.html) lists CVE-2026-119371 through 119379 and 119591 as fixed in 3.54.0. The embedded 3.54.1 meets that threshold, but the system 3.53.4-r0 recipe enables FTS, R-Tree and session capabilities and does not establish backports for this family. This broadens the advisory reconciliation required before renewed approval; it does not demonstrate application exploitability. Verify actual package patches, runtime dependencies and reachable interfaces privately before disposition. Do not silently extend the previous restricted risk acceptance.

The release-governance change itself is outside the prior reviewed source allowlist. Publication approval must be renewed after exact-source CI and a new owner-authorized review. Previously published digests remain historical evidence, not standing deployment permission.


## Restricted candidate renewal — owner decision, 2026-11-30

**Approved by the owner for restricted testing only.** This evidence supplements the historical decisions above. Approval applies to the exact reviewed source and inventory, subject to the existing CI and publication gates. Refs #2, #6 and #17; this review does not authorize deployment, stable publication or a new release policy.

### Exact evidence and scope

- Reviewed integration source: `81258dac1a767d247c494b5e87ca5170f688c115`, upstream v4.3.1 / `7776d1127c10c9c2c2d2de1b9f5a5eddba251fa2`.
- [Post-merge CI 46441844099](https://github.com/borotj/Nootion/actions/runs/46441844099): test and container passed; publication and announcement skipped as required.
- [Artifact 15390496518](https://github.com/borotj/Nootion/actions/runs/46441844099/artifacts/15390496518), independently downloaded and checked against ZIP SHA-256 `7347f59f1dba66f9f482f2a5392312b3b76ed7ee8f0008b3486a9088abeefe4e`. Image identifier recorded by CI: `sha256:8e44eb06258b046d2723f4c128adfc08081639dbbe125f7c4ed642838977260b`; this is **not** a verified registry digest.
- Both Trivy result types (alpine and node-pkg) have zero HIGH/CRITICAL findings. Compared downloaded artifacts 15372997930 (approved evidence, SHA-256 `77b9f3a39fee42b81e5aab5835a35cd7ad4a5a9d5e0eb00412aa12ac7afa36fa`) and 15375109811 (previously published candidate, SHA-256 `970cc35873105ce2924222df82d3f650c9f6e1bb9b69a210c34e776b8c53fee1`).
- All three inventories have 68 APKs. Only apk-tools and libapk change from 3.0.9-r0 to 3.0.11-r0. Approved exact sorted APK inventory SHA-256: `fb2abf106c6be66c1b6689693c20b313bedfc6bc21134408953ffc65a800be25`. Node v26.13.1, Node OpenSSL 3.5.9, embedded SQLite 3.54.1 and the Tesseract executable and English/French model hashes match previous evidence.
- Source comparison from the former reviewed source `0cd89002e30665b2f2ed783968e810fb897777f2` includes release/discovery governance (#16/#19) and native linked views (#22). No Dockerfile, lockfile, dependency or migration change. The release workflow retains exact-source, owner/event, approval/expiry/inventory, scan and attestation checks; publishing and announcement jobs have separate scoped write permissions. Registry verification rejects tag/image mismatches; announcement verifies provenance and requires a complete immutable-by-policy manifest before public discovery. [Authorization-boundary review of #22](https://github.com/borotj/Nootion/pull/22#issuecomment-7281723249) and exact-head test/container CI are retained. The test suite checks scoped roles, read-only tokens, ownership, stale placement, live collaboration and native rendering. This is a bounded feature/release review, not a penetration test.

### Vendor and advisory evidence

Alpine stable recipe revision [8d3917b](https://github.com/alpinelinux/aports/tree/8d3917b6fd3d6cce31fa0e6a90669ff8b6890103) was resolved on 2026-11-30. [sqlite](https://github.com/alpinelinux/aports/blob/8d3917b6fd3d6cce31fa0e6a90669ff8b6890103/main/sqlite/APKBUILD) and [tesseract-ocr](https://github.com/alpinelinux/aports/blob/8d3917b6fd3d6cce31fa0e6a90669ff8b6890103/community/tesseract-ocr/APKBUILD) remain 3.53.4-r0 and 5.5.2-r0 with the same watched recipe blobs. [apk-tools](https://github.com/alpinelinux/aports/blob/8d3917b6fd3d6cce31fa0e6a90669ff8b6890103/main/apk-tools/APKBUILD) confirms 3.0.11-r0. [Alpine support](https://www.alpinelinux.org/releases/) still lists 3.24 as main and community supported; community support needs rechecking when the next stable branch appears.

| Residual risk explicitly accepted | Evidence and restriction |
| --- | --- |
| OCR: Tesseract 5.5.2-r0 | [5.5.4](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.4) and [5.5.5](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.5) report 17 and nine advisory fixes respectively (not a deduplicated CVE count). Both model and image inputs matter; e.g. [GHSA-jrf4-mx9r-v94h](https://github.com/tesseract-ocr/tesseract/security/advisories/GHSA-jrf4-mx9r-v94h) concerns multilingual image OCR. The installed model hashes match approved evidence but do not protect against malformed images. Trusted document inputs and trusted uploaders only; packaged models only. No claim of complete backports or non-exploitability. |
| System SQLite 3.53.4-r0 | [SQLite CVE table](https://sqlite.org/cves.html) lists CVE-2026-119371 through 119379 and 119591 fixed in 3.54.0 (ten IDs); earlier restricted decision explicitly named only 119373/119374/119379. The embedded 3.54.1 meets the fixed-version threshold for this family. The system recipe enables relevant extensions and does not establish backports. [NSS](https://github.com/alpinelinux/aports/blob/8d3917b6fd3d6cce31fa0e6a90669ff8b6890103/main/nss/APKBUILD) uses system SQLite and [Poppler](https://github.com/alpinelinux/aports/blob/8d3917b6fd3d6cce31fa0e6a90669ff8b6890103/main/poppler/APKBUILD) builds with NSS. Actual end-to-end linkage/reachability is not established by the available artifact (its ldd covers Tesseract only). No untrusted database imports, SQL or database recovery operations; trusted inputs only. CVE-2026-119586 concerns CLI recovery, not the core library; sqlite CLI APK is not in the inventory, but full binary absence is not proven. Owner explicitly accepts this expanded family for the restricted scope only. |
| Native-library coverage | 68-package inventory, two scanner result types, OCR/model hashes and embedded SQLite compile options verified. No installed libxml2 APK; bundled copies and complete native-library reachability/vendor-advisory reconciliation remain unverified. Scanner success is not a waiver or proof of absence. Restricted testing only; no new known vulnerability is pre-approved or suppressed. |

### Owner decision and remaining gates

[Explicit owner approval](https://github.com/borotj/Nootion/pull/23#issuecomment-7282431748) on 2026-11-30 accepts all three bounded residual risks above and authorizes this restricted renewal and merge to develop after complete exact-head validation. Expiry remains **2026-12-14T00:00:00Z** (no extension); invalidate earlier on source/inventory change or new unresolved risk. Keep authenticated, network-restricted access, trusted users and trusted inputs. This is not a finding of non-exploitability or a general security clearance.

The machine-readable record binds reviewed_source and evidence_source to `81258dac1a767d247c494b5e87ca5170f688c115`, evidence_run 46441844099 and the exact inventory and runtime versions above. The previous blockers are disposed of only within the restricted scope by the exact-source review and explicit residual-risk acceptance; independent full advisory reconciliation remains open under #2/#6. No candidate policy, tests, Dockerfile, dependencies, watch baselines or workflow change. Require complete exact-head PR CI and the already authorized merge to develop. On the resulting new integration SHA require full CI, exact inventory gate, registry verification, provenance and candidate prerelease announcement. Stop on mismatch, failed scan, expired approval or missing permissions. The new integration SHA identifies the eventual candidate, not the historical source or a local build identifier. Runtime ChatGPT acceptance remains #17. No deployment or stable publication.

## GHCR exact-source renewal — owner decision, 2026-11-30

[Owner decision](https://github.com/borotj/Nootion/pull/26#issuecomment-7283435634) approves the registry verifier correction and renews the restricted approval for reviewed source `b55e3e8f70342d29bca4700a5be0fbafdd584fcf`. All three accepted residual risks, restrictions, runtime versions, inventory hash and expiry **2026-12-14T00:00:00Z** remain unchanged. No general clearance or new risk acceptance. The correction only changes the registry verifier, its tests and the release contract; application, Dockerfile, dependencies, permanent workflows and approval gates are unchanged. The temporary read-only probe is absent from the final source.

[Exact-source CI 46452157364](https://github.com/borotj/Nootion/actions/runs/46452157364) passed test/container. Independently downloaded [security artifact 15394926868](https://github.com/borotj/Nootion/actions/runs/46452157364/artifacts/15394926868) and checked ZIP SHA-256 `6de7c1c01806061843beafebab70df73aee659e31377da9d23c17149592af86a`. Compared with prior approved evidence 15390496518: all 68 APKs unchanged, sorted inventory SHA-256 `fb2abf106c6be66c1b6689693c20b313bedfc6bc21134408953ffc65a800be25`, unchanged Node v26.13.1, Node OpenSSL 3.5.9, embedded SQLite 3.54.1 and OCR executable/model hashes; zero HIGH/CRITICAL in both Alpine and node-pkg result types. No additional residual risk identified within this bounded review. Full independent advisory reconciliation remains open.

[Read-only diagnosis 46451487719](https://github.com/borotj/Nootion/actions/runs/46451487719) and [live corrected verifier 46451914027](https://github.com/borotj/Nootion/actions/runs/46451914027) establish the GHCR media-negotiation failure and exact index validation, with seven regression tests, anonymous/authenticated reads of both existing indexes and a genuine absent tag. Exact root equality binds OCI index metadata to the tested image ID; raw hash, header, media and descriptor checks are retained, unexpected platforms or ambiguous absence fail closed. No registry writes occurred during diagnosis. The previously partially pushed tag remains ineligible without external build attestation and announcement; do not overwrite or deploy it. New approval binds the reviewed source plus only the permitted security/reference files. Require full exact-head PR CI and post-merge inventory, strict scan, registry verification, GitHub attestation and candidate announcement. No deployment or stable promotion.

# Container security review — 2026-11-30

Owner: issue #2. Status: **time-limited owner-approved restricted test candidate; not a general security clearance**.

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

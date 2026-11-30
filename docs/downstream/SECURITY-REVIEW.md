# Container security review — 2026-11-30

Owner: issue #2. Status: **open; publication not approved**.

## Verified evidence

| Source revision | CI | OS/runtime | HIGH | CRITICAL | Result |
| --- | --- | --- | ---: | ---: | --- |
| d02a5c0aeb6bd5faa69a300b6da4d5564b977784 | [46336312934](https://github.com/borotj/Nootion/actions/runs/46336312934) | Debian 12 | 147 | 4 | scan blocked |
| d621d7074bf27fd5d8f128d126fe04b776b3b6ad | [46337292252](https://github.com/borotj/Nootion/actions/runs/46337292252) | Debian 13 | 89 | 1 | scan blocked |
| d08ec1f44e1cb704cf06377423d12661d9db3f81 | [46337747191](https://github.com/borotj/Nootion/actions/runs/46337747191) | Alpine 3.24.4 | 0 | 0 | CI passed; independent security review open |

Alpine build and health passed; 76 server test files (490 tests), 13 web test files (81 tests), including four attachment-search tests on the CI host. Runtime tool/language/non-root checks passed. Trivy detected Alpine and 68 OS packages; it warned that the OS version was not on its EOL list. This is not evidence of universal advisory coverage or unsupported status.

The visible Debian 13 text log yielded 82 package/advisory rows and 37 distinct CVE IDs against 90 reported findings. Do not claim complete reconciliation. The next run must retain JSON and a full runtime inventory. No CVE exclusions or risk acceptances have been introduced.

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

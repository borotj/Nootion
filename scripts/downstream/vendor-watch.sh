#!/usr/bin/env bash
set -euo pipefail
watch=docs/downstream/security-watch.json
review=docs/downstream/security-review.json
branch="$(jq -er .alpine_ref "$watch")"
jq -e '.recipes | length == 2 and all(.[]; (.blob_sha | test("^[0-9a-f]{40}$")) and (.path | type == "string"))' "$watch" >/dev/null
recipes="$(jq -er '.recipes[] | [.path,.blob_sha] | @tsv' "$watch")"
changed=0
newest="$(gh api --paginate 'repos/alpinelinux/aports/branches?per_page=100' --jq '.[].name' | grep -E '^[0-9]+\.[0-9]+-stable$' | sort -V | tail -n 1)"
test -n "$newest"
if [ "$newest" != "$branch" ]; then
  echo "::warning::New Alpine stable branch detected; review community support: $newest"
  changed=1
fi
while IFS=$'\t' read -r path expected; do
  actual="$(gh api "repos/alpinelinux/aports/contents/$path?ref=$branch" --jq .sha)"
  if [ "$actual" != "$expected" ]; then
    echo "::warning::Alpine recipe changed: $path ($actual)"
    changed=1
  fi
done <<< "$recipes"
actual="$(gh api repos/tesseract-ocr/tesseract/releases/latest --jq .tag_name)"
if [ "$actual" != "$(jq -er .tesseract_latest "$watch")" ]; then
  echo "::warning::New upstream OCR release: $actual"
  changed=1
fi
if ! jq -e '.status == "approved" and (.blockers | length == 0) and (.native_policy.scope == "restricted-test-candidate-only")' "$review" >/dev/null; then
  echo "::warning::Native security policy requires reviewed reconciliation"
  changed=1
fi
printf 'Vendor recipes and OCR release checked; risk review is event-triggered.\n'
test "$changed" -eq 0

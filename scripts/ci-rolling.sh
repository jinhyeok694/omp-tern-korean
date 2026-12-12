#!/usr/bin/env bash
# Run on a clean main checkout, in both jobs. Bring in translations, never PR code.
set -euo pipefail

ref="refs/remotes/origin/$BRANCH"
if ! git show-ref --verify --quiet "$ref"; then exit 0; fi
if git merge-base --is-ancestor "$ref" HEAD; then exit 0; fi

# A maintainer must reconcile changes outside the two translation files, manual edits to
# generated output, or conflicts. Never overwrite them or check out the rolling branch.
if ! git diff --quiet "HEAD...$ref" -- . ':!catalog/source.json' ':!catalog/ko.json' ':!catalog/skip.json' ||
   [[ $(git ls-tree "$ref" -- catalog/{source,ko,skip}.json | grep -c '^100644 blob ') != 3 ]] ||
   [[ -n $(git log --format=%ae "HEAD..$ref" -- catalog/source.json | grep -Fxv "$GIT_AUTHOR_EMAIL") ]]; then
  echo '::error::자동 갱신 브랜치에 수동 변경이 있습니다. 변경 사항을 먼저 검토하십시오.'
  exit 1
fi
git merge --no-commit --no-ff "$ref"

#!/usr/bin/env bash
set -euo pipefail

BASE_SHA="${BASE_SHA:?BASE_SHA is required}"
HEAD_SHA="${HEAD_SHA:?HEAD_SHA is required}"
PR_AUTHOR="${PR_AUTHOR:-}"
HEAD_REF="${HEAD_REF:-}"
ACTOR="${ACTOR:-}"

LOCALIZATION_SYNC_BOT_USER="platform-localization-pr-bot[bot]"
LOCALE_PATH_PREFIX="packages/ui/src/i18n/locales/"
FAILURE_MSG="Locale files are owned by platform-localization. Add strings upstream; do not edit packages/ui/src/i18n/locales/ in feature PRs. See docs/i18n-guidelines.md"

# Direct sync provenance is decided by PR author. The head branch is named by the same
# automation whose identity the author check verifies, so gating on it adds no
# forgery resistance — only a second string two repos must keep in sync by hand.
# That coupling is exactly what broke on 2026-07-28. This is an accident
# guardrail, not a security boundary: for `pull_request` events the workflow and
# this script come from the PR's merge ref, so a PR can edit its own gate.
# See docs/adr/0003-locale-ownership-gate-keys-on-pr-author.md
is_allowed_sync_pr() {
  [[ "$PR_AUTHOR" == "$LOCALIZATION_SYNC_BOT_USER" ]]
}

if is_allowed_sync_pr; then
  echo "Locale ownership check skipped: allowed localization sync PR (actor=${ACTOR:-<unset>}, author=${PR_AUTHOR:-<unset>}, branch=${HEAD_REF:-<unset>})"
  exit 0
fi

changed_files="$(git diff --name-only "$BASE_SHA...$HEAD_SHA" -- "$LOCALE_PATH_PREFIX")"

if [[ -z "$changed_files" ]]; then
  echo "Locale ownership check passed: no locale file changes"
  exit 0
fi

# An import must name a source commit associated with a sync-bot PR on this
# repository. Commit messages or a locally supplied author are not provenance.
# Only files changed by that source commit, with identical final content, pass.
imports="$(git show "$HEAD_SHA:.github/localization-imports" 2>/dev/null || true)"
remaining_files="$changed_files"
while read -r source_pr source_sha extra; do
  [[ "$source_pr" =~ ^[1-9][0-9]*$ && "$source_sha" =~ ^[0-9a-f]{40}$ && -z "$extra" ]] || continue
  [[ -n "${GITHUB_REPOSITORY:-}" ]] || continue
  verified_pr="$(gh api --paginate "repos/$GITHUB_REPOSITORY/commits/$source_sha/pulls" \
    --jq ".[] | select(.number == $source_pr and .user.login == \"$LOCALIZATION_SYNC_BOT_USER\") | .number")" || continue
  [[ "$verified_pr" == "$source_pr" ]] || continue
  if ! git cat-file -e "$source_sha^" 2>/dev/null; then
    GIT_TERMINAL_PROMPT=0 git fetch --no-tags origin "$source_sha" || continue
  fi
  git cat-file -e "$source_sha^" 2>/dev/null || continue
  unmatched=""
  while IFS= read -r file; do
    if ! git diff --quiet "$source_sha^" "$source_sha" -- "$file" &&
      git diff --quiet "$source_sha" "$HEAD_SHA" -- "$file"; then
      echo "Verified localization import: $file from #$source_pr ($source_sha)"
    else
      unmatched="${unmatched}${file}"$'\n'
    fi
  done <<<"$remaining_files"
  remaining_files="${unmatched%$'\n'}"
  if [[ -z "$remaining_files" ]]; then
    echo "Locale ownership check passed: exact imports from verified localization sync PRs"
    exit 0
  fi
done <<<"$imports"

echo "::error title=Locale files are upstream-owned::${FAILURE_MSG}"
echo ""
echo "Changed locale files:"
echo "$remaining_files"
echo ""
echo "$FAILURE_MSG"
echo ""
echo "PR author:   ${PR_AUTHOR:-<unset>} (an automated sync is authored by ${LOCALIZATION_SYNC_BOT_USER})"
echo "Head branch: ${HEAD_REF:-<unset>}"
exit 1

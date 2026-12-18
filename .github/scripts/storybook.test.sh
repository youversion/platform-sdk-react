#!/usr/bin/env bash
set -euo pipefail

workflow="$(dirname "$0")/../workflows/storybook.yml"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Exercise the actual run blocks with the runner's bash -e behavior.
for job in changes storybook; do
  awk -v job="  $job:" '
    $0 == job { found = 1 }
    found && $0 == "        run: |" { capture = 1; next }
    capture && !/^          / { exit }
    capture { sub(/^          /, ""); print }
  ' "$workflow" > "$tmp/$job.sh"
  test -s "$tmp/$job.sh"
done

git init -q "$tmp/repo"
git -C "$tmp/repo" config user.email test@example.com
git -C "$tmp/repo" config user.name test
git -C "$tmp/repo" config commit.gpgsign false
mkdir -p "$tmp/repo/packages/ui"
echo story > "$tmp/repo/packages/ui/story.tsx"
git -C "$tmp/repo" add .
git -C "$tmp/repo" commit -qm base
echo docs > "$tmp/repo/README.md"
git -C "$tmp/repo" add .
git -C "$tmp/repo" commit -qm docs
git -C "$tmp/repo" mv packages/ui/story.tsx old-story.txt
git -C "$tmp/repo" commit -qm rename

detect() (
  cd "$tmp/repo"
  BASE_SHA=HEAD~2 HEAD_SHA="$1" GITHUB_OUTPUT=/dev/stdout bash -e "$tmp/changes.sh"
)
test "$(detect HEAD~1)" = relevant=false
test "$(detect HEAD)" = relevant=true
if output=$(detect missing-commit 2>/dev/null) || [[ -n "$output" ]]; then
  echo 'An unreadable diff must fail without emitting a decision.' >&2
  exit 1
fi

gate() {
  DETECTION=$1 RELEVANT=$2 CHROMIUM=$3 FIREFOX=$4 WEBKIT=$5 bash -e "$tmp/storybook.sh"
}
gate success true success success success
gate success false skipped skipped skipped
reject() {
  if gate "$@" >/dev/null; then
    echo "Unexpected Storybook pass: $*" >&2
    exit 1
  fi
}
reject success '' skipped skipped skipped
for result in failure cancelled skipped; do
  reject "$result" false skipped skipped skipped
  reject success true "$result" success success
  reject success true success "$result" success
  reject success true success success "$result"
done
reject success false failure skipped skipped
reject success false skipped cancelled skipped
reject success false skipped skipped success

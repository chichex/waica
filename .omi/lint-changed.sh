#!/usr/bin/env bash
# Lints what changed against origin/main, uncommitted and new files included, with
# the rules and warning baseline of `pnpm lint`, which runs whole in the pull
# request's CI. A change to the linter, a dependency manifest or a tsconfig can
# reach files it does not touch, so it runs the full lint. OMI Flow
# (.omi/flow.json) calls it; it also works by hand:
#
#   bash .omi/lint-changed.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if ! base=$(git merge-base HEAD origin/main); then
  echo "lint: cannot compare with origin/main; fetch it first." >&2
  exit 1
fi
# --no-renames lists both ends of a move, so a file leaving packages/lint counts.
changed=$( { git diff --name-only --no-renames "$base"; git ls-files --others --exclude-standard; } | sort -u)

files=()
while IFS= read -r file; do
  case $file in
    packages/lint/* | package.json | */package.json | pnpm-lock.yaml | pnpm-workspace.yaml | tsconfig*.json | */tsconfig*.json)
      echo "lint: $file can affect untouched files: running the full lint."
      exec node packages/lint/src/run-lint.ts
      ;;
  esac
  files+=("$file")
done <<<"$changed"

# The ${files[@]+…} form keeps an empty list from tripping `set -u` on bash 3.2 (macOS).
exec node packages/lint/src/run-lint.ts --files ${files[@]+"${files[@]}"}

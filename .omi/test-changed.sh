#!/usr/bin/env bash
# Runs the tests of what changed against origin/main: every test file that changed,
# and the one next to each changed source file. The full suite runs in the pull
# request's CI. OMI Flow (.omi/flow.json) calls it; it also works by hand:
#
#   bash .omi/test-changed.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

base=$(git merge-base HEAD origin/main)
changed=$( { git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u)

tests=()
while IFS= read -r file; do
  # The shapes vitest.config.ts includes.
  [[ $file =~ ^(packages|examples)/.*/?src/.*\.tsx?$ ]] || continue
  stem=${file%.*}
  stem=${stem%.test}
  for test in "$stem.test.ts" "$stem.test.tsx"; do
    [ ! -f "$test" ] || tests+=("$test")
  done
done <<<"$changed"

if [ ${#tests[@]} -eq 0 ]; then
  echo "No changed file has a test of its own."
  exit 0
fi
unique=()
while IFS= read -r test; do unique+=("$test"); done < <(printf '%s\n' "${tests[@]}" | sort -u)
pnpm test "${unique[@]}"

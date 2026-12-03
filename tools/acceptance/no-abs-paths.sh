#!/usr/bin/env bash
# Acceptance (review tooling): no source, config, script or test file may hard-code this machine's home
# directory or this checkout's path; a clone anywhere else must build and run. Docs and evidence logs are exempt.
# (Fixture paths such as /home/user/.env in tests are fine.)
# Usage: tools/acceptance/no-abs-paths.sh [repo root]
cd "${1:-$(dirname "$0")/../..}" || exit 2
pat="$(printf '%s\n%s' "$HOME/" "$(pwd -P)/" | sed 's/[.[\*^$]/\\&/g' | paste -sd'|')"
hits=$(git ls-files -co --exclude-standard -- . ':!docs/**' ':!**/*.md' ':!**/*.txt' ':!**/*.log' ':!**/*.jsonl' \
  | xargs -r -d '\n' grep -nE "$pat" 2>/dev/null | grep -v '^tools/acceptance/no-abs-paths.sh:')
if [ -n "$hits" ]; then echo "$hits"; echo "FAIL: absolute paths above"; exit 1; fi
echo "PASS: no absolute home paths"

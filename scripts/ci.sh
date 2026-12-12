#!/usr/bin/env bash
# Same gate on main, pull requests, and the unpushed release-watch candidate.
set -euo pipefail

bun test
bun scripts/catalog.ts check "$@"
bun scripts/check-tern.ts

# `models find` loads explicit extensions without starting a conversation. An import error
# alone doesn't change its exit status, so require a marker from the live extension factory.
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT
PI_CODING_AGENT_DIR="$profile" OMP_KO_UPDATE=0 OMP_KO_TERN=0 \
  bunx --bun --ignore-scripts -p @oh-my-pi/pi-coding-agent@latest omp models find zzzz-no-model \
  --no-extensions -e "$PWD/scripts/ci-omp.ts" 2>&1 | tee "$profile/smoke.log"
grep -Fxq 'omp-tern-korean: smoke OK' "$profile/smoke.log"

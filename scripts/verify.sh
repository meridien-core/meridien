#!/usr/bin/env bash
# Runs the full Meridien Core verification suite:
# Go vet, race-enabled Go tests, frontend typecheck + Vitest, frontend build,
# and the Wails desktop build.
#
# Usage:
#   ./scripts/verify.sh
#
# Environment:
#   SKIP_WAILS_BUILD=1   Skip the final Wails desktop build (e.g. on a headless CI box).
#   WAILS_BUILD_TAGS     Build tags for Wails (default: webkit2_41 on Linux).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -t 1 ]]; then
  BLUE='\033[1;34m'
  GREEN='\033[1;32m'
  RED='\033[1;31m'
  RESET='\033[0m'
else
  BLUE='' GREEN='' RED='' RESET=''
fi

step() { printf '\n%b==>%b %s\n' "$BLUE" "$RESET" "$*"; }
ok() { printf '%b  ok%b  %s\n' "$GREEN" "$RESET" "$*"; }
trap 'printf "\n%bverify failed%b at line %s\n" "$RED" "$RESET" "$LINENO" >&2' ERR

step "Go vet"
go vet ./...
ok "go vet ./..."

step "Go tests (race detector)"
go test ./... -race -count=1
ok "go test ./... -race -count=1"

step "Frontend typecheck"
(cd frontend && npm run typecheck)
ok "npm run typecheck"

step "Frontend component tests (Vitest)"
(cd frontend && npm test)
ok "npm test"

step "Frontend production build"
(cd frontend && npm run build)
ok "npm run build"

if [[ "${SKIP_WAILS_BUILD:-0}" == "1" ]]; then
  step "Wails desktop build (skipped via SKIP_WAILS_BUILD=1)"
else
  step "Wails desktop build"
  WAILS_BUILD_TAGS="${WAILS_BUILD_TAGS:-webkit2_41}"
  if [[ -n "$WAILS_BUILD_TAGS" ]]; then
    wails build -tags "$WAILS_BUILD_TAGS"
  else
    wails build
  fi
  ok "wails build"
fi

printf '\n%bAll verification checks passed.%b\n' "$GREEN" "$RESET"

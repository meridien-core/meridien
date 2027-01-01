#!/usr/bin/env bash
# Prints the CHANGELOG.md section for a release version (with or without a
# leading "v"). Fails when no matching "## [version]" heading exists.
#
# Usage:
#   ./scripts/changelog-section.sh 0.3.0
#   ./scripts/changelog-section.sh v0.3.0
set -euo pipefail

if [[ $# -ne 1 || -z "${1:-}" ]]; then
  echo "Usage: $0 <version>" >&2
  exit 64
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHANGELOG="$ROOT_DIR/CHANGELOG.md"
VERSION="${1#v}"

if [[ ! -f "$CHANGELOG" ]]; then
  echo "CHANGELOG.md not found at $CHANGELOG" >&2
  exit 1
fi

awk -v version="$VERSION" '
  BEGIN { found = 0; printing = 0; started = 0 }
  /^## \[/ {
    if (printing) exit
    line = $0
    sub(/^## \[/, "", line)
    sub(/\].*$/, "", line)
    if (line == version) {
      found = 1
      printing = 1
      next
    }
  }
  printing {
    if (!started && $0 ~ /^[[:space:]]*$/) next
    started = 1
    print
  }
  END {
    if (!found) {
      print "No CHANGELOG.md section found for version " version > "/dev/stderr"
      exit 2
    }
  }
' "$CHANGELOG"

#!/usr/bin/env bash
# Builds the Ubuntu .deb package for Meridien Core.
#
# Usage:
#   ./scripts/package-deb.sh <version> [binary] [output-dir]
#
# Environment:
#   DEB_ARCH   Debian architecture (default: amd64)
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <version> [binary] [output-dir]" >&2
  exit 64
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$1"
BINARY="${2:-$ROOT_DIR/build/bin/meridien-core}"
OUT_DIR="${3:-$ROOT_DIR/dist}"
ARCH="${DEB_ARCH:-amd64}"
PACKAGE="meridien-core"
DESKTOP_FILE="$ROOT_DIR/build/linux/meridien-core.desktop"
ICON_FILE="$ROOT_DIR/build/linux/meridien-core.png"
LICENSE_FILE="$ROOT_DIR/LICENSE"

if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-.+][0-9A-Za-z.-]+)?$ ]]; then
  echo "Invalid version '$VERSION'. Use a SemVer version such as 0.1.0." >&2
  exit 1
fi
if [[ ! -x "$BINARY" ]]; then
  echo "Desktop binary not found or not executable: $BINARY" >&2
  exit 1
fi
for file in "$DESKTOP_FILE" "$ICON_FILE" "$LICENSE_FILE"; do
  if [[ ! -f "$file" ]]; then
    echo "Packaging asset not found: $file" >&2
    exit 1
  fi
done
if ! command -v dpkg-deb >/dev/null 2>&1; then
  echo "dpkg-deb is required to build the package." >&2
  exit 1
fi

STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT
chmod 0755 "$STAGE_DIR"

install -d -m 0755 \
  "$STAGE_DIR/DEBIAN" \
  "$STAGE_DIR/usr/bin" \
  "$STAGE_DIR/usr/share/applications" \
  "$STAGE_DIR/usr/share/icons/hicolor/512x512/apps" \
  "$STAGE_DIR/usr/share/doc/$PACKAGE"

install -m 0755 "$BINARY" "$STAGE_DIR/usr/bin/$PACKAGE"
install -m 0644 "$DESKTOP_FILE" "$STAGE_DIR/usr/share/applications/$PACKAGE.desktop"
install -m 0644 "$ICON_FILE" "$STAGE_DIR/usr/share/icons/hicolor/512x512/apps/$PACKAGE.png"
install -m 0644 "$LICENSE_FILE" "$STAGE_DIR/usr/share/doc/$PACKAGE/copyright"

INSTALLED_SIZE="$(du -sk "$STAGE_DIR/usr" | awk '{print $1}')"
cat >"$STAGE_DIR/DEBIAN/control" <<EOF
Package: $PACKAGE
Version: $VERSION
Section: office
Priority: optional
Architecture: $ARCH
Maintainer: Meridien Core Contributors <meridien-core@users.noreply.github.com>
Installed-Size: $INSTALLED_SIZE
Depends: libgtk-3-0, libwebkit2gtk-4.1-0
Description: Local-first desktop ERP for small businesses
 Meridien Core brings products, inventory, customers, orders, and
 shipping together in one offline desktop workspace.
EOF

(
  cd "$STAGE_DIR"
  find usr -type f -print0 | sort -z | xargs -0 md5sum >DEBIAN/md5sums
)

mkdir -p "$OUT_DIR"
OUTPUT="$OUT_DIR/Meridien-Core-${VERSION}-linux-${ARCH}.deb"
dpkg-deb --root-owner-group --build "$STAGE_DIR" "$OUTPUT"
echo "Built $OUTPUT"

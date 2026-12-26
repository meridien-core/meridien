#!/usr/bin/env bash
# Installs the missing Linux prerequisites for developing and building
# Meridien Core with Wails v2.
#
# Usage:
#   ./scripts/install-prerequisites.sh          # install missing packages/CLI
#   ./scripts/install-prerequisites.sh --check  # only report what is missing
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WAILS_VERSION="${WAILS_VERSION:-v2.17.4}"
GO_MIN_MAJOR=1
GO_MIN_MINOR=26
NODE_MIN_MAJOR=20
CHECK_ONLY=0

if [[ -t 1 ]]; then
  BLUE='\033[1;34m'
  GREEN='\033[1;32m'
  YELLOW='\033[1;33m'
  RED='\033[1;31m'
  RESET='\033[0m'
else
  BLUE='' GREEN='' YELLOW='' RED='' RESET=''
fi

log()  { printf '%b==>%b %s\n' "$BLUE" "$RESET" "$*"; }
ok()   { printf '%b  ok%b   %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '%b warn%b  %s\n' "$YELLOW" "$RESET" "$*" >&2; }
die()  { printf '%berror%b %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Install Meridien Core prerequisites (Linux).

Usage:
  ./scripts/install-prerequisites.sh [--check]

Options:
  --check, -n   Only report which prerequisites are missing; change nothing.
  --help, -h    Show this help.

Environment:
  WAILS_VERSION  Wails CLI version to install (default: v2.17.4).
  WAILS_BIN_DIR  Directory for the wails binary (default: ~/.local/bin).
EOF
}

for arg in "$@"; do
  case "$arg" in
    --check|-n) CHECK_ONLY=1 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n\n' "$arg" >&2; usage >&2; exit 2 ;;
  esac
done

SUDO=()
if [[ "${EUID}" -ne 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO=(sudo)
  fi
fi

run_root() {
  if [[ "${EUID}" -eq 0 ]]; then
    "$@"
  elif [[ ${#SUDO[@]} -gt 0 ]]; then
    "${SUDO[@]}" "$@"
  else
    die "Root privileges are required to install system packages, but sudo is unavailable."
  fi
}

# ─── Status detection ────────────────────────────────────────────────────────

GO_OK=0
GO_VERSION="not found"
if command -v go >/dev/null 2>&1; then
  GO_VERSION="$(go version | awk '{print $3}' | sed 's/^go//')"
  IFS=. read -r go_major go_minor _ <<< "$GO_VERSION"
  go_major="${go_major//[^0-9]/}"
  go_minor="${go_minor//[^0-9]/}"
  if [[ -n "$go_major" && -n "$go_minor" ]] && (( go_major > GO_MIN_MAJOR || (go_major == GO_MIN_MAJOR && go_minor >= GO_MIN_MINOR) )); then
    GO_OK=1
  fi
fi

NODE_OK=0
NODE_VERSION="not found"
if command -v node >/dev/null 2>&1; then
  NODE_VERSION="$(node --version 2>/dev/null | sed 's/^v//')"
  node_major="${NODE_VERSION%%.*}"
  node_major="${node_major//[^0-9]/}"
  if [[ -n "$node_major" ]] && (( node_major >= NODE_MIN_MAJOR )); then
    if command -v npm >/dev/null 2>&1; then
      NODE_OK=1
    fi
  fi
fi

SYS_OK=0
if command -v gcc >/dev/null 2>&1 \
  && command -v pkg-config >/dev/null 2>&1 \
  && pkg-config --exists gtk+-3.0 2>/dev/null \
  && { pkg-config --exists webkit2gtk-4.1 2>/dev/null || pkg-config --exists webkit2gtk-4.0 2>/dev/null; }; then
  SYS_OK=1
fi

WEBKIT_TAG=""
if [[ "$SYS_OK" -eq 1 ]]; then
  if pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    WEBKIT_TAG="webkit2_41"
  elif pkg-config --exists webkit2gtk-4.0 2>/dev/null; then
    WEBKIT_TAG=""
  fi
fi

WAILS_OK=0
WAILS_FOUND="not found"
if command -v wails >/dev/null 2>&1; then
  WAILS_FOUND="$(command -v wails)"
  wails_out="$(wails version 2>/dev/null || true)"
  if [[ "$wails_out" == *"${WAILS_VERSION#v}"* ]]; then
    WAILS_OK=1
  fi
fi

print_status() {
  printf '\nPrerequisite status\n'
  if [[ "$GO_OK" -eq 1 ]]; then
    ok "Go >= ${GO_MIN_MAJOR}.${GO_MIN_MINOR}        (${GO_VERSION})"
  else
    warn "Go >= ${GO_MIN_MAJOR}.${GO_MIN_MINOR} missing or too old (found: ${GO_VERSION})"
  fi
  if [[ "$NODE_OK" -eq 1 ]]; then
    ok "Node >= ${NODE_MIN_MAJOR} + npm     (v${NODE_VERSION})"
  else
    warn "Node >= ${NODE_MIN_MAJOR} + npm missing or too old (found: ${NODE_VERSION})"
  fi
  if [[ "$SYS_OK" -eq 1 ]]; then
    ok "Linux build libraries   (GTK 3 + WebKit2GTK${WEBKIT_TAG:+ · tag: $WEBKIT_TAG})"
  else
    warn "Linux build libraries missing (gcc, pkg-config, libgtk-3-dev, libwebkit2gtk-*-dev)"
  fi
  if [[ "$WAILS_OK" -eq 1 ]]; then
    ok "Wails CLI ${WAILS_VERSION}       (${WAILS_FOUND})"
  else
    warn "Wails CLI ${WAILS_VERSION} missing (found: ${WAILS_FOUND})"
  fi
  printf '\n'
}

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  print_status
  if [[ "$GO_OK" -eq 1 && "$NODE_OK" -eq 1 && "$SYS_OK" -eq 1 && "$WAILS_OK" -eq 1 ]]; then
    exit 0
  fi
  exit 1
fi

# ─── Toolchains ──────────────────────────────────────────────────────────────

if [[ "$GO_OK" -ne 1 ]]; then
  die "Go ${GO_MIN_MAJOR}.${GO_MIN_MINOR}+ is required (found: ${GO_VERSION}). Install it from https://go.dev/dl/ and re-run this script."
fi
if [[ "$NODE_OK" -ne 1 ]]; then
  die "Node.js ${NODE_MIN_MAJOR}+ with npm is required (found node: ${NODE_VERSION}). Install it from https://nodejs.org/ and re-run this script."
fi

# ─── System libraries ────────────────────────────────────────────────────────

install_system_packages() {
  if [[ "$SYS_OK" -eq 1 ]]; then
    log "System build libraries already installed."
    return
  fi

  if [[ "$EUID" -ne 0 && ${#SUDO[@]} -eq 0 ]]; then
    die "Root privileges are required to install system packages, but sudo is unavailable."
  fi

  if command -v apt-get >/dev/null 2>&1; then
    log "Installing GTK 3 / WebKit2GTK development packages with apt-get..."
    run_root env DEBIAN_FRONTEND=noninteractive apt-get update -y
    local webkit_pkg=""
    if apt-cache show libwebkit2gtk-4.1-dev >/dev/null 2>&1; then
      webkit_pkg="libwebkit2gtk-4.1-dev"
    elif apt-cache show libwebkit2gtk-4.0-dev >/dev/null 2>&1; then
      webkit_pkg="libwebkit2gtk-4.0-dev"
    else
      die "Neither libwebkit2gtk-4.1-dev nor libwebkit2gtk-4.0-dev is available in your apt repositories."
    fi
    log "Selected WebKit package: ${webkit_pkg}"
    run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y \
      build-essential pkg-config libgtk-3-dev "$webkit_pkg"
    return
  fi

  if command -v dnf >/dev/null 2>&1; then
    log "Installing GTK 3 / WebKit2GTK development packages with dnf..."
    local webkit_pkg=""
    if dnf info webkit2gtk4.1-devel >/dev/null 2>&1; then
      webkit_pkg="webkit2gtk4.1-devel"
    elif dnf info webkit2gtk4.0-devel >/dev/null 2>&1; then
      webkit_pkg="webkit2gtk4.0-devel"
    elif dnf info webkit2gtk3-devel >/dev/null 2>&1; then
      webkit_pkg="webkit2gtk3-devel"
    else
      die "Could not find a WebKit2GTK development package in the dnf repositories."
    fi
    log "Selected WebKit package: ${webkit_pkg}"
    run_root dnf install -y gcc pkgconf-pkg-config gtk3-devel "$webkit_pkg"
    return
  fi

  if command -v pacman >/dev/null 2>&1; then
    log "Installing GTK 3 / WebKit2GTK development packages with pacman..."
    local webkit_pkg=""
    if pacman -Si webkit2gtk-4.1 >/dev/null 2>&1; then
      webkit_pkg="webkit2gtk-4.1"
    else
      webkit_pkg="webkit2gtk"
    fi
    log "Selected WebKit package: ${webkit_pkg}"
    run_root pacman -S --needed --noconfirm base-devel pkgconf gtk3 "$webkit_pkg"
    return
  fi

  if command -v zypper >/dev/null 2>&1; then
    log "Installing GTK 3 / WebKit2GTK development packages with zypper..."
    local webkit_pkg=""
    if zypper info webkit2gtk4.1-devel >/dev/null 2>&1; then
      webkit_pkg="webkit2gtk4.1-devel"
    elif zypper info webkit2gtk3-devel >/dev/null 2>&1; then
      webkit_pkg="webkit2gtk3-devel"
    else
      die "Could not find a WebKit2GTK development package in the zypper repositories."
    fi
    log "Selected WebKit package: ${webkit_pkg}"
    run_root zypper --non-interactive install gcc pkg-config gtk3-devel "$webkit_pkg"
    return
  fi

  die "Unsupported Linux distribution. Install gcc, pkg-config, GTK 3 and WebKit2GTK development headers manually."
}

install_system_packages

# Re-detect libraries after installation.
SYS_OK=0
WEBKIT_TAG=""
if command -v gcc >/dev/null 2>&1 \
  && command -v pkg-config >/dev/null 2>&1 \
  && pkg-config --exists gtk+-3.0 2>/dev/null; then
  if pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    SYS_OK=1
    WEBKIT_TAG="webkit2_41"
  elif pkg-config --exists webkit2gtk-4.0 2>/dev/null; then
    SYS_OK=1
    WEBKIT_TAG=""
  fi
fi
if [[ "$SYS_OK" -ne 1 ]]; then
  die "System libraries were installed but GTK 3 / WebKit2GTK were not detected by pkg-config."
fi

# ─── Wails CLI ───────────────────────────────────────────────────────────────

install_wails() {
  if [[ "$WAILS_OK" -eq 1 ]]; then
    log "Wails CLI ${WAILS_VERSION} already installed at ${WAILS_FOUND}."
    return
  fi

  local bin_dir="${WAILS_BIN_DIR:-$HOME/.local/bin}"
  local was_on_path=0
  if [[ ":${PATH}:" == *":${bin_dir}:"* ]]; then
    was_on_path=1
  fi

  log "Installing Wails CLI ${WAILS_VERSION} into ${bin_dir}..."
  mkdir -p "$bin_dir"
  GOBIN="$bin_dir" go install "github.com/wailsapp/wails/v2/cmd/wails@${WAILS_VERSION}"
  export PATH="${bin_dir}:${PATH}"

  if [[ "$was_on_path" -eq 0 && -d "$HOME" ]]; then
    local shell_rc=""
    case "$(basename "${SHELL:-bash}")" in
      zsh) shell_rc="$HOME/.zshrc" ;;
      *)   shell_rc="$HOME/.bashrc" ;;
    esac
    local path_line="export PATH=\"${bin_dir}:\$PATH\""
    if [[ -f "$shell_rc" ]] && ! grep -Fq "$bin_dir" "$shell_rc"; then
      printf '\n# Added by Meridien Core prerequisite installer\n%s\n' "$path_line" >> "$shell_rc"
      log "Added ${bin_dir} to PATH in ${shell_rc}."
    fi
    warn "Restart your shell or run: export PATH=\"${bin_dir}:\$PATH\""
  fi

  if ! command -v wails >/dev/null 2>&1; then
    die "Wails CLI installation did not produce a wails binary in ${bin_dir}."
  fi
}

install_wails

# ─── Frontend dependencies ───────────────────────────────────────────────────

if [[ -d "${ROOT_DIR}/frontend" ]]; then
  if [[ -d "${ROOT_DIR}/frontend/node_modules" ]]; then
    log "Frontend dependencies already installed."
  else
    log "Installing frontend dependencies (npm ci)..."
    (cd "${ROOT_DIR}/frontend" && npm ci --no-audit --no-fund)
  fi
fi

# ─── Final report ────────────────────────────────────────────────────────────

GO_OK=1
NODE_OK=1
SYS_OK=1
WAILS_OK=1
WAILS_FOUND="$(command -v wails)"
print_status

TAG_VALUE="$(pkg-config --modversion webkit2gtk-4.1 2>/dev/null || pkg-config --modversion webkit2gtk-4.0 2>/dev/null || true)"
if [[ -n "$TAG_VALUE" ]]; then
  printf 'Detected WebKit2GTK %s.\n' "$TAG_VALUE"
fi

if [[ "$WEBKIT_TAG" == "webkit2_41" ]]; then
  cat <<EOF

All prerequisites are installed.
This system uses WebKit2GTK 4.1, so pass the webkit2_41 build tag:

  cd ${ROOT_DIR}
  wails dev -tags webkit2_41
  # or
  wails build -tags webkit2_41
EOF
else
  cat <<EOF

All prerequisites are installed.

  cd ${ROOT_DIR}
  wails dev
  # or
  wails build
EOF
fi

#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Skribsto — Linux build dependency checker (Tauri v2)
#
# Usage:
#   bash scripts/check-deps.sh          # check and print what's missing
#   bash scripts/check-deps.sh --print  # only print the install command
#
# Exits 0 when every dependency is present, 1 otherwise.
# ---------------------------------------------------------------------------
set -uo pipefail

PRINT_ONLY=0
[[ "${1:-}" == "--print" ]] && PRINT_ONLY=1

# --- pkg-config modules Tauri v2 needs on Linux -----------------------------
REQUIRED_MODULES=(
  "gtk+-3.0"
  "webkit2gtk-4.1"
  "javascriptcoregtk-4.1"
  "libsoup-3.0"
)

missing_modules=()
for mod in "${REQUIRED_MODULES[@]}"; do
  if pkg-config --exists "$mod" 2>/dev/null; then
    printf '  \033[32mOK\033[0m   %s (%s)\n' "$mod" "$(pkg-config --modversion "$mod")"
  else
    printf '  \033[31mMISS\033[0m %s\n' "$mod"
    missing_modules+=("$mod")
  fi
done

# --- toolchain checks --------------------------------------------------------
missing_tools=()
for tool in node npm cargo rustc; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf '  \033[32mOK\033[0m   %s (%s)\n' "$tool" "$("$tool" --version 2>/dev/null | head -n1)"
  else
    printf '  \033[31mMISS\033[0m %s\n' "$tool"
    missing_tools+=("$tool")
  fi
done

if [[ $PRINT_ONLY -eq 0 ]]; then
  echo
  echo "Dependency check: ${#missing_modules[@]} missing library module(s), ${#missing_tools[@]} missing tool(s)."
fi

# --- distro detection & install commands -------------------------------------
DISTRO_ID="$(. /etc/os-release 2>/dev/null && echo "${ID:-unknown}")"

case "$DISTRO_ID" in
  ubuntu|debian|pop|linuxmint|elementary|zorin)
    PKGS="build-essential curl wget file libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev"
    INSTALL_CMD="sudo apt update && sudo apt install -y $PKGS"
    DISTRO_LABEL="Debian/Ubuntu"
    ;;
  fedora|rhel|centos|rocky|alma)
    PKGS="gcc curl wget file openssl-devel webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel at-spi2-atk dbus-libs-devel"
    INSTALL_CMD="sudo dnf install -y $PKGS"
    DISTRO_LABEL="Fedora/RHEL"
    ;;
  arch|manjaro|endeavouros|steamdeck)
    PKGS="base-devel curl wget file openssl webkit2gtk-4.1 librsvg dbus"
    INSTALL_CMD="sudo pacman -S --needed $PKGS"
    DISTRO_LABEL="Arch"
    ;;
  opensuse-leap|opensuse-tumbleweed|suse)
    PKGS="gcc curl wget file openssl-devel libwebkit2gtk-4_1-devel gtk3-devel libappindicator3-devel librsvg-devel libdbus-1-3-devel"
    INSTALL_CMD="sudo zypper install -t pattern devel_basis && sudo zypper install $PKGS"
    DISTRO_LABEL="openSUSE"
    ;;
  *)
    INSTALL_CMD=""
    DISTRO_LABEL="unknown (see https://v2.tauri.app/start/prerequisites/)"
    ;;
esac

if [[ -n "$INSTALL_CMD" ]]; then
  echo
  echo "[$DISTRO_LABEL] install command:"
  echo "  $INSTALL_CMD"
fi

if [[ ${#missing_tools[@]} -gt 0 ]]; then
  echo
  echo "Missing tools:"
  command -v rustup >/dev/null 2>&1 || true
  if ! command -v cargo >/dev/null 2>&1; then
    echo "  Rust:  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
  fi
  if ! command -v node >/dev/null 2>&1; then
    echo "  Node:  install Node.js 18+ (nvm, distro package, or https://nodejs.org)"
  fi
fi

if [[ $PRINT_ONLY -eq 1 ]]; then
  exit 0
fi

if [[ ${#missing_modules[@]} -eq 0 && ${#missing_tools[@]} -eq 0 ]]; then
  echo
  echo "All good — you can run: npm install && npm run tauri dev"
  exit 0
else
  exit 1
fi

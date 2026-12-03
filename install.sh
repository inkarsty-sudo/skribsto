#!/usr/bin/env bash
#
# Skribsto — universal Linux installer.
#
#   bash install.sh                newest release; native package (.deb/.rpm)
#                                  when your distro has one, AppImage otherwise
#   bash install.sh --appimage     force the portable AppImage (no sudo)
#   bash install.sh --version v0.2.0
#   bash install.sh --help
#
# Reads the public GitHub releases API; export GITHUB_TOKEN if the repository
# is private. Nothing is compiled: this only downloads and installs a bundle
# that CI already built.

set -euo pipefail

REPO="inkarsty-sudo/skribsto"
BIN_NAME="skribsto"

die() { printf 'install: %s\n' "$*" >&2; exit 1; }
info() { printf 'install: %s\n' "$*"; }

FORCE_APPIMAGE=0
VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    --appimage) FORCE_APPIMAGE=1 ;;
    --version)
      VERSION="${2:?--version needs a tag, e.g. v0.2.0}"
      shift
      ;;
    --help | -h) sed -n '3,12p' "$0"; exit 0 ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
  shift
done

command -v curl >/dev/null 2>&1 || die "curl is required"

# --- which release, which asset -------------------------------------------
if [ -n "$VERSION" ]; then
  url="https://api.github.com/repos/${REPO}/releases/tags/${VERSION}"
else
  url="https://api.github.com/repos/${REPO}/releases/latest"
fi
auth=()
if [ -n "${GITHUB_TOKEN:-}" ]; then
  auth=(-H "authorization: Bearer ${GITHUB_TOKEN}")
fi

json="$(curl -fsSL "${auth[@]}" "$url")" \
  || die "could not read ${url} — is there a published release? (repo private? export GITHUB_TOKEN)"

tag="$(printf '%s\n' "$json" | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
[ -n "$tag" ] || die "the releases API returned no tag"

pick() {
  printf '%s\n' "$json" \
    | grep -o '"browser_download_url":[[:space:]]*"[^"]*"' \
    | sed 's/.*"\(http[^"]*\)"$/\1/' \
    | grep -E "\.$1\$" \
    | head -n1 || true
}

# --- which install path ----------------------------------------------------
family="appimage"
if [ "$FORCE_APPIMAGE" -ne 1 ]; then
  if [ -f /etc/debian_version ] || command -v apt-get >/dev/null 2>&1; then
    family="deb"
  elif command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1; then
    family="rpm"
  fi
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

sudo=""
if [ "$family" != "appimage" ] && [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "system packages need root (or run with sudo)"
  sudo="sudo"
fi

case "$family" in
  deb | rpm)
    asset="$(pick "$family")"
    [ -n "$asset" ] || die "no .${family} asset on ${tag} — retry with --appimage"
    file="${tmp}/$(basename "$asset")"
    info "downloading ${tag} (${family})…"
    curl -fsSL --retry 2 -o "$file" "$asset"
    if [ "$family" = "deb" ]; then
      $sudo apt-get install -y "$file"
    elif command -v dnf >/dev/null 2>&1; then
      $sudo dnf install -y "$file"
    else
      $sudo zypper install -y "$file"
    fi
    info "installed ${tag} — launch it as “Skribsto” from your menu, or:"
    ;;
  appimage)
    asset="$(pick AppImage)"
    [ -n "$asset" ] || die "no .AppImage asset on ${tag}"
    file="${tmp}/$(basename "$asset")"
    info "downloading ${tag} (AppImage)…"
    curl -fsSL --retry 2 -o "$file" "$asset"

    # Tauri AppImages still lean on the system webkit runtime.
    if ! ldconfig -p 2>/dev/null | grep -q "libwebkit2gtk-4.1"; then
      info "warning: webkit2gtk-4.1 not found; the AppImage needs it at runtime:"
      info "  Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1"
      info "  Fedora:        sudo dnf install webkit2gtk4.1 gtk3 libappindicator-gtk3"
    fi

    dest_dir="${SKRIBSTO_BIN_DIR:-${HOME}/.local/bin}"
    mkdir -p "$dest_dir"
    install -m 0755 "$file" "${dest_dir}/${BIN_NAME}"

    # A menu entry, so the AppImage shows up beside packaged apps.
    desktop_dir="${HOME}/.local/share/applications"
    mkdir -p "$desktop_dir"
    cat >"${desktop_dir}/${BIN_NAME}.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Skribsto
Comment=Local-first novel-writing studio
Exec=${dest_dir}/${BIN_NAME} %U
Terminal=false
Categories=Office;TextEditor;
EOF
    command -v update-desktop-database >/dev/null 2>&1 \
      && update-desktop-database "$desktop_dir" >/dev/null 2>&1 || true

    info "installed ${tag} to ${dest_dir}/${BIN_NAME} (menu entry written)"
    case ":${PATH}:" in
      *":${dest_dir}:"*) info "launch it with: ${BIN_NAME}" ;;
      *) info "add ${dest_dir} to your PATH to launch it with: ${BIN_NAME}" ;;
    esac
    ;;
esac

info "done."
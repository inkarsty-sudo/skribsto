#!/usr/bin/env bash
#
# Skribsto — universal Linux installer.
#
#   bash install.sh                newest release; native package (.deb/.rpm)
#                                  when your distro has one, AppImage otherwise
#   bash install.sh --appimage     force the portable AppImage (no sudo)
#   bash install.sh --version v0.2.0
#   bash install.sh --uninstall    remove whatever a previous run installed
#   bash install.sh --help
#
# Reads the public GitHub releases API; export GITHUB_TOKEN if the repository
# is private. Nothing is compiled: this only downloads and installs a bundle
# that CI already built. Safe to pipe: curl -fsSL <url>/install.sh | bash

set -euo pipefail

REPO="inkarsty-sudo/skribsto"
BIN_NAME="skribsto"
BIN_DIR="${SKRIBSTO_BIN_DIR:-${HOME}/.local/bin}"
DESKTOP_FILE="${HOME}/.local/share/applications/${BIN_NAME}.desktop"

die() { printf 'install: %s\n' "$*" >&2; exit 1; }
info() { printf 'install: %s\n' "$*"; }

# unattended-upgrades claims the dpkg lock for minutes right after boot, and
# a bare `apt-get install` dies on the spot. Probe once so the user knows why
# the install might pause, then let apt itself wait the lock out via
# DPkg::Lock::Timeout (apt >= 2.4 — every distro new enough to carry
# libwebkit2gtk-4.1; on older apt the option is ignored, harmlessly).
DPKG_LOCK_TIMEOUT=600
wait_for_package_lock() {
  command -v apt-get >/dev/null 2>&1 || return 0
  local probe
  if probe="$($sudo apt-get check 2>&1)"; then
    return 0
  fi
  case "$probe" in
    *"Could not get lock"*)
      info "the package manager is busy — likely unattended-upgrades after boot."
      info "waiting for the dpkg lock (up to ${DPKG_LOCK_TIMEOUT}s); this is normal, no action needed."
      ;;
  esac
  return 0
}

FORCE_APPIMAGE=0
UNINSTALL=0
VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    --appimage) FORCE_APPIMAGE=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --version)
      VERSION="${2:?--version needs a tag, e.g. v0.2.0}"
      shift
      ;;
    --help | -h)
      cat <<'USAGE'
Skribsto — universal Linux installer.

  bash install.sh                newest release; .deb/.rpm when your distro
                                 has one, portable AppImage otherwise
  bash install.sh --appimage     force the portable AppImage (no sudo)
  bash install.sh --version vX   install a specific release tag
  bash install.sh --uninstall    remove a previous install
  bash install.sh --help         this text

Environment:
  GITHUB_TOKEN      required when the repository is private
  SKRIBSTO_BIN_DIR  where the AppImage lands (default ~/.local/bin)
USAGE
      exit 0
      ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
  shift
done

command -v curl >/dev/null 2>&1 || die "curl is required"

sudo=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  sudo="sudo"
fi

# --- uninstall: the mirror image of everything this script can install -----
if [ "$UNINSTALL" -eq 1 ]; then
  removed=0
  if [ -e "${BIN_DIR}/${BIN_NAME}" ]; then
    rm -f "${BIN_DIR}/${BIN_NAME}"
    removed=1
  fi
  if [ -e "$DESKTOP_FILE" ]; then
    rm -f "$DESKTOP_FILE"
    removed=1
  fi
  if command -v dpkg >/dev/null 2>&1 && dpkg -s "$BIN_NAME" >/dev/null 2>&1; then
    [ -n "$sudo" ] || die "removing the package needs root"
    $sudo apt-get -o "DPkg::Lock::Timeout=${DPKG_LOCK_TIMEOUT}" remove -y "$BIN_NAME"
    removed=1
  elif command -v rpm >/dev/null 2>&1 && rpm -q "$BIN_NAME" >/dev/null 2>&1; then
    [ -n "$sudo" ] || die "removing the package needs root"
    if command -v dnf >/dev/null 2>&1; then
      $sudo dnf remove -y "$BIN_NAME"
    else
      $sudo rpm -e "$BIN_NAME"
    fi
    removed=1
  fi
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
  fi
  [ "$removed" -eq 1 ] && info "removed." || die "nothing installed to remove"
  exit 0
fi

# --- which release, which asset --------------------------------------------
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

# Verify a download against the release's SHA256SUMS before it touches the
# system. Releases without the file (anything older than the checksums era)
# warn and continue — the asset still arrives over TLS from GitHub — but a
# MISMATCH always aborts: that is the entire point of the check.
verify_bundle() {
  local file="$1" base sums expected actual
  base="$(basename "$file")"
  sums="${tmp}/SHA256SUMS"
  if ! curl -fsSL --retry 1 "${auth[@]}" -o "$sums" \
      "https://github.com/${REPO}/releases/download/${tag}/SHA256SUMS" 2>/dev/null; then
    info "warning: no SHA256SUMS published for ${tag} — skipping verification"
    return 0
  fi
  expected="$(awk -v f="$base" '$2 == f { print $1; exit }' "$sums")"
  if [ -z "$expected" ]; then
    info "warning: $base is not listed in SHA256SUMS — skipping verification"
    return 0
  fi
  actual="$(sha256sum "$file" | awk '{ print $1 }')"
  if [ "$actual" != "$expected" ]; then
    die "checksum MISMATCH for $base (expected $expected, got $actual) — refusing to install. Please report this at https://github.com/${REPO}/issues"
  fi
  info "checksum verified: $base"
}

# --- which install path -----------------------------------------------------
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
# mktemp dirs are 0700; apt's sandbox user `_apt` then cannot read the
# downloaded bundle and falls back to "unsandboxed as root" (an N: notice).
# The bundle is a public release artifact, so let the sandbox in.
chmod 755 "$tmp"

case "$family" in
  deb | rpm)
    [ -n "$sudo" ] || [ "$(id -u)" -eq 0 ] || die "system packages need root (re-run with sudo)"
    asset="$(pick "$family")"
    [ -n "$asset" ] || die "no .${family} asset on ${tag} — retry with --appimage"
    file="${tmp}/$(basename "$asset")"
    info "downloading ${tag} (${family})…"
    curl -fsSL --retry 2 -o "$file" "$asset"
    verify_bundle "$file"
    if [ "$family" = "deb" ]; then
      wait_for_package_lock
      if ! $sudo apt-get -o "DPkg::Lock::Timeout=${DPKG_LOCK_TIMEOUT}" install -y "$file"; then
        info ""
        info "if the error above mentions a lock, unattended-upgrades is still"
        info "running — wait a minute and re-run the install command; retrying is safe."
        info "if it never clears: sudo systemctl stop apt-daily-upgrade.service,"
        info "then sudo dpkg --configure -a, then re-run this installer."
        info "want it right now without apt? re-run with: --appimage"
        exit 1
      fi
    elif command -v dnf >/dev/null 2>&1; then
      $sudo dnf install -y "$file"
    else
      $sudo zypper install -y "$file"
    fi
    info "installed ${tag} — launch it as “Skribsto” from your menu."
    ;;
  appimage)
    asset="$(pick AppImage)"
    [ -n "$asset" ] || die "no .AppImage asset on ${tag}"
    file="${tmp}/$(basename "$asset")"
    info "downloading ${tag} (AppImage)…"
    curl -fsSL --retry 2 -o "$file" "$asset"
    verify_bundle "$file"

    # Tauri AppImages still lean on the system webkit runtime.
    if ! ldconfig -p 2>/dev/null | grep -q "libwebkit2gtk-4.1"; then
      info "warning: webkit2gtk-4.1 not found; the AppImage needs it at runtime:"
      info "  Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1"
      info "  Fedora:        sudo dnf install webkit2gtk4.1 gtk3 libappindicator-gtk3"
    fi

    mkdir -p "$BIN_DIR"
    install -m 0755 "$file" "${BIN_DIR}/${BIN_NAME}"

    # A menu entry, so the AppImage shows up beside packaged apps.
    mkdir -p "$(dirname "$DESKTOP_FILE")"
    cat >"$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=Skribsto
Comment=Local-first novel-writing studio
Exec=${BIN_DIR}/${BIN_NAME} %U
Terminal=false
Categories=Office;TextEditor;
EOF
    if command -v update-desktop-database >/dev/null 2>&1; then
      update-desktop-database "$(dirname "$DESKTOP_FILE")" >/dev/null 2>&1 || true
    fi

    info "installed ${tag} to ${BIN_DIR}/${BIN_NAME} (menu entry written)"
    case ":${PATH}:" in
      *":${BIN_DIR}:"*) info "launch it with: ${BIN_NAME}" ;;
      *) info "add ${BIN_DIR} to your PATH to launch it with: ${BIN_NAME}" ;;
    esac
    ;;
esac

info "done."
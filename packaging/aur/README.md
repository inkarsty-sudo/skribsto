# AUR packaging

An AppImage-based package for the Arch User Repository. It installs the
release bundle (verified against `SHA256SUMS`-published builds) plus a
desktop entry and a `skribsto` wrapper.

## Build locally

```bash
cd packaging/aur
updpkgsums          # pin the hashes for the current pkgver (pacman-contrib)
makepkg -si
```

## Publish to the AUR

Publishing needs *your* AUR account (this repo has none):

```bash
git clone ssh://aur@aur.archlinux.org/skribsto.git /tmp/aur-skribsto
cp PKGBUILD skribsto.desktop /tmp/aur-skribsto/
cd /tmp/aur-skribsto
makepkg --printsrcinfo > .SRCINFO
git add PKGBUILD skribsto.desktop .SRCINFO
git commit -m "skribsto ${pkgver}-1"
git push
```

## Bumping a release

1. Update `pkgver` in `PKGBUILD`.
2. `updpkgsums` to re-pin the AppImage hash.
3. Regenerate `.SRCINFO` (`makepkg --printsrcinfo > .SRCINFO`) and push.

The icon and desktop file are sourced from the tagged repo so they always
match the release.

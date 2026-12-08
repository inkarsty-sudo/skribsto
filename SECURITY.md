# Security policy

## Reporting a vulnerability

Please report security issues **privately**, not in the public tracker:

- GitHub → **Security → Report a vulnerability** (private vulnerability
  reporting), or
- open a GitHub security advisory draft for this repository.

Include the affected version/commit, reproduction steps, and impact. You
should get an acknowledgement within a few days; confirmed issues are
fixed on `main` and credited in the release notes unless you prefer to
stay anonymous.

## What to expect from Skribsto's posture

Skribsto is local-first: your manuscript is plain Markdown plus a SQLite
index on your own machine.

- **No telemetry, no server.** Nothing in the book leaves the device
  unless *you* configure it: an AI provider, sync, export, or a share.
- **Secrets stay on-device.** AI provider keys and sync credentials are
  stored in the local app database and are never written into exports,
  logs, or sync payloads.
- **LAN/Wi-Fi sharing is end-to-end encrypted** (X25519 key agreement +
  ChaCha20-Poly1305, with a short authentication string you compare
  out-of-band). See `docs/wifi-share.md` for the protocol.
- **Plugins are full-trust local scripts** under `<book>/plugins/`.
  Only install plugins from sources you trust — the plugin API exposes
  no secrets, but a plugin runs with the app's own permissions.
- **At-rest protection:** projects are plain Markdown + SQLite on your
  device — rely on your OS/disk encryption. A project passphrase lock
  (encrypting the book at rest, passphrase never stored) is on the
  roadmap (item 22) and not yet shipped.

## Supported versions

Fixes land on `main` and ship with the latest tagged release (`v0.x`).
Please upgrade — older releases do not receive backports.

# Wi-Fi book sharing — protocol v1

Encrypted device-to-device transfer of a whole book over the local
network. The desktop app implements both sides today; the upcoming
Android app implements the receiver (and later the sender) against this
specification. All primitives are libsodium-equivalent so stock mobile
crypto libraries can speak the protocol.

## Roles and discovery

* **Sender** starts a one-shot TCP listener on `0.0.0.0:<ephemeral>` and
  displays a **connection code** — `host:port` (LAN IPv4, e.g.
  `192.168.1.5:52123`).
* **Receiver** dials that address (entered by the user; mDNS discovery
  may come later, it is not part of the protocol).

One session transfers one book, then both sides close.

## Handshake

```
receiver ── TCP connect ──▶ sender

receiver → sender :  "SKR1" || epk_r        (4 magic bytes + 32-byte X25519 public key)
sender   → receiver:  "SKR1" || epk_s

shared   = X25519(epk_priv, peer_epk)       (32 bytes)
session  = HMAC-SHA256(key = shared,
                       message = "skribsto-share-v1" || "payload")
                                              → 32-byte key
```

The session KDF is a single keyed HMAC: the ECDH output (uniform,
32 bytes) sits in the MAC key position — the standard PRF usage — over
the protocol salt concatenated with the context label. Android equivalent:
`Mac.getInstance("HmacSHA256")` keyed with `shared`, absorbing
`"skribsto-share-v1" || "payload"`.

Keys are **ephemeral**: a fresh X25519 key pair per session, never
stored, never reused.

## Security code (SAS)

Both sides display:

```
SAS = uppercase_hex(SHA-256(shared)[0..3]) formatted as "XXXX-XX"
```

The receiver does not simply press "confirm": **the receiver must TYPE
the sender's security code** into their device. The sender compares the
typed value (over the just-authenticated channel) with the SAS it
displays, and answers `OK` — or `ABORT`s and stops. **A mismatch means
an active man-in-the-middle (or a misread) — cancel immediately.**
Nothing is transferred until that exchange succeeds. The typed code is
the authentication step: the connection code alone only gets you to *a*
device, the SAS — which only the right device can produce — proves it
is *the* device.

## Transfer

```
receiver → sender :  "CODE:<sas>"                  (typed by the receiver)
sender   → receiver:  "OK" | "ABORT"
sender   → receiver:  nonce(12) || ChaCha20-Poly1305(key, nonce, payload, AAD)
```

* AEAD: **ChaCha20-Poly1305-IETF** (12-byte nonce, 16-byte tag).
* `AAD = "skribsto-share-v1"` — binds ciphertext to this protocol.
* Nonce: 12 fresh random bytes per message (random nonce is safe for
  ChaCha20 at these volumes).
* Framing on the wire: `u32 big-endian length` + body, for every message
  (including `SKR1` and `CODE:`). Frame cap 70 MB; raw payload cap 50 MB.

## Payload (plaintext before encryption)

```json
{
  "format": "skribsto-share",
  "version": 1,
  "meta": { "…project.json contents, camelCase…" },
  "files": [
    { "path": "manuscript/chapter-01.md", "data": "<base64>" },
    { "path": "assets/cover.png", "data": "<base64>" }
  ]
}
```

* `meta` is the sender's `project.json` (title, author, imprint, …).
* `files` excludes `project.json` (it travels as `meta`) and everything
  bundle sync excludes (`target/`, `.git/`, `exports/`, `*.db*`, …).
* `data` is base64 so binary assets (covers) travel uniformly.

## Receiver apply rules

1. Validate `format`/`version`; refuse anything else.
2. Reset `meta.syncId = null`, set `createdAt`/`updatedAt` to now — a
   received copy is a **new book**, never a sync peer of the sender.
3. Create `<chosen folder>/<sanitized title>` (collision suffix `-2`,
   `-3`, …).
4. Every `path` is validated against traversal (`..`, absolute, symlink
   escape) before touching disk — same guard as bundle sync.
5. Rebuild the document index from disk (the SQLite index and `.codex`
   are never transferred; they are derived data).

## Timeouts

| Phase            | Limit  |
|------------------|--------|
| accept (sender)  | 5 min  |
| handshake        | 15 s   |
| code wait        | 5 min  |
| code reply       | 15 s   |
| connect (receiver)| 8 s   |
| payload receive  | 120 s  |

## Threat model (v1)

* **Passive eavesdropper** on the Wi-Fi: sees only ephemeral public keys
  and AEAD ciphertext — cannot read the book.
* **Active MITM**: can complete two handshakes, but the two SAS values
  differ; the receiver must type the sender's code, and the sender
  verifies it over the channel, so the MITM never gets a payload.
  (Rate-limiting brute force of a *recorded* handshake is unnecessary
  because the code check happens before any payload is sent — an
  attacker who waits for the payload learns nothing without the session
  key, and cannot substitute their own without changing both SAS
  values.)
* **Malicious payload**: paths are untrusted input — `safe_join`
  applies; the payload cap bounds memory.

## Not in v1

* Bluetooth transport (the payload/handshake are transport-agnostic —
  Android can carry the same frames over Bluetooth sockets later).
* Multi-book batches, resume after interruption, mDNS discovery.

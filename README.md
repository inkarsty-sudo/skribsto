<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Skribsto icon" width="128" />
</p>

# Skribsto

[![CI](https://github.com/inkarsty-sudo/skribsto/actions/workflows/ci.yml/badge.svg)](https://github.com/inkarsty-sudo/skribsto/actions/workflows/ci.yml)
[![Release](https://github.com/inkarsty-sudo/skribsto/actions/workflows/release.yml/badge.svg)](https://github.com/inkarsty-sudo/skribsto/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/inkarsty-sudo/skribsto)](https://github.com/inkarsty-sudo/skribsto/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Local-first, open-architecture novel-writing studio for Linux, Windows, macOS, and Android.**

> **⚠️ This software is beta.** Skribsto is pre-1.0. Features move fast,
> labels may change, and a rough edge here and there is expected. Your
> manuscripts are plain Markdown files in a folder you chose — the data is
> safe — but until 1.0, keep ordinary backups of that folder anyway.

CI runs the typechecker, the frontend unit tests (Web Worker detector,
i18n contract), the production build, the Rust suite, and full
Windows/macOS bundle builds on every push.

<p align="center">
  <img src="docs/demo.gif" alt="Skribsto demo — launcher, writing view, corkboard, story graph, health, split view" width="900" />
</p>

Skribsto aims to rival Scrivener / Novelcrafter / Ulysses / Sudowrite with:

1. A rock-solid, distraction-free long-form writing studio (TipTap /
   ProseMirror) with corkboard, outliner, scrivenings, timeline, split
   view and focus modes.
2. Instant, zero-latency local prose analysis — the *Unnatural Text
   Detector* runs in a Web Worker and never touches the network.
3. Deep AI features for **local LLMs (Ollama / llama.cpp / LM Studio)**
   *and* **cloud APIs (OpenAI, Anthropic, Gemini, OpenRouter)** — you plug
   in your own provider and API key; keys live in the OS keyring (macOS
   Keychain, Windows Credential Manager, Linux Secret Service — with a
   0600 file fallback), never in your novel folder, and **Inspect prompt**
   shows exactly what is sent.
4. Native performance and full data ownership on every platform: manuscripts are plain
   **Markdown + YAML frontmatter**; metadata/search live in a rebuildable
   **SQLite (FTS5)** index. See the [data format reference](docs/data-format.md).
5. Story intelligence: Story Bible with auto-linking, story graph, health
   dashboard, continuity guardian, plot blueprints, what-if simulator,
   cross-book universe — and a **plugin system** for your own commands and
   export hooks.

Every release ships **Linux** (.deb / .rpm / .AppImage + `install.sh`),
**Windows** (.msi / NSIS setup), **macOS** (universal .dmg — Apple
Silicon and Intel), and an **Android** APK (aarch64).

---

## Screenshots

**Launcher** — your shelf of novels:

![Launcher](docs/screenshots/01-launcher.png)

**Writing view** — the page, the binder, the inspector:

![Writing view](docs/screenshots/02-editor.png)

**Codex entry** — characters and places with portraits:

![Codex entry](docs/screenshots/03-codex-entry.png)

**Corkboard** — scenes as cards, with today's words beside them:

![Corkboard](docs/screenshots/04-corkboard.png)

**Outliner** — the whole manuscript as a table, next to the prose inspector:

![Outliner](docs/screenshots/05-outliner.png)

**Scrivenings** — read a scene as one page, with draft branches:

![Scrivenings](docs/screenshots/06-scrivenings-branches.png)

**Timeline** — chapters, statuses and POV at a glance, with the AI chat:

![Timeline](docs/screenshots/07-timeline-chat.png)

**Story graph** — characters, places and how they connect:

![Story graph](docs/screenshots/08-graph.png)

**What-if simulator** — test a change before you write it:

![What-if simulator](docs/screenshots/09-whatif.png)

**Story health** — draft progress, gaps, and this session's AI findings:

![Story health](docs/screenshots/10-health.png)

**Gallery** — the codex as a visual wall:

![Gallery](docs/screenshots/11-gallery.png)

**Split view** — two documents side by side:

![Split view](docs/screenshots/12-split.png)

---

## Install

Nothing to compile. Every release publishes Linux, Windows, macOS, and
Android bundles **with a `SHA256SUMS` file** covering all of them —
grab yours from the [latest release](https://github.com/inkarsty-sudo/skribsto/releases/latest):

| Platform | Get |
|---|---|
| **Windows** | `Skribsto_<ver>_x64_en-US.msi` or `Skribsto_<ver>_x64-setup.exe` — both unsigned; SmartScreen asks once on first launch |
| **macOS** | `Skribsto_<ver>_universal.dmg` (Apple Silicon + Intel) — unsigned; right-click → Open the first time (Gatekeeper) |
| **Android** | `skribsto-<tag>-android-aarch64.apk` (debug-signed) — enable *install unknown apps* for your installer, then open it |
| **Linux** | the one-liner below, or any bundle from the release page |

### Linux

The installer downloads the checksum and verifies the bundle before
installing:

```bash
curl -fsSL https://raw.githubusercontent.com/inkarsty-sudo/skribsto/main/install.sh | bash
```

Or run it from a clone, with options:

```bash
bash install.sh                 # newest release, native package when possible
bash install.sh --appimage      # portable, no sudo, lands in ~/.local/bin
bash install.sh --version v0.9.0
```

What the script does per distro:

| Your system | What happens |
|---|---|
| Debian / Ubuntu | downloads the `.deb`, **verifies its checksum**, `apt install`s it with dependencies |
| Fedora / RHEL / SUSE | downloads the `.rpm`, **verifies its checksum**, `dnf`/`zypper` installs it |
| anything else | verifies and installs the `.AppImage` to `~/.local/bin/skribsto` + a menu entry |

The AppImage route needs the system webkit runtime (any distro that can
run GTK apps has it); the script warns with the exact package names if it
is missing. On a private repo, `export GITHUB_TOKEN=…` before running it.

**AUR:** an AppImage-based PKGBUILD lives in [`packaging/aur/`](packaging/aur/);
publish it to the AUR with your own account, or build it locally with
`makepkg -si`.

Building from source instead: see [build dependencies](#build-dependencies)
below — that path is for contributors, not readers.

---

## Alternatives and comparison

Honest version: Skribsto is pre-1.0; the commercial tools are more
polished in places. Here is where each one actually wins.

| | **Skribsto** | Scrivener | Novelcrafter | Manuskripter | Sudowrite |
|---|---|---|---|---|---|
| **Price** | free, MIT | one-time ≈ $59 | subscription | free, GPL | subscription |
| **Platform** | Linux, Windows, macOS, Android | macOS, Windows | any OS (web) | Win/mac/Linux | any OS (web) |
| **Your data** | plain Markdown + YAML folder you own | proprietary package (exports well) | cloud-first, exports | plain-ish folder | cloud only |
| **AI** | *bring your own*: Ollama local or any API key; **Inspect prompt** shows every token sent | none built in | BYOK with the richest AI toolbox | none built in | built-in cloud AI, metered |
| **Offline writing** | fully (AI optional) | fully | editor works offline-ish | fully | no — needs the web |
| **Open source** | yes (MIT) | no | no | yes (GPL) | no |
| **Standouts** | local-first, plugins, story graph/health/what-if, native on every platform | mature outlining & Compile | best-in-class AI brainstorming UI | free & private | polished prose rewrites |

Pick Scrivener if you need battle-tested outlining on macOS/Windows today.
Pick Novelcrafter if you live in the browser and want managed AI features.
Pick Manuskripter if you want free + offline and don't mind an older UI.
Pick Sudowrite if you want AI prose in your browser and don't mind the
cloud. Pick Skribsto if you want **your files, your keys, your machine** —
and you're happy driving pre-1.0 software natively.

---

## Privacy & AI

Skribsto has **no telemetry, no analytics, no update pings, no crash
reporters.** The app talks to exactly two kinds of endpoints: your files
on disk, and — only when *you* press an AI button — the provider *you*
configured. The prose detector, spellcheck, search and all planning views
run entirely locally.

**API keys** live in the OS keyring — macOS Keychain, Windows
Credential Manager, Linux Secret Service — with a 0600 file fallback.
only as the `Authorization` header to your configured provider — never
into a prompt, never into the novel folder, never into logs, never read
back out by the app.

What each AI feature sends:

| You press | What leaves your machine |
|---|---|
| **Chat** | your question + conversation history + an assembled context: Style DNA, book facts (title, author, genre…), Story Bible names/summaries, and the manuscript passages matching your question — all inside a **6,000-token budget** |
| **Inspect prompt** | *nothing* — it shows you the exact payload above, token by token, **before** you send it |
| **Rewrite / Continue** | your selection (or the paragraph at the caret) + Style DNA |
| **Audit / Editorial Board / Continuity Guardian** | the open page + the Story Bible material relevant to the check |
| **What-if Simulator** | Story Bible facts, knowledge-matrix states, an outline summary, and your hypothesis |
| **Plot suggestions** | the outline's titles and structure |
| **Prose detector / search / stats** | **nothing** — local, always |

Never sent: the whole manuscript (only budgeted matches), private notes
and traits of linked books, API keys inside payloads, or anything at all
while you're just writing.

Cloud sync is **off unless you enable it**, and then it goes to *your*
Supabase project — not ours. There is no Skribsto server.

---

## Tech stack

| Layer | Choice |
|---|---|
| Desktop shell | Tauri v2 (Rust) — Linux, Windows, macOS |
| Mobile | Tauri v2 Android (aarch64 APK, minSdk 24) |
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS |
| Editor engine | TipTap v2 (ProseMirror) with custom decorations |
| State | Zustand (sliced stores) |
| UI primitives | Radix UI patterns + lucide-react |
| Drag & drop | @dnd-kit |
| Storage | Markdown files (source of truth) + SQLite/FTS5 via `rusqlite` (bundled, FTS5 compiled in) |
| AI streaming | Rust `reqwest` + SSE/NDJSON → Tauri Channel |
| Secrets | OS keyring via `keyring` (Keychain / Credential Manager / Secret Service), 0600 file fallback |
| Tests | vitest (detector, i18n) + `cargo test` (db, export, errors) |

## Documentation

| Doc | What's in it |
|---|---|
| [Tutorial](docs/tutorial.md) | first run, from empty machine to shipped chapter |
| [Troubleshooting](docs/troubleshooting.md) | install locks, checksums, providers, index rebuilds |
| [Data format](docs/data-format.md) | `project.json`, frontmatter fields, index — the open-architecture contract |
| [Roadmap](docs/ROADMAP.md) | planned and shipped work |
| [Contributing](CONTRIBUTING.md) | dev setup, house rules, PR checklist |
| [Changelog](CHANGELOG.md) | what changed in each release |

## Build dependencies

Windows and macOS need only **Rust + Node** — `npm run tauri build`
produces the native bundles with no extra system libraries. On Linux,
run the checker (prints what's missing plus the exact install command for your distro):

```bash
npm run check:deps        # or: bash scripts/check-deps.sh
```

<details>
<summary>Ubuntu / Debian</summary>

```bash
sudo apt update
sudo apt install -y build-essential curl wget file \
  libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev \
  libayatana-appindicator3-dev librsvg2-dev
```
</details>

<details>
<summary>Fedora</summary>

```bash
sudo dnf install -y gcc curl wget file openssl-devel \
  webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel \
  librsvg2-devel at-spi2-atk
```
</details>

<details>
<summary>Arch</summary>

```bash
sudo pacman -S --needed base-devel curl wget file openssl \
  webkit2gtk-4.1 librsvg
```
</details>

Rust (if not installed): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`

## Quickstart

```bash
npm ci               # frontend dependencies
npm run tauri dev    # launch the desktop app with hot reload
```

Other useful commands:

```bash
npm run typecheck    # TypeScript strict check
npm test             # vitest: prose detector + i18n contract
npm run build        # production frontend build (dist/)
npm run dev          # frontend only, in a browser (preview mode)
npm run icons        # regenerate the icon set from src-tauri/app-icon.png
python3 scripts/check-ipc-contracts.py   # Rust commands vs TS payloads
cd src-tauri && cargo check    # Rust type-check
cd src-tauri && cargo test     # run Rust unit tests
npm run tauri build            # bundle for this platform (deb/rpm/AppImage · msi/nsis · dmg)
```

## Project layout

```text
skribsto/
├── src/                      # React + TypeScript frontend
│   ├── components/           # ai · binder · codex · editor · inspector ·
│   │                         # launcher · layout · sync · ui · views · workspace
│   ├── lib/                  # tauri invoke wrappers, i18n (en/fr), epub+docx
│   │                         # zip, prose/ (detector), diff, spellcheck, plugins
│   ├── stores/               # Zustand slices (project, codex, ai, plot, …)
│   ├── workers/proseWorker.ts# Web Worker entry for the local detector
│   ├── styles/               # globals.css (design system) + themes.css (5 themes)
│   └── types/index.ts        # TS contracts mirroring src-tauri/src/models.rs
├── src-tauri/                # Rust backend
│   ├── tauri.conf.json       # window, bundle targets (all platforms), icons
│   ├── gen/android/          # Gradle project behind the release APK
│   ├── capabilities/         # Tauri v2 permission capabilities
│   └── src/
│       ├── main.rs / lib.rs  # entry + Tauri wiring (XDG init, AppState, commands)
│       ├── error.rs          # unified serializable AppError { code, message }
│       ├── models.rs         # wire structs (1:1 with src/types/index.ts)
│       ├── ai/               # providers, context assembly (Inspect prompt),
│       │                     # audit · board · continuity · plot · whatif
│       ├── commands/         # #[tauri::command] surface (project, document,
│       │                     # export, codex, publishing, plugins, …)
│       ├── db/               # connections, migration runner, numbered SQL
│       └── fs/               # Markdown + YAML frontmatter I/O
├── docs/                     # tutorial, troubleshooting, data format, roadmap,
│                             # screenshots
├── scripts/                  # check-ipc-contracts.py, check-deps.sh, gen-icons.mjs
├── packaging/aur/            # PKGBUILD for the AUR
├── .github/                  # ci + release workflows, issue templates
├── install.sh                # checksum-verifying one-line installer
└── README · CONTRIBUTING · CHANGELOG · LICENSE
```

## Design direction

The interface is deliberately **not** a dashboard. It reads like a
well-set book: a title-page shelf instead of a project grid, hairline
rules instead of boxed cards, serif display type for prose and titles,
and copy with a human voice ("The shelf is empty." / "Nothing in the
manuscript answers to that."). Themes swap live via CSS custom
properties; nothing is hardcoded per theme.

## Packaging & release

The icon pipeline is `src-tauri/app-icon.png` (1024×1024, the pen-and-S
mark) → `npm run icons` → the full set in `src-tauri/icons/`.

Bundles are configured in `src-tauri/tauri.conf.json`
(`targets: "all"` → `.deb`/`.rpm`/`.AppImage` on Linux, `.msi`/NSIS on
Windows, `.app`/`.dmg` on macOS). Cutting a release:

```bash
git tag v0.9.0 && git push origin v0.9.0
```

The `release` workflow builds the Linux bundles on `ubuntu-22.04`, the
Windows bundles on `windows-latest`, a universal macOS binary on
`macos-latest`, and the Android APK — then a final job regenerates
**`SHA256SUMS`** over *every* asset and publishes everything on the
tag — publishing (rather than drafting) is what makes `install.sh`, the
`releases/latest` API, and checksum verification work. Locally,
`npm run tauri build` produces the same bundles under
`src-tauri/target/release/bundle/`.

Release binaries are checksummed but **not yet GPG-signed** — signing
needs a maintainer key in CI secrets; contributions to that setup are
welcome (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## License

[MIT](LICENSE) — © 2026 Skribsto contributors.

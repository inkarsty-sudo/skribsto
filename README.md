# Skribsto

**Local-first, open-architecture novel-writing studio for Linux.**
(A.k.a. the "Codex" master prompt — this repo is the implementation.)

Skribsto aims to rival Scrivener / Novelcrafter / Ulysses / Sudowrite with:

1. A rock-solid, distraction-free long-form writing studio (TipTap / ProseMirror).
2. Instant, zero-latency local prose analysis — the *Unnatural Text Detector*.
3. Deep AI features for **local LLMs (Ollama / llama.cpp / LM Studio)** *and*
   **cloud APIs (OpenAI, Anthropic, Gemini, OpenRouter)** — you plug in your own
   provider and API key; keys live in the Linux keyring, never in your novel folder.
4. Native Linux performance and full data ownership: manuscripts are plain
   **Markdown + YAML frontmatter**; metadata/search live in a rebuildable
   **SQLite (FTS5)** index.

---

## Install

Nothing to compile. Every release ships `.deb`, `.rpm`, and a portable
`.AppImage`; one script picks the right one for your machine:

```bash
curl -fsSL https://raw.githubusercontent.com/inkarsty-sudo/skribsto/main/install.sh | bash
```

Or run it from a clone, with options:

```bash
bash install.sh                 # newest release, native package when possible
bash install.sh --appimage      # portable, no sudo, lands in ~/.local/bin
bash install.sh --version v0.2.0
```

What the script does per distro:

| Your system | What happens |
|---|---|
| Debian / Ubuntu | downloads the `.deb`, `apt install`s it with dependencies |
| Fedora / RHEL / SUSE | downloads the `.rpm`, `dnf`/`zypper` installs it |
| anything else | installs the `.AppImage` to `~/.local/bin/skribsto` + a menu entry |

The AppImage route needs the system webkit runtime (any distro that can run
GTK apps has it); the script warns with the exact package names if it is
missing. On a private repo, `export GITHUB_TOKEN=…` before running it.

Building from source instead: see [Linux build dependencies](#linux-build-dependencies)
below — that path is for contributors, not readers.

---

## Tech stack

| Layer | Choice |
|---|---|
| Desktop shell | Tauri v2 (Rust) |
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS |
| Editor engine | TipTap v2 (ProseMirror) with custom decorations |
| State | Zustand (sliced stores) |
| UI primitives | Radix UI patterns + lucide-react |
| Drag & drop | @dnd-kit |
| Storage | Markdown files (source of truth) + SQLite/FTS5 via `rusqlite` (bundled, FTS5 compiled in) |
| AI streaming | Rust `reqwest` + SSE/NDJSON → Tauri Channel |
| Secrets | Linux Secret Service via `keyring`, 0600 XDG-file fallback |

## Linux build dependencies

Run the checker (prints what's missing plus the exact install command for your distro):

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
npm install          # frontend dependencies
npm run tauri dev    # launch the desktop app with hot reload
```

Other useful commands:

```bash
npm run typecheck    # TypeScript strict check
npm run build        # production frontend build (dist/)
npm run dev          # frontend only, in a browser (preview mode)
npm run icons        # regenerate the icon set from src-tauri/app-icon.png
cd src-tauri && cargo check    # Rust type-check
cd src-tauri && cargo test     # run Rust unit tests (migrations, errors)
npm run tauri build            # bundle .deb / .rpm / .AppImage
```

### Packaging & release

The icon pipeline is `src-tauri/app-icon.png` (1024×1024, the pen-and-S mark)
→ `npm run icons` → the full set in `src-tauri/icons/` (icns, ico, pngs). The
mark lives at the computer level only — dock, taskbar, window icon — never
inside the writing surface.

Linux bundles are configured in `src-tauri/tauri.conf.json` (`.deb`, `.rpm`,
`.AppImage`, with the webkit/GTK runtime dependencies spelled out). Cutting a
release is one command:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

The `release` workflow builds all three bundles on `ubuntu-22.04` and
**publishes** them on the tag — publishing (rather than drafting) is what
makes `install.sh` and the `releases/latest` API work. Locally,
`npm run tauri build` produces the same bundles under
`src-tauri/target/release/bundle/`.

## Project layout

```text
skribsto/
├── src/                      # React frontend
│   ├── App.tsx               # Phase 1 verification shell (→ full app in Phase 3)
│   ├── lib/tauri.ts          # typed invoke() wrappers
│   ├── types/index.ts        # TS contracts mirroring src-tauri/src/models.rs
│   └── styles/
│       ├── globals.css       # Tailwind layers + editor basics
│       └── themes.css        # 5 themes + diagnostic underline hooks
├── src-tauri/                # Rust backend
│   ├── tauri.conf.json       # window, bundle targets (deb/rpm/AppImage), icons
│   ├── capabilities/         # Tauri v2 permission capabilities
│   └── src/
│       ├── main.rs / lib.rs  # entry + Tauri wiring (XDG init, AppState)
│       ├── error.rs          # unified serializable AppError { code, message }
│       ├── models.rs         # wire structs (1:1 with src/types/index.ts)
│       ├── db/
│       │   ├── mod.rs        # XDG paths, connections, migration runner
│       │   ├── queries.rs    # introspection/status queries
│       │   └── migrations/   # numbered SQL migrations (001_core_schema.sql)
│       └── commands/         # #[tauri::command] surface (system.rs today)
└── scripts/
    ├── check-deps.sh         # Linux dependency checker/installer hints
    └── gen-icons.mjs         # placeholder icon generator (zero deps)
```

## Design direction

The interface is deliberately **not** a dashboard. It reads like a well-set
book: a title-page shelf instead of a project grid, hairline rules instead of
boxed cards, serif display type for prose and titles, and copy with a human
voice ("The shelf is empty." / "Nothing in the manuscript answers to that.").
Themes swap live via CSS custom properties; nothing is hardcoded per theme.

## Data architecture (per novel)

```text
MyNovel/
├── project.json              # title, author, targets, style DNA — NO API keys
├── manuscript/               # ULID-named .md files with YAML frontmatter
├── codex/                    # Story Bible entries (.md) + assets/
├── .codex/
│   └── index.db              # SQLite: FTS5 search, snapshots, stats, chats
└── exports/                  # compiled MD/EPUB/DOCX/PDF output
```

Markdown is the source of truth: delete `index.db` and the app rebuilds the
index from the files. API keys are stored in the Linux keyring / XDG config,
so a novel folder is safe to sync via Git/Syncthing/Nextcloud.

## Build roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation, scaffolding, Linux setup, SQLite migrations | ✅ done |
| 2 | Local-first storage, projects, Binder CRUD, FTS5 search | ✅ done |
| 3 | Literary editor, 3-pane workspace, themes, writing modes | ✅ done |
| 4 | Corkboard, Outliner, Scrivenings, Story Bible + auto-linking | ✅ done |
| 5 | Unnatural Text Detector — Tier 1 local heuristics (Web Worker) | ✅ done |
| 6 | Rust AI engine: providers (yours!), keyring, smart context | ✅ done |
| 7 | Inline rephrase/diff, continue-writing, Tier 2 AI auditor | ✅ done |
| 8 | Snapshots + diff viewer, export pipeline, Linux packaging | ✅ done |

## License

TBD by the repo owner.

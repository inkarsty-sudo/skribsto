<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Skribsto icon" width="128" />
</p>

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

> **⚠️ This software is beta.** Skribsto is pre-1.0. Features move fast,
> labels may change, and a rough edge here and there is expected. Your
> manuscripts are plain Markdown files in a folder you chose — the data is
> safe — but until 1.0, keep ordinary backups of that folder anyway.

---

## Tutorial

A complete first run, from an empty machine to a shipped chapter.

### 1 · Install

Use the one-liner in [Install](#install). On Debian/Ubuntu and Fedora/RHEL you
get a native package that appears in your application menu; everywhere else
you get a portable AppImage in `~/.local/bin` plus a menu entry. Launch it as
**Skribsto** (or type `skribsto` in a terminal).

### 2 · Begin a novel

1. The shelf opens — recent novels, if any, and one button: **Begin a new
   novel**.
2. Pick a folder anywhere on disk (this becomes the book's home), give the
   book a **title** and **author**.
3. Skribsto creates a Markdown tree (parts → chapters → scenes) and a
   rebuildable SQLite index next to it. The folder is the source of truth:
   every file is plain Markdown with YAML frontmatter, editable by any editor,
   forever.

### 3 · Know the room

- **Left — the Binder:** the book's outline. Add chapters and scenes; drag to
  reorder.
- **Center — the manuscript:** one page at a time. The title sits above the
  prose; everything autosaves about a second after you stop typing.
- **Right — the inspector:** five tabs. *Page* (status, synopsis, word target),
  *Session* (today's words, daily goal, 90-day heatmap), *Prose* (the local
  detector), *History* (snapshots), *Chat* (the AI).
- **Top bar — views:** Editor, Cards (corkboard), Table (outliner),
  Continuous (scrivenings), Split, Codex (the Story Bible).
- **Themes:** the dots top-right swap palettes (Obsidian, Warm Paper, Sepia,
  Nord, E-Ink) instantly; focus mode dims every paragraph but yours.

### 4 · Write

Just write. The status bar keeps watch: save state, live word count, session
totals. The *Session* tab remembers streaks — the heatmap darkens on good
days. Set a daily goal there and it draws its own progress bar.

### 5 · Let the machine read over your shoulder

Open *Prose*. A local engine (a Web Worker — nothing leaves your machine)
underlines AI-isms, glue phrases, filter words, passive voice, adverbs,
repeated openers, and repeats, with stats and a rhythm strip. Click any
finding to jump to it. Add your own tired words once and they join the list.

### 6 · Plug in an AI (optional, but this is where the studio shines)

1. *Chat* tab → **manage** → add a profile: OpenAI-compatible, Anthropic,
   Gemini, a custom base URL, or **Ollama** (detected automatically if a local
   server runs). Choose the model, set temperature and token caps.
2. Paste an API key once. Keys live in the system keyring (with a 0600 file
   fallback) — never in the novel folder, never in logs, never read back out.
3. Hit **test** to confirm the connection before trusting it.
4. Write a short **Style DNA** paragraph (Chat tab): the voice guide injected
   into every prompt, so rewrites and continuations sound like *you*.
5. Chat streams answers with the book's context assembled for you —
   **inspect prompt** shows exactly what was sent, token by token.

### 7 · Edit inside the manuscript

- **Rewrite:** select prose (one paragraph) and the bubble menu offers
  *Rephrase · Tighten · Expand · Grammar · Formal · Plain · Summarize*. The
  rewrite streams into a card with a word-level diff: **Accept** replaces the
  selection, **Reject** leaves the page untouched.
- **Continue:** `Cmd/Ctrl+K` (or the *continue* button) streams the next lines
  as faded ghost text under the caret. **Tab** accepts, **Escape** dismisses.
- **Audit:** the *audit* button sends the page to your provider and returns
  craft findings — underlined in the margin, listed in *Prose* with drop-in
  rewrites you can apply in one click.
- Every accepted AI edit silently saves a **pre-AI snapshot** first, so the
  prose the model touched is always one click reversible.

### 8 · Time travel

*History* tab → **snapshot now** keeps a version by hand. Pick any version to
see a word-level diff against the page as it stands (struck out = gone since,
underlined = written since). **Restore** puts it back through the normal save
pipeline and reloads the page.

### 9 · Ship it

**Export** in the top bar renders the book as Markdown, plain text, or a
styled single-page HTML file — whole book or just the selected scene — and
hands you the native save dialog. Research notes never leave the studio.

### 10 · When something feels off

| Symptom | Fix |
|---|---|
| `Could not get lock … dpkg` while installing | `unattended-upgrades` is still running after boot — the installer waits up to 10 minutes for it. If it never clears: `sudo systemctl stop apt-daily-upgrade.service`, then `sudo dpkg --configure -a`, then re-run. In a hurry? `install.sh --appimage` skips apt entirely. **Never delete the lock file.** |
| Installer seems to ignore new behaviour | `raw.githubusercontent.com` caches the script for a few minutes after a push — wait and re-run, or append `?v=2` to the URL to bypass the cache |
| AppImage warns about webkit | install the runtime the warning names (`libwebkit2gtk-4.1-0 …` on Debian/Ubuntu) |
| Keyring unavailable | keys fall back to a 0600 file under the project; nothing breaks |
| Search or counts look stale | **Re-index** in the top bar rebuilds the index from disk |
| Index seems corrupt | close the book, delete `index.db`, reopen — it rebuilds from the Markdown |
| A provider answers 4xx | check the profile's model name and key with **test** |
| Ollama not detected | make sure its server is running (`ollama serve`, port 11434) |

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

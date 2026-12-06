# Changelog

All notable changes to Skribsto are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); releases follow
[Semantic Versioning](https://semver.org/).

## [0.6.0] - 2026-12-06

### Added

- **Right-click spellcheck** — suggestions in a context menu, "Ignore only
  here" (per document) and "Add to dictionary"; the spell panel lists every
  issue in the open book with one-click replace-all.
- **Theme schedule** — auto light/dark by the clock (day 7:00–19:00) with a
  quick toggle in the theme picker, plus **read-aloud** proofreading for
  the selection or the whole scene.
- **Word sprints** — a 25-minute timer with live word counts and personal
  bests, surfaced as a status-bar chip.
- **Offline thesaurus** — synonyms for the selected word in the AI bubble
  (Moby Thesaurus, bundled, no network), and a **live pace graph** —
  session curve plus rolling wpm in the inspector.
- **AI profile export/import** — move provider profiles between machines as
  JSON; API keys are structurally excluded and never leave the keyring.
- **Cloud storage providers** — whole-book bundle sync to WebDAV
  (Nextcloud, ownCloud, Box, …) and any S3-compatible service (Backblaze
  B2, Cloudflare R2, Wasabi, DigitalOcean Spaces, MinIO). Connections are
  tested before saving; credentials live in the keyring only.
- **Encrypted device sharing over Wi-Fi** — send the book to another
  device on the same network: ephemeral X25519 key exchange,
  ChaCha20-Poly1305 payload, and a short security code compared on both
  screens before anything transfers. The wire protocol is specified in
  `docs/wifi-share.md` for the upcoming Android app.
- **PDF export** through the system print dialog (choose "Save as PDF")
  with a print stylesheet that breaks chapters onto new pages, and a
  **project archive (.zip)** — a full backup of every file in the book,
  not just the manuscript.
- The ameliorations backlog (`docs/ROADMAP.md` §13) tracks the post-v0.5.0
  feature list with shipped status.

### Changed

- The sync dialog now hosts all three ways to move a book: Supabase sync,
  storage-provider bundles, and device-to-device sharing.
- Bundle pulls never delete local files; they rebuild the search index
  from disk. A received share always arrives as a fresh copy with its own
  identity — never as a sync peer of the sender.

## [0.5.0] - 2026-12-03

### Added

- **All 33 spellcheck languages ship inside the app** — US/UK English,
  French, German, Spanish (MX + Spain), Italian, Portuguese, Dutch,
  Russian, Czech, Polish, Slovak, Slovenian, Serbian, Croatian,
  Macedonian, Bulgarian, Ukrainian, Romanian, Hungarian, Greek, Turkish,
  Danish, Norwegian, Swedish, Icelandic, Estonian, Latvian, Lithuanian,
  Catalan, Vietnamese and Korean — no system hunspell packages, no
  first-run download; a jsDelivr → raw-GitHub mirror remains only for
  future languages.
- **DOCX export** — a fifth export format alongside Markdown, plain text,
  styled HTML and EPUB (Word/LibreOffice-compatible `.docx`).
- Unit tests for the Web Worker prose detector and the i18n contract
  (`npm test`, vitest), wired into CI.
- `SHA256SUMS` on every release; `install.sh` verifies the checksum before
  installing anything.
- AUR packaging (`packaging/aur/`), `LICENSE` (MIT), `CONTRIBUTING.md`,
  issue templates, and a data-format reference (`docs/data-format.md`).
- README: demo GIF, CI/release badges, an honest comparison table, a
  privacy section documenting exactly what AI features send, and real
  screenshots.

### Changed

- Tutorial and troubleshooting moved to `docs/` — the README is now a
  short front door.
- Project layout section rewritten to match the actual tree; the beta
  warning moved to the top; the "Codex master prompt" tagline removed.
- Provider errors are humanized (no more raw JSON in chat), plurals fixed
  across views, French mistranslations corrected.

## [0.4.0] - 2026-12-05

### Added

- **AI Editorial Board** — six editor seats (developmental, line,
  copyedit, dialogue, pacing, voice) that critique the open page.
- **Plot Architect** — beat blueprints (three-act, Freytag), assignment
  suggestions from the outline, template bootstrap.
- **Story Health Dashboard** — draft progress, gaps, story assets and
  this session's AI findings in one view.
- **Cross-Book Universe** — link sibling books; shared entities without
  leaking private notes or traits.
- **Visual Worldbuilding** — images on codex entries (portraits, maps,
  diagrams) with a Gallery view.
- **Publishing Studio** — imprint metadata and cover image wired into the
  EPUB export (publisher, rights, description, ISBN, cover page).
- **Plugin Ecosystem** — local user plugins: palette commands and export
  hooks with a frozen JS API; bundled example plugin.
- Design-system pass: shared `.panel`/`.chip`/`.input`/`.btn-*` classes,
  full FR translation (806 keys), and an audit pass fixing load races,
  plural bugs, and provider error dumps.

### Fixed

- Project-switch load races in the plot, universe and plugin stores.
- View switcher was unreachable below 1024 px.
- Export could read the imprint before a blurred field finished saving.

## [0.3.0] - 2026-12-05

### Added

- **Draft Branching** — side-by-side draft comparison with word-level
  diffs and one-click restore (migration `009_branches`).
- **Spellcheck** — Hunspell-style ignore list, per-project, with
  `sanitize_lang` validation (migration `008_spell_ignores`).
- Release automation: tag-driven `.deb`/`.rpm`/`.AppImage` publishing.

## [0.2.0] - 2026-12-04

### Added

- Feature batches 1–9: Corkboard, Outliner, Scrivenings, Story Bible with
  auto-linking, snapshots and diff viewer, FTS5 search, themes, export
  pipeline, and the local Unnatural Text Detector (Web Worker).
- App icon and branding; installer hardening.

## [0.1.0] - 2026-12-04

### Added

- Foundation: Tauri v2 shell, React + TipTap editor, local-first storage
  (Markdown + YAML frontmatter), SQLite migrations, Linux packaging.

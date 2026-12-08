# Changelog

All notable changes to Skribsto are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); releases follow
[Semantic Versioning](https://semver.org/).

## [0.9.1] - 2026-12-08

### Added

- **System bars follow the app theme** — a new native bridge
  (`SkribstoAndroid`) mirrors the theme's surface onto the status and
  navigation bars and flips icon polarity by luminance, so Light, Sepia
  and E-ink get dark icons and Night, Nord get light ones — regardless
  of the system theme. Applied at startup and on every theme change.

- **Haptic feedback** — the phone buzzes with success/error toasts
  (light tick / stronger buzz), feature-detected and mobile-only.
- **Tap-to-dismiss toasts** — the whole toast is the target instead of
  a 14px ✕.

### Performance

- **Cold start ships 66% less JavaScript** — the workspace (TipTap
  editor and every view, 803KB) is now a lazy chunk pulled in only when
  a project opens; the launcher screen boots from a 410KB entry chunk
  instead of a single 1.21MB file.
- **Long lists render offscreen rows on demand** — Inbox, Bookmarks
  and Command Palette rows use `content-visibility: auto` with a stable
  intrinsic size, skipping layout/paint for what is scrolled out of
  view.

### Fixed

- **APK updates install cleanly** — releases were signed with each CI
  run's throwaway debug key, so a new version could never update the
  previous install (uninstalling first would take the library with
  it). Releases now sign with a stable project keystore held as CI
  secrets, and the APK is built in release mode (optimized, no debug
  flags). Note: installs of ≤0.9.0 still need one uninstall, their
  key is gone; from 0.9.1 onward updates install normally.
- **Android edge-to-edge** — `enableEdgeToEdge()` (mandatory at
  targetSdk 35+) painted the WebView under the status bar and gesture
  bar, and Android's WebView never reports system bars through
  `env(safe-area-inset-*)`. MainActivity now owns the insets: the
  activity content is padded by system bars + cutout, and by the
  keyboard only when the platform reports an IME height (Android 15+
  stops resizing edge-to-edge windows; older devices keep their native
  pan/resize without a double gap).
- **Touch ergonomics** — icon buttons grow to 40px on coarse pointers,
  `touch-action: manipulation` removes the 300ms double-tap-zoom tax on
  UI chrome (pinch-zoom on the manuscript is preserved), hover states
  no longer latch after a tap on touch-only devices, and page-level
  overscroll glow/pull is contained.

- **Update download & install** (issue #90) — the update dialog now
  fetches this platform's bundle from the release: Windows runs the
  installer, macOS opens the DMG, Linux parks an executable AppImage in
  Downloads, Android drops the APK where a file manager can reach it.
- **Browse device… in the folder picker** (issue #87) — Android's own
  file manager via the webview directory chooser; the chosen folder is
  staged as a writable copy inside the app, and New project opens it
  directly when it already holds a novel.
- **Project health check** (ROADMAP §8 item 110) — palette command that
  scans the open book read-only: Markdown files on disk vs index rows
  (flags files the binder has never seen and rows whose file vanished),
  FTS drift, and index size; one **Rebuild index** action repairs
  everything it can flag.

### Fixed

- **Wi-Fi sharing addresses** (issue #88) — the connection code was
  derived from a single UDP probe toward the public internet, so a VPN
  or phone with mobile data up handed the receiver an unreachable
  address (worst case `127.0.0.1`). The sender now probes every private
  range, ranks LAN-reachable addresses first, and lists the alternates
  for the receiver to try; a failed connect also explains the
  same-Wi-Fi requirement.

## [0.9.0] - 2026-12-07

### Added

- **Windows and macOS apps** — the release pipeline now publishes
  `.msi`/`.nsis` installers (Windows x86_64) and a universal `.dmg`
  (Apple Silicon + Intel) next to the Linux bundles and the APK, with a
  combined `SHA256SUMS` over every asset. CI builds both platforms on
  every PR so bundler regressions surface before a tag. Bundles are
  unsigned (SmartScreen/Gatekeeper will ask for confirmation).
- **Android touch parity** — the palette gains **Find & replace** (mod+F
  previously had no on-screen twin) and **Bookmark this paragraph** (the
  touch twin of alt+click); **PDF export on phones** saves the same
  print-ready page into Exports (WebView has no print dialog) instead of
  failing; the **hardware/gesture back button** now dismisses the topmost
  overlay — folder picker, find bar, palette, dialogs, spell popover —
  and otherwise keeps the system default (background the app).

### Fixed
- **No more white screens** (issue #82) — the app had no error boundary,
  so any render crash (reported as: clicking a spell error) blanked the
  whole window with no hint. A top-level boundary now catches it, shows
  the error and a Reload button, and logs the stack for bug reports.
- **zip crate security (plugin installer)** — `zip` 2 → 9.0.5 clears
  the three Dependabot alerts on main: zip-cloaking arbitrary overwrite
  (critical), unbounded symlink-target extraction (high), and the AES
  entry HMAC bypass on premature EOF (moderate). The plugin zipball
  round-trip tests cover the extraction path.
- **Dependabot visibility for the BouncyCastle floors** — the Android
  build's critical/high advisories were pinned with Gradle
  `constraints`, which the alert evaluator does not read as manifest
  entries; they are now direct `buildscript` classpath declarations at
  the same fixed version (1.85).

## [0.8.0] - 2026-12-07

### Added
- **Find across the book** (§7 item 98): every manuscript hit in the
  search sidebar now carries its per-document match count — a pill on
  each row and the group header totals them (FTS-backed, computed in
  the search command).
- **Go to document** (item 99): `Ctrl/Cmd+G` opens the command palette
  restricted to document titles — type, Enter, you are there. Rebindable
  like every other shortcut.
- **Paragraph bookmarks** (item 102): `Alt+click` a paragraph to mark it
  (an accent bar appears in the margin); `Ctrl/Cmd+Shift+B` — or the
  bookmark button beside the breadcrumb — opens the jump list for the
  whole project. Rows jump to the block; × removes. Bookmarks persist in
  the project database and resolve against the paragraph's opening text,
  so they survive edits above them.
- **Find & replace in the manuscript** (§7 item 97): Ctrl/Cmd+F opens a
  find bar over the editor with live match count, previous/next
  navigation, case sensitivity, and an optional Replace row —
  replace-one or confirm-to-replace-all, decorated in-document by a
  ProseMirror extension (current match filled, other hits tinted).
  Enter / Shift+Enter step matches; Escape closes.
- **Click-to-jump breadcrumbs** (item 100): the scene breadcrumb trail is
  now navigation — every ancestor hop jumps straight to that document.
  Previous/next buttons flank the trail.
- **Document back/forward history** (item 101): every document jump
  (tree, search, breadcrumbs, palette, AI insert, scene links…) is
  recorded like a browser session. Alt+← / Alt+→ — and the new
  command-palette entries — walk back and forward, with the stacks
  capped at 50 entries and reset on close/create.

### Fixed
- **Android build toolchain security** — Gradle wrapper 9.9.2 → 9.9.3,
  Android Gradle plugin 9.5.2 → 9.5.3, Kotlin Gradle plugin 2.2.10 →
  2.4.21 (CVE-2026-53914), plus build-classpath floors for the
  BouncyCastle advisories AGP pulls in transitively (build-time only —
  nothing here ships in the APK). `actions/setup-java` moves to v5.
- **Update dialog release notes** — the in-app "What's new" dialog now
  renders headings, bullets, and bold from the GitHub release body
  instead of raw markdown.

## [0.7.2] - 2026-12-06

### Added
- **Mobile folder picker** — Android (scoped storage) has no usable system
  directory dialog, so the app now walks its own storage in an in-app
  picker; New project, Wi-Fi receive, and cloud pull all use it on mobile
  and keep the native dialog on desktop.
- **Share confirmation code** — the receiver must now type the security
  code shown on the sending device; the sender verifies it over the
  authenticated channel before any bytes move (wrong code = the session
  stays open for a retyped attempt).
- **Update machine** — the app checks GitHub Releases once per launch
  (Rust-side, CSP-safe), announces a newer version with a toast, and
  shows the release notes in a dialog; the launcher's version row has a
  manual "Check for updates". Dismissal is remembered per version.
- **Mobile export & image paths** — exports land in the app's own
  Exports folder on Android (the success toast shows the full path), and
  cover/codex images are attached through a webview file picker staged
  onto disk, because `content://` URIs cannot be read from Rust.

### Fixed
- **Spell popover freeze** — left-clicking a flagged word could hang the
  editor indefinitely: `Typo.suggest` grows exponentially with word
  length (9 characters ≈ 0.6 s, 40 ≈ 24 s, 80 ≈ out-of-memory). The
  popover now uses a bounded edit-distance generator verified against
  the dictionary (microseconds at any length) and still offers Ignore /
  Add to dictionary when no suggestion exists.

## [0.7.1] - 2026-12-06

### Fixed
- **Android: crash on launch (#68)** — app processes have no usable
  `HOME`, so the XDG path resolution aborted startup. Mobile builds now
  take the app-owned directories the platform provides, and directory
  creation can no longer kill the launch (desktop keeps failing fast).
- **Android launcher icon (#69)** — the launcher shows the Skribsto
  mark at every density (plus the adaptive icon) instead of the default
  Tauri icon.

### Security
- `SECURITY.md` no longer implies the project passphrase lock already
  ships — roadmap item 22 is still in progress.

## [0.7.0] - 2026-12-06

### Added

- **Android app** — Skribsto now builds for Android (Tauri v2): the
  Gradle project ships in-tree, CI compiles a debug-signed aarch64 APK
  on every push, and release tags attach the APK next to the Linux
  bundles. The OS-global capture hotkey stays desktop-only; the inbox
  remains on mod+shift+i everywhere.
- **Spelling tab** — a sixth inspector tab with the language picker and
  the document's misspellings; clicking a word opens the floating
  suggestions window (suggestions, **ignore once**, ignore here, add to
  dictionary) at the first live occurrence.
- **Idea inbox + global capture hotkey** — per-project capture list,
  palette entry, rebindable mod+shift+i, and OS-global Ctrl/Cmd+Alt+I
  (desktop) to jot an idea from any app.
- **Citation manager** — BibTeX/Zotero import, `[@key]` markers inserted
  at the cursor, and a References section rendered into every export.
- **Anthology builder** — assemble chapters from linked Universe books
  into one new document of the current book.
- **Series arc dashboard** — Universe totals strip, current-book badge
  with last edit, and per-book word-share bars.
- **Print PDF master** — trim sizes (trade, digest, A5, Letter) as
  `@page` CSS plus a repeating running head in the PDF print flow.
- **Install plugins from a GitHub URL** — public-repo zipball download
  with zip-slip-safe extraction; re-installing an id updates it.
- **Customizable shortcuts** — eight rebindable global actions with a
  capture dialog; **serialization export** (numbered .md → .zip) and a
  per-project **deadline countdown** chip.
- **Bilingual side-by-side** — the split view opens any document per
  pane with a scroll lock for parallel texts.

### Security

- **vitest 5.1.2** — resolves 2 critical (tinypool RCE) and 2 moderate
  (vitest mocker path traversal / code injection) advisories;
  `npm audit` reports 0 vulnerabilities.
- **SECURITY.md** — private vulnerability reporting policy and posture
  summary, as flagged by the repository Security tab.

### Fixed

- Floating review card no longer renders at the end of long documents
  (#62); the inspector tab strip scrolls instead of clipping in narrow
  panes (#61).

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

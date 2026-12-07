# Skribsto — feature roadmap (120 items, the "100 features" list)

Status legend: ✅ shipped · 🚧 added in v0.1.5 · (blank) planned.

The list is grouped the way the studio is built. Items marked ✅ or 🚧 are in
the app today; the rest are the working backlog, roughly in priority order
within each group.

## 1. Writing & editor

1. ✅ Rich markdown editor with live word count
2. ✅ Autosave with visible save state
3. 🚧 Live **character count** next to words in the status bar
4. ✅ Zen mode (distraction-free fullscreen writing)
5. ✅ Typewriter scroll (caret stays centered)
6. ✅ Focus mode (dims everything but the current paragraph)
7. Write-mode themes: sepia, dark, high-contrast paper stocks
8. Page-type views: ruled manuscript paper, A4/letter proofs
9. Paragraph indents & first-line styles per book (Scrivener "manuscript format")
10. Smart quotes / em-dash auto-correction toggle
11. ✅ Spellcheck underline (typo-js engine; per-language hunspell dictionaries
    downloaded from GitHub on first pick and cached; Story Bible names and an
    ignore list are never flagged)
12. Inline definitions: hover a Story Bible term, see its summary
13. Writing time tracker per session (already stored — surface a timer ring)
14. Session goal bar: "500 more words to today's goal" in the status bar
15. Snap text: drag-and-drop reordering of paragraphs inside a scene
16. Copy as: markdown / plain text / RTF from the selection menu
17. Editor font chooser (serif/sans/mono + size) persisted per book
18. Line-spacing & measure (line length) controls
19. "Compile check": warn when a scene has no synopsis or no POV set
20. Voice-dictation button (Web Speech API) in the editor toolbar

## 2. Structure & binder

21. ✅ Three-level outline: part → chapter → scene (+ research notes)
22. ✅ Drag-and-drop reordering with fractional keys (no renumbering)
23. ✅ Corkboard view with synopsis cards
24. ✅ Outliner (table) view with per-row status/POV
25. ✅ Scrivenings view (read the book as one flow)
26. ✅ Split view (binder + editor side by side)
27. Split/merge scenes: divide a scene at the caret, join two scenes
28. Folder-level targets (act word goals rolled up from chapters)
29. Bulk actions: set status/POV for a whole folder at once
30. Duplicate a scene or chapter with its synopsis
31. Scene color labels (red/yellow/green…) with filter by color
32. Keyboard-only binder navigation (j/k, enter, alt+arrows to move)
33. Collapsible "reading list" of scenes marked for revision
34. Auto-numbering options: 01A, 01B, Roman, or none
35. Move scene to another chapter with a dialog (not just drag)
36. Trash with restore + purge (✅ shipped) and "empty trash" button
37. Binder search-as-you-filter (type to narrow the tree)

## 3. Story Bible (codex)

38. ✅ Entries: character, location, item, faction, subplot, custom
39. ✅ Aliases + inject modes (always / when mentioned) for AI prompts
40. ✅ Hover cards in the editor for codex terms
41. ✅ Images/portraits per entry
42. Character relationship graph (edges from codex links, drawn as SVG)
43. Timeline view: dated events per character/location
44. Entry templates per type (character sheet with fixed fields)
45. "Mentions" panel: which scenes reference this entry
46. Codex search with type filters
47. Auto-suggest new entries from AI audit ("you mention 'The Bridge' 12×, add it?")
48. ✅ Portrait gallery mode for the corkboard
49. Entry versioning (reuse the snapshot engine)
50. Export the Story Bible as a standalone series bible (MD/HTML/EPUB)

## 4. AI studio

51. ✅ Streaming chat with smart context (style DNA → book → codex → passages)
52. 🚧 **Fixed: streams were cancelled after the first delta** (the "one word" bug)
53. ✅ Multi-provider: OpenAI, Anthropic, Gemini, Ollama, any OpenAI-compatible
54. ✅ Local-first keys in the OS keyring (never in project files)
55. ✅ Rewrite/transform selection with a diff card (accept/reject)
56. ✅ Continue-writing from the caret
57. ✅ Consistency audit (Tier 1 detector + Tier 2 LLM)
58. ✅ "Inspect prompt" — see exactly what the model receives
59. Per-profile prompts: custom system instructions per AI profile
60. Chat context pinning: pin a message so it's always in context
61. Regenerate with temperature variations (side-by-side drafts)
62. AI scene summaries that write back to the synopsis field
63. "Ask about this scene" bubble-menu action (prefills context)
64. Batch audit: run the consistency pass over the whole book nightly
65. Offline mode badge when Ollama is unreachable
66. Token/cost estimator per profile (chars÷4 already computed — show it)
67. Conversation export (MD) of the chat transcript
68. Style DNA extraction wizard from a sample chapter
69. Translation assistant: translate a scene, keep the Style DNA
70. Slop-word dictionary is user-editable (✅ shipped) — add import/export

## 5. Export & interoperability

71. ✅ Markdown, plain text, styled HTML export (book or single scene)
72. 🚧 **EPUB export** (valid EPUB 3, TOC nav, one chapter per document)
73. ✅ EPUB cover image (chosen in the Publishing section)
74. Import: markdown/fountain/txt files into scenes (with frontmatter mapping)
75. Import: Scrivener .docx bundle (best-effort, scenes by folder)
76. Backup export: whole project as .zip (files + index + codex)
77. Restore from backup zip with conflict preview
78. DOCX export (pandoc-optional, degrades to HTML+instructions)
79. LaTeX/pandoc recipe generator for print submission
80. Submission manuscript format preset (12pt, 1-inch margins, headers)
81. Print stylesheet for the HTML export (page breaks at chapters)
82. Scene-as-image export (PNG share card for social)

## 6. Stats & goals

83. ✅ Daily writing heatmap (90 days) with net words & minutes
84. ✅ Daily word goal with progress bar
85. 🚧 Character count surfaced live (status bar)
86. Per-chapter and per-act word totals (rollup from the binder)
87. Writing streaks (days in a row ≥ goal) with a flame counter
88. Projection: "at this pace the book finishes in N weeks"
89. Scene length distribution histogram (pacing check)
90. Words-added vs words-deleted over time (revision load)
91. Snapshot velocity: how often you restore (a revision-quality signal)
92. Goal reminders via desktop notification at a chosen hour
93. Session report card on close: words, time, restores, AI edits

## 7. Search & navigation

94. ✅ Full-text search (FTS5) with highlighted snippets
95. ✅ Command palette (fuzzy, keyboard-first)
96. 🚧 Palette shows recent documents & commands (recents ring)
97. ✅ Find & replace inside the open scene (replace-all confirms the hit count first) — #76
98. ✅ Find across the book with per-document match counts — #78
99. ✅ Go-to-document hotkey (type a title, Enter opens it) — #78
100. ✅ Breadcrumb trail above the editor (Part › Chapter › Scene), every hop clickable — #76
101. ✅ "Back" navigation stack (alt+left/right through visited documents) — #76
102. ✅ Bookmark paragraphs (alt+click — shift-click stays range-select —) with a jump list — #78
103. Search filters: by status, type, POV, date range

## 8. Polish, data & platform

104. ✅ EN + FR interface, user-switchable, dependency-free i18n
105. ✅ Linux one-command install (deb/rpm/AppImage) + CI release pipeline
106. ✅ IPC contract checker in CI (frontend↔Rust payload drift guard)
107. ✅ macOS + Windows packaging (same Tauri codebase) — v0.9.0
     ships `.dmg` (universal) + `.msi`/`.nsis` with PR-time CI jobs
108. Auto-update channel (tauri updater, signed) — ✅ update
    *notifications* shipped (GitHub release check + release-notes
    dialog + manual check); signed auto-install still open
109. Project file corruption self-heal (✅ frontmatter repair shipped)
110. ✅ Per-project "health check" command: orphaned files, FTS drift,
     index rebuild — palette → Project health check
111. Optional end-to-end encrypted cloud sync (user's own S3/WebDAV)
112. ✅ Plugin surface: user scripts that post-process exports
113. Accessibility pass: full keyboard audit, screen-reader labels, contrast
114. Crash-safe autosave journal (WAL for the markdown files)
115. Multi-window: open a second scene in its own window
116. Tablet/touch layout for pen writing on Linux
117. HiDPI icon set + per-monitor scaling fixes
118. Uninstall script (✅ shipped) that also offers to keep projects
119. Telemetry-free usage stats dashboard (local only)
120. Documentation site with tutorials (README today; mkdocs later)

---

### Shipped in v0.1.5 (this batch)

- 🚧 AI stream fix — chat/transform/continue/audit no longer stop after one word
- 🚧 EPUB export (contents manifest in Rust, ZIP assembled client-side)
- 🚧 Snapshot renaming (pencil button in the History tab, Enter/Esc)
- 🚧 POV selector in the inspector (from Story Bible characters)
- 🚧 Live character count + correct counts on document open
---

### Shipped since v0.2.0

- ✅ Spellcheck with per-language dictionaries downloaded from GitHub (item 11)
- ✅ Layout: panes own the viewport — no element can push the page
- ✅ Draft branching — named draft lines per scene: branch off, switch, diff
  against the live page, overwrite, delete (History tab)
- ✅ AI editorial board — up to four specialist editors (structure, line,
  copy, dialogue, pacing, voice) review the open scene with tagged notes,
  suggestions and margin underlines (Prose tab + editor button)
- ✅ Plot architect — a per-project plot blueprint: ordered beats with
  intent and plan, scenes placed on the beat they serve, Three-Act and
  Freytag templates to start from, and one AI call proposing placements
  from titles and synopses (Plot tab)
- ✅ Story health dashboard — readiness score, draft progress against
  targets, gap lists that jump to the scene (POV, synopsis, empty
  pages), codex/knowledge/plot coverage and session AI finding tallies
  (Health tab)
- ✅ Cross-book universe — link sibling books (paths in project.json,
  sync-safe, no secrets), see their live counts even when a folder is
  unreachable, and browse a read-only merge of every linked book's
  Story Bible with book/type/search filters (Universe tab)
- ✅ Plugin ecosystem — `plugins/<id>/` folders with manifests (API
  version gate), an enable list, a manager dialog (palette → Manage
  plugins) with the bundled example; plugins get a frozen JS API
  (palette commands, export hooks for text formats, toasts, scoped
  storage) and no secrets — registrations are dropped the moment a
  plugin is disabled
- ✅ Publishing studio — imprint metadata (publisher, copyright,
  description, ISBN) and a cover image saved with the book, embedded
  into the EPUB (cover page + manifest + metadata); fields live in the
  Export dialog's Publishing section
- ✅ Visual worldbuilding — attach portraits, location maps and
  diagrams to any Story Bible entry (copied into codex/assets, carried
  in the entry's Markdown so reindex and sync roundtrip it; data-URL
  serving inside the existing CSP), view them in the entry editor and
  hover cards, and browse everything on a new Gallery tab with type
  filters and search

---

## 13. Ameliorations list (post-v0.5.0, 32 items)

Requested as a batch after v0.5.0. Status: ✅ shipped · (blank) planned.
The spellcheck context menu (right-click suggestions, ignore-here,
add-to-dictionary) shipped first as the priority item — see PR #49.

1. ✅ GitHub pull requests for the manuscript — *planned as its own
   multi-PR arc: repo connect, draft↔branch, PR panel, review comments,
   snapshot commits, beta-reader publishing, book releases*
2. Real-time co-writing (Yjs over Supabase Realtime)
3. Human comment threads in the margin
4. Shareable read-only review links
5. Collaborator roles (owner / commenter / editor)
6. ✅ Read-aloud (Web Speech API) — PR #50
7. ✅ Word sprints (25-min timer, personal best) — PR #51
8. ✅ Idea inbox + global capture hotkey — per-project list,
    mod+shift+i + OS-global Ctrl/Cmd+Alt+I (tray deferred) — PR #60
9. ✅ Offline thesaurus in the selection bubble — PR #52
10. ✅ Customizable keyboard shortcuts — rebindable global
    actions (save, export, sync, palette, zen, typewriter, focus,
    theme) with a capture dialog — PR #58
11. ✅ Foreshadowing / knowledge map (extends Plot) — the Knowledge
   matrix + Guardian integration, Batch 9; `KnowledgeView`
12. ✅ Series arc dashboard (extends Universe) — updated_at on
    each linked book + totals strip + word-share bars — PR #59
13. ✅ Bilingual side-by-side view — split view opens any document
    per pane (outline order) with a scroll lock for parallel texts —
    PR #66
14. ✅ Citation manager — BibTeX import, [@key] markers,
    References section in every export — PR #60
15. ✅ Print PDF master — trim-size @page CSS + running heads
    (book title) in the PDF print flow — PR #59
16. ✅ Serialization export — numbered .md files per outline
    document as a .zip (Substack/Wattpad) — PR #58
17. ✅ Anthology / comp builder — pick chapters from linked
    books, assemble into one new document — PR #60
18. Voice-per-character AI check (extends the consistency audit)
19. ✅ Prompt & AI-profile sharing — export/import ships (PR #53);
    GitHub-URL install still planned
20. ✅ Tracked-changes line edit — pen toggle in the editor header,
    redline marks (insert = accent underline, delete = danger
    strikethrough), Changes inspector tab with per-change and
    accept-all/reject-all. The saved markdown is the accepted view
    (delete-marked text strips on save; a per-document localStorage
    sidecar re-applies pending redlines on load), so exports stay
    clean with zero backend changes — PR #71
21. ✅ Android app — full Tauri v2 port (reopened by request; the
    earlier companion-app framing is superseded). Scaffold, CI APK
    build, and the release asset (v0.7.0+) — PR #64; mobile-compat
    batch (in-app folder picker, scoped-storage export/image paths,
    typed share code, release-notes update machine) — PR #73; touch
    parity (palette find + bookmark toggle, print-ready HTML PDF,
    hardware back button) — PR #85
22. Project passphrase lock (encrypt at rest)
23. ✅ Install plugins from a GitHub URL — public repos only:
    zipball download, safe extract, enable — PR #59
24. ✅ Theme schedule (Auto light/dark by clock) — PR #50
25. ✅ Live pace graph (session curve + rolling wpm) — PR #52
26. ✅ Deadline countdown — per-project date field in the
    inspector session tab + status-bar chip (danger ≤ 3 days,
    overdue) — PR #58
27. Grammar suggestions (needs a grammar engine — LanguageTool-class)
28. ✅ Spellcheck context menu: right-click suggestions, ignore only
    here, add to dictionary, spell-panel issue list — PR #49
29. Scene-as-image share cards — *superseded by existing roadmap item 82*
30. LaTeX/pandoc recipe generator — *covered by roadmap item 79*
31. Conversation export (MD) — *covered by roadmap item 67*
32. Style DNA extraction wizard — *covered by roadmap item 68*
33. ✅ Cloud storage providers — whole-book bundle sync to WebDAV
    (Nextcloud, Box, …) and S3-compatible services (Backblaze B2,
    Cloudflare R2, Wasabi, DigitalOcean, MinIO), connection-tested
    before saving, credentials in the keyring
34. Google Drive / Dropbox / OneDrive (each needs an OAuth client id)
35. ✅ More export formats: PDF (via system print dialog with a print
    stylesheet) + project archive backup `.zip` — PR #56 (roadmap
    items 76/81)
36. ✅ Encrypted device-to-device sharing over Wi-Fi — ephemeral
    X25519 + ChaCha20-Poly1305, six-digit security code the receiver
    TYPES (sender verifies before any bytes move), protocol specified
    in `docs/wifi-share.md` for the Android app (Bluetooth transport
    = future)

Note: items 29–32 of this list duplicate already-planned roadmap entries;
the actionable backlog here is items 1–28 minus those covered above.

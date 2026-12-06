# Data format

Skribsto's "open architecture" is a promise about files: everything that
belongs to *your book* lives in one folder, in formats any editor can
read. This document is the reference for those formats. Nothing here is
secret — API keys are never stored in the folder (see the README's
privacy section).

## Folder layout

```text
MyNovel/
├── project.json              # book-level metadata (schema below)
├── manuscript/               # the outline: ULID-named .md files
├── codex/                    # Story Bible entries (.md)
│   └── assets/               # entry images: <entryId>.png|jpg|webp
├── assets/                   # book-level assets (cover.<ext> for EPUB)
├── .codex/
│   └── index.db              # SQLite: FTS5 search, snapshots, chats,
│                             # stats, plot, branches — REBUILDABLE
└── exports/                  # optional: compiled output you save here
```

Delete `index.db` at any time: the app rebuilds it from the Markdown.
The folder is safe to sync with Git/Syncthing/Nextcloud — there are no
secrets inside.

## `project.json`

Book-level metadata. JSON with **camelCase** keys (serde
`rename_all = "camelCase"` in `src-tauri/src/models.rs`).

```json
{
  "title": "The Salt Road",
  "author": "A. Writer",
  "genre": "Literary fiction",
  "pov": "01J8…",                 // optional: default POV character id (ULID)
  "tense": "past",                // optional: "past" | "present" (Tense enum)
  "styleDNA": "Close third, spare, weather as mood…",   // optional
  "targets": {                    // optional word targets
    "dailyWords": 800,
    "sceneWords": 1500,
    "chapterWords": 3000,
    "bookWords": 80000
  },
  "syncId": "01J9…",              // optional: stable cloud-sync identity (ULID)
  "universeLinks": [              // optional: sibling books for the Universe view
    "~/Books/OtherNovel"
  ],
  "imprint": {                    // publishing metadata → EPUB
    "publisher": "Small Press",
    "copyright": "© 2026 A. Writer",
    "description": "A novel of wind and salt.",
    "isbn": "9780000000000",      // optional; EPUB uses urn:isbn when set
    "cover": "assets/cover.png"   // optional: project-relative, ≤ 8 MB
  },
  "createdAt": "2026-12-05T10:00:00Z",
  "updatedAt": "2026-12-05T21:00:00Z"
}
```

All fields except `title`, `author`, `createdAt`, `updatedAt` are
optional and default safely. **No API keys, ever.**

## Manuscript documents — `manuscript/*.md`

One file per part/chapter/scene/research note. Filename is a ULID (sorts
lexically = creation order). YAML frontmatter first, then the prose body:

```markdown
---
title: The Salt Road
type: scene                 # part | chapter | scene | research
status: draft               # idea | outline | draft | revised | final
parent: 01J8…               // ULID of the containing folder (absent at root)
pov: 01J8…                  // optional: POV character entry id
synopsis: The road north along the coast.
order: 3                    // sort position among siblings
target: 1500                // optional: word target for this scene
---

The wind came straight off the sea…
```

Rules:

- The **body is the prose** — frontmatter is metadata, never shown as
  text and never indexed as prose.
- `word_count` and `updatedAt` are *derived*: recomputed on save and
  kept in the index, not written into the file (hand edits to `order`
  are respected on re-import).
- Editing files with any editor is supported; re-index picks the changes
  up (frontmatter is preserved on save — Skribsto merges, never
  clobbers, unknown keys).

## Story Bible entries — `codex/*.md`

One file per entry (characters, locations, items, factions, subplots,
rules, promises, customs). The body holds rich notes (Markdown); the
frontmatter holds the machine fields:

```markdown
---
name: Ewan
type: character             # character | location | item | faction |
                            # subplot | rule | promise | custom
inject: onMention           # always | onMention | never
summary: The guide who knows the coast road.
aliases:
  - The Guide
image: codex/assets/01J8….png   // optional, relative to the project root
---

History, wounds, secrets — whatever the page needs.
```

- `aliases` is a YAML list; the app serializes it as a JSON string in
  the index (`aliases_json`) but the file stays human YAML.
- `inject` controls AI context: `always` ships the entry with every
  prompt, `onMention` only when the name appears in the text, `never`
  keeps it out of prompts entirely.
- Entry images live in `codex/assets/` (PNG/JPEG/WebP, ≤ 8 MB).

## Index — `.codex/index.db`

SQLite (WAL, foreign keys on, FTS5 compiled in). **Derived data**: full
text search, snapshots, chat history, writing stats, plot blueprint,
draft branches, spellcheck ignores, detector custom words. It is not the
source of truth — delete it and everything rebuilds from the Markdown.

## Exports

| Format | Produced by | Notes |
|---|---|---|
| Markdown (`.md`) | export | whole book or one scene, frontmatter stripped |
| Plain text (`.txt`) | export | markdown markers stripped |
| HTML (`.html`) | export | single styled page |
| EPUB (`.epub`) | backend manifest → app-side zip | imprint + optional cover page |
| DOCX (`.docx`) | backend manifest → app-side zip | headings, lists, emphasis |
| PDF (`.pdf`) | HTML render → system print dialog | print stylesheet, chapter page breaks |
| Archive (`.zip`) | backend manifest → app-side zip | every bundle file + `project.json` (full backup) |

Exports are written wherever you choose in the save dialog; the
`exports/` folder is a convention, not a requirement.

## Cloud storage bundles (WebDAV / S3)

The storage providers in the sync dialog upload the whole project as one
bundle. Layout inside the configured folder (default prefix `skribsto`):

| Object | Content |
|---|---|
| `<syncId>/manifest.json` | bundle manifest (below) — uploaded **last**, so a torn push never looks complete |
| `<syncId>/files/<path>` | one object per project file, byte-identical to disk |

```json
{
  "format": "skribsto-bundle",
  "version": 1,
  "syncId": "01J…",
  "stamp": { "device": "hostname", "atMs": 1764950400000 },
  "files": [{ "path": "manuscript/ch01.md", "bytes": 1234, "sha256": "…" }]
}
```

* `syncId` is the project's `syncId` from `project.json` (shared with the
  Supabase sync); it is minted and persisted on first use.
* Excluded from bundles: `target/`, `.git/`, `exports/`, `node_modules/`,
  `*.db*` (the index is rebuilt on pull), `.DS_Store`, `*~`, `*.tmp`.
* Pull writes only files whose SHA-256 differs, never deletes local
  files, then runs the same reindex-from-disk pass as opening the
  project. Every manifest path is validated against traversal (`..`,
  absolute, symlink escape) before touching disk.

## What is *not* in the folder

- **API keys** — Linux keyring (0600 XDG file fallback).
- **Detector output** — session-scoped, in memory / index.
- **Provider responses** — chat is stored in `index.db` (your machine);
  nothing is sent anywhere unless you trigger an AI feature.

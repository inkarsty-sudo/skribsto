# Contributing to Skribsto

Thanks for wanting to make Skribsto better. This document is the short
version of how the project works and what a good pull request looks like.

## Development setup

```bash
npm ci                # frontend dependencies
npm run check:deps    # prints missing Linux libraries + the install command
npm run tauri dev     # desktop app with hot reload
```

Useful loops:

```bash
npm run typecheck     # tsc --noEmit (strict)
npm run build         # tsc + vite production build
npm test              # vitest: prose detector, i18n contract, helpers
python3 scripts/check-ipc-contracts.py   # Rust commands vs TS invoke payloads
cd src-tauri && cargo test               # Rust unit tests (db, export, errors)
```

CI runs exactly: IPC contract check → frontend build → `npm test` →
`cargo test`. A PR is mergeable when all four are green.

## House rules

- **Everything is translatable.** User-facing strings go through `t()` with
  keys added to *both* `src/lib/i18n/en.ts` and `fr.ts`. The i18n test
  enforces key parity and placeholder parity.
- **No overflow, ever.** Every UI surface must fit: truncate long text,
  wrap toolbars, `min-w-0` on flex children that can shrink. If a layout
  can push the page sideways or vertically, it is a bug.
- **Use the design system.** `.panel`, `.chip`, `.chip-btn`, `.input`,
  `.btn-*` live in `src/styles/globals.css`. Don't hand-roll pills and
  fields; extend the system instead.
- **Secrets never touch the novel folder.** API keys live in the Linux
  keyring (0600 file fallback). `project.json` and the SQLite index are
  sync-safe by design — keep them that way.
- **Migrations are append-only.** Add `011_*.sql`; never edit a shipped
  migration. They are `include_str!`-compiled in order.
- **Rust changes are gated by CI only** (no local toolchain required), so
  keep `cargo test` coverage for new pure logic — `build_epub`,
  `build_docx`, frontmatter round-trips, and error formatting all have
  tests as examples.
- **New IPC commands** must be registered in `lib.rs` *and* called through
  `src/lib/tauri.ts`; the contract script fails on drift.
- **Respect the no-network-by-default rule.** Tier-1 analysis (the prose
  detector) is local. Anything that leaves the machine is a Tier-2 AI
  feature the user explicitly triggers, and `Inspect prompt` must keep
  showing exactly what is sent.

## Pull requests

1. One concern per PR — a bugfix, a feature, or a docs change.
2. Update `docs/ROADMAP.md` when you complete or discover work.
3. Add a `CHANGELOG.md` entry under *Unreleased*.
4. Screenshots for UI changes are appreciated (the README uses real
   screenshots from `docs/screenshots/`).
5. By contributing you agree your work is MIT-licensed like the project.

## Where to start

- Good first issues are tagged `good-first-issue`.
- Architecture notes: `README.md` (layout, data format) and
  `docs/data-format.md` (the on-disk schemas).
- The roadmap of planned work lives in `docs/ROADMAP.md`.

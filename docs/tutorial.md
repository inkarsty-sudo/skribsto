# Tutorial

A complete first run, from an empty machine to a shipped chapter.

## 1 · Install

Use the one-liner from the [README](../README.md#install):

```bash
curl -fsSL https://raw.githubusercontent.com/inkarsty-sudo/skribsto/main/install.sh | bash
```

On Debian/Ubuntu and Fedora/RHEL you get a native package that appears in
your application menu; everywhere else you get a portable AppImage in
`~/.local/bin` plus a menu entry. Launch it as **Skribsto** (or type
`skribsto` in a terminal). The installer verifies the release checksum
(`SHA256SUMS`) before anything is installed.

## 2 · Begin a novel

1. The shelf opens — recent novels, if any, and one button: **Begin a new
   novel**.
2. Pick a folder anywhere on disk (this becomes the book's home), give the
   book a **title** and **author**.
3. Skribsto creates a Markdown tree (parts → chapters → scenes) and a
   rebuildable SQLite index next to it. The folder is the source of truth:
   every file is plain Markdown with YAML frontmatter, editable by any
   editor, forever. See [data format](data-format.md) for the schemas.

## 3 · Know the room

- **Left — the Binder:** the book's outline. Add chapters and scenes; drag
  to reorder. The tabs switch between the Binder and the Codex (Story
  Bible).
- **Center — the manuscript:** one page at a time. The title sits above
  the prose; everything autosaves about a second after you stop typing.
- **Right — the inspector:** five tabs. *Page* (status, synopsis, word
  target), *Session* (today's words, daily goal, 90-day heatmap), *Prose*
  (the local detector), *History* (snapshots), *Chat* (the AI).
- **Top bar — views:** Editor, Cards (corkboard), Table (outliner),
  Continuous (scrivenings), Timeline, Graph, Health, What-if, Plot,
  Universe, Gallery, Split, Codex.
- **Themes:** the dots top-right swap palettes (Obsidian, Warm Paper,
  Sepia, Nord, E-Ink) instantly; focus mode dims every paragraph but
  yours.

## 4 · Write

Just write. The status bar keeps watch: save state, live word count,
session totals. The *Session* tab remembers streaks — the heatmap
darkens on good days. Set a daily goal there and it draws its own
progress bar.

## 5 · Let the machine read over your shoulder

Open *Prose*. A local engine (a Web Worker — nothing leaves your
machine) underlines AI-isms, glue phrases, filter words, passive voice,
adverbs, repeated openers, and repeats, with stats and a rhythm strip.
Click any finding to jump to it. Add your own tired words once and they
join the list.

## 6 · Plug in an AI (optional, but this is where the studio shines)

1. *Chat* tab → **manage** → add a profile: OpenAI-compatible,
   Anthropic, Gemini, a custom base URL, or **Ollama** (detected
   automatically if a local server runs). Choose the model, set
   temperature and token caps.
2. Paste an API key once. Keys live in the system keyring (with a 0600
   file fallback) — never in the novel folder, never in logs, never read
   back out.
3. Hit **test** to confirm the connection before trusting it.
4. Write a short **Style DNA** paragraph (Chat tab): the voice guide
   injected into every prompt, so rewrites and continuations sound like
   *you*.
5. Chat streams answers with the book's context assembled for you —
   **inspect prompt** shows exactly what was sent, token by token. The
   [privacy section](../README.md#privacy--ai) lists every payload.

## 7 · Edit inside the manuscript

- **Rewrite:** select prose (one paragraph) and the bubble menu offers
  *Rephrase · Tighten · Expand · Grammar · Formal · Plain · Summarize*.
  The rewrite streams into a card with a word-level diff: **Accept**
  replaces the selection, **Reject** leaves the page untouched.
- **Continue:** `Cmd/Ctrl+K` (or the *continue* button) streams the next
  lines as faded ghost text under the caret. **Tab** accepts, **Escape**
  dismisses.
- **Audit:** the *audit* button sends the page to your provider and
  returns craft findings — underlined in the margin, listed in *Prose*
  with drop-in rewrites you can apply in one click.
- Every accepted AI edit silently saves a **pre-AI snapshot** first, so
  the prose the model touched is always one click reversible.

## 8 · Time travel

*History* tab → **snapshot now** keeps a version by hand. Pick any
version to see a word-level diff against the page as it stands (struck
out = gone since, underlined = written since). **Restore** puts it back
through the normal save pipeline and reloads the page.

## 9 · Plan and ship it

- **Plan:** the Corkboard arranges scenes as cards, the Outliner as a
  table, the Timeline by chapter, and the Plot view maps beats onto
  scenes (templates bootstrap a blueprint in one click).
- **Export** in the top bar renders the book as Markdown, plain text,
  styled HTML, EPUB, or DOCX — whole book or just the selected scene —
  and hands you the native save dialog. Research notes never leave the
  studio.

## 10 · When something feels off

See [troubleshooting](troubleshooting.md).

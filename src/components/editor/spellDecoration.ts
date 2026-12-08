/**
 * Spellcheck decorations.
 *
 * Walks every text node for candidate words and underlines the ones the
 * dictionary rejects with `pm-spell-bad` (the classic wavy line). Three sets
 * of words are never flagged: Story Bible names and aliases (the plugin
 * context carries them), the project's personal ignore list, and anything
 * the per-document "ignore here" list (localStorage, keyed by document id)
 * already resolved.
 *
 * Checking is synchronous; only the dictionary download is async, so the
 * plugin subscribes to the store's `generation` and rebuilds through a
 * meta-transaction whenever a dictionary lands or a setting flips. Every
 * rebuild also publishes the grouped issue list for THIS document, which is
 * what the spell panel renders.
 *
 * Left- or right-clicking a flagged word opens the suggestions popover
 * (see SpellPopover.tsx); right-click suppresses the native menu only when
 * the click actually hit a misspelling.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorState } from "@tiptap/pm/state";
import type { Plugin as PMPlugin } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { Typo } from "typo-js";
import {
  type SpellContext,
  groupIssues,
  makeChecker,
  spellContext,
  suggestCorrections,
  wordsIn,
} from "../../lib/spellcheck";
import {
  docIgnoresFor,
  onceIgnoresFor,
  useSpellStore,
} from "../../stores/spellStore";
import { isSpellDecoration } from "./spellMarks";

interface SpellState {
  set: DecorationSet;
  version: number;
}

const spellKey = new PluginKey<SpellState>("skribstoSpellcheck");

/** One checker (and its word cache) per parsed dictionary, kept for the tab. */
const checkerCache = new WeakMap<Typo, (word: string) => boolean>();

function checkerFor(typo: Typo): (word: string) => boolean {
  let checker = checkerCache.get(typo);
  if (!checker) {
    checker = makeChecker(typo);
    checkerCache.set(typo, checker);
  }
  return checker;
}

interface Flagged {
  from: number;
  to: number;
  word: string;
}

function collect(doc: PMNode, ctx: SpellContext, docId: string): Flagged[] {
  if (!ctx.enabled || !ctx.typo) return [];
  const check = checkerFor(ctx.typo);
  const docIgnores = docIgnoresFor(docId);
  const spans: Flagged[] = [];

  doc.descendants((node, pos) => {
    // Code blocks and inline code are not prose: never spellcheck them.
    if (node.isTextblock && node.type.name === "code_block") return false;
    if (!node.isText) return true;
    if (node.marks.some((mark) => mark.type.name === "code")) return false;

    const text = node.text ?? "";
    const once = onceIgnoresFor(docId);
    for (const span of wordsIn(text, pos, (word) => {
      const lower = word.toLowerCase();
      return (
        ctx.allowed.has(lower) ||
        ctx.ignores.has(lower) ||
        docIgnores.has(lower) ||
        !check(word)
      );
    })) {
      // "Ignore once" drops this exact occurrence from the flagged set.
      if (once.has(span.from)) continue;
      spans.push(span);
    }
    return true;
  });
  return spans;
}

function decorate(
  doc: PMNode,
  ctx: SpellContext,
  docId: string,
): DecorationSet {
  const spans = collect(doc, ctx, docId);
  publishIssues(docId, groupIssues(spans));
  return DecorationSet.create(
    doc,
    spans.map((span) =>
      Decoration.inline(span.from, span.to, {
        class: "pm-spell-bad",
        "data-word": span.word,
      }),
    ),
  );
}

/** Push the grouped list to the store, skipping identical rebuilds. */
function publishIssues(docId: string, issues: ReturnType<typeof groupIssues>) {
  useSpellStore.getState().setIssues(docId, issues);
}

/** Open the popover for an already-located flagged span. */
function openAt(
  view: EditorView,
  from: number,
  to: number,
  x: number,
  y: number,
): boolean {
  const ctx = spellContext.current;
  if (!ctx.typo) return false;
  const word = view.state.doc.textBetween(from, to, " ");
  // BOUNDED suggestions — see suggestCorrections(): Typo.suggest explodes
  // with word length (9 chars ≈ 0.6 s, 40 chars ≈ 24 s, 80 chars ≈ OOM),
  // which is what froze the editor on left-click of a long flagged token.
  // The guard also keeps any unexpected throw from killing the click.
  let suggestions: string[] = [];
  try {
    suggestions = suggestCorrections(ctx.typo, word, 6);
  } catch {
    /* popover still opens — Ignore / Add to dictionary keep working */
  }
  useSpellStore.getState().openPopover({ from, to, word, suggestions, x, y });
  return true;
}

/**
 * Open the suggestions popover for the FIRST flagged occurrence of `word`
 * (the inspector's Spelling tab clicks): positions come from the live
 * decoration set, so Replace and Ignore-once always hit a real span. Also
 * scrolls the editor to that occurrence.
 */
export function openSuggestionsForWord(
  view: EditorView,
  word: string,
  x: number,
  y: number,
): boolean {
  const state = spellKey.getState(view.state);
  if (!state) return false;
  const target = word.toLowerCase();
  for (const deco of state.set.find()) {
    if (!isSpellDecoration(deco)) continue;
    const text = view.state.doc.textBetween(deco.from, deco.to, " ");
    if (text.toLowerCase() !== target) continue;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, deco.from),
      ).scrollIntoView(),
    );
    return openAt(view, deco.from, deco.to, x, y);
  }
  return false;
}

/** Open the suggestions popover over a flagged word; false when clean. */
function openSuggestions(view: EditorView, pos: number, x: number, y: number) {
  const state = spellKey.getState(view.state);
  if (!state) return false;
  // A click ON the last letter of a word resolves to the position right
  // after it (`pos === to`), which [pos, pos+1) misses — fall back one
  // position before giving up.
  const hit =
    state.set.find(pos, pos + 1).find(isSpellDecoration) ??
    (pos > 0 ? state.set.find(pos - 1, pos).find(isSpellDecoration) : undefined);
  if (!hit) return false;
  return openAt(view, hit.from, hit.to, x, y);
}

function makeSpellPlugin(docId: string): PMPlugin<SpellState> {
  return new Plugin<SpellState>({
    key: spellKey,
    state: {
      init: (_, state: EditorState) => ({
        set: decorate(state.doc, spellContext.current, docId),
        version: spellContext.current.version,
      }),
      apply: (tr, value) => {
        const meta = tr.getMeta(spellKey) as
          | { set: DecorationSet; version: number }
          | undefined;
        if (meta) return { set: meta.set, version: meta.version };
        const ctx = spellContext.current;
        if (tr.docChanged || value.version !== ctx.version) {
          return { set: decorate(tr.doc, ctx, docId), version: ctx.version };
        }
        return value;
      },
    },
    props: {
      decorations(state: EditorState) {
        return spellKey.getState(state)?.set ?? DecorationSet.empty;
      },
      handleClick(view: EditorView, pos: number) {
        const coords = view.coordsAtPos(pos);
        return openSuggestions(view, pos, coords.left, coords.bottom + 8);
      },
      handleDOMEvents: {
        // Right-click on a misspelling opens our menu instead of the
        // browser's; anywhere else the native menu stays untouched.
        contextmenu(view: EditorView, event: Event) {
          const mouse = event as MouseEvent;
          const at = view.posAtCoords({
            left: mouse.clientX,
            top: mouse.clientY,
          });
          if (!at) return false;
          if (!openSuggestions(view, at.pos, mouse.clientX, mouse.clientY + 8)) {
            return false;
          }
          event.preventDefault();
          return true;
        },
      },
    },
    view: (editorView) => {
      // The dictionary download finishes outside any transaction: when the
      // store bumps its generation, rebuild the decorations by hand.
      const unsubscribe = useSpellStore.subscribe((state, prev) => {
        if (state.generation === prev.generation) return;
        const ctx = spellContext.current;
        editorView.dispatch(
          editorView.state.tr.setMeta(spellKey, {
            set: decorate(editorView.state.doc, ctx, docId),
            version: ctx.version,
          }),
        );
      });
      return {
        destroy: () => {
          unsubscribe();
          useSpellStore.getState().clearIssues(docId);
        },
      };
    },
  });
}

/**
 * The spellcheck extension, bound to one document: the "ignore here" list
 * and the published issue list are per-document, while the dictionary and
 * personal dictionary stay shared through the module-level context.
 */
export function spellcheckPlugin(documentId: string): Extension {
  return Extension.create({
    name: "skribstoSpellcheck",
    addProseMirrorPlugins() {
      return [makeSpellPlugin(documentId)];
    },
  });
}

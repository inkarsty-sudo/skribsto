/**
 * Spellcheck decorations.
 *
 * Walks every text node for candidate words and underlines the ones the
 * dictionary rejects with `pm-spell-bad` (the classic wavy line). Three sets
 * of words are never flagged: Story Bible names and aliases (the plugin
 * context carries them), the project's personal ignore list, and anything
 * the per-dictionary word cache already resolved.
 *
 * Checking is synchronous; only the dictionary download is async, so the
 * plugin subscribes to the store's `generation` and rebuilds through a
 * meta-transaction whenever a dictionary lands or a setting flips. Clicking
 * a flagged word opens the suggestions popover (see SpellPopover.tsx).
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorState } from "@tiptap/pm/state";
import type { Plugin as PMPlugin } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { Typo } from "typo-js";
import {
  type SpellContext,
  makeChecker,
  spellContext,
  wordsIn,
} from "../../lib/spellcheck";
import { useSpellStore } from "../../stores/spellStore";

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

function decorate(doc: PMNode, ctx: SpellContext): DecorationSet {
  if (!ctx.enabled || !ctx.typo) return DecorationSet.empty;
  const check = checkerFor(ctx.typo);
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    // Code blocks and inline code are not prose: never spellcheck them.
    if (node.isTextblock && node.type.name === "code_block") return false;
    if (!node.isText) return true;
    if (node.marks.some((mark) => mark.type.name === "code")) return false;

    const text = node.text ?? "";
    for (const span of wordsIn(text, pos, (word) => {
      const lower = word.toLowerCase();
      return (
        ctx.allowed.has(lower) || ctx.ignores.has(lower) || !check(word)
      );
    })) {
      decorations.push(
        Decoration.inline(span.from, span.to, {
          class: "pm-spell-bad",
          "data-word": span.word,
        }),
      );
    }
    return true;
  });

  return DecorationSet.create(doc, decorations);
}

const spellPlugin: PMPlugin<SpellState> = new Plugin<SpellState>({
  key: spellKey,
  state: {
    init: (_, state: EditorState) => ({
      set: decorate(state.doc, spellContext.current),
      version: spellContext.current.version,
    }),
    apply: (tr, value) => {
      const meta = tr.getMeta(spellKey) as
        | { set: DecorationSet; version: number }
        | undefined;
      if (meta) return { set: meta.set, version: meta.version };
      const ctx = spellContext.current;
      if (tr.docChanged || value.version !== ctx.version) {
        return { set: decorate(tr.doc, ctx), version: ctx.version };
      }
      return value;
    },
  },
  props: {
    decorations(state: EditorState) {
      return spellKey.getState(state)?.set ?? DecorationSet.empty;
    },
    handleClick(view: EditorView, pos: number) {
      const state = spellKey.getState(view.state);
      if (!state) return false;
      const bad = state.set
        .find(pos, pos + 1)
        .find((deco) => deco.spec.class === "pm-spell-bad");
      if (!bad) return false;
      const ctx = spellContext.current;
      if (!ctx.typo) return false;
      const word = view.state.doc.textBetween(bad.from, bad.to, " ");
      const suggestions = ctx.typo
        .suggest(word, 8)
        .filter((s) => s !== word)
        .slice(0, 6);
      const coords = view.coordsAtPos(pos);
      useSpellStore.getState().openPopover({
        from: bad.from,
        to: bad.to,
        word,
        suggestions,
        x: coords.left,
        y: coords.bottom + 8,
      });
      return true;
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
          set: decorate(editorView.state.doc, ctx),
          version: ctx.version,
        }),
      );
    });
    return { destroy: () => unsubscribe() };
  },
});

export const spellcheckPlugin = Extension.create({
  name: "skribstoSpellcheck",
  addProseMirrorPlugins() {
    return [spellPlugin];
  },
});
/**
 * Codex mention decorations.
 *
 * Scans every text block for Story Bible names and aliases (word-boundary,
 * case-insensitive) and underlines them with `pm-codex`. The index lives in a
 * module-level object the React layer refreshes; the plugin rebuilds when the
 * document changes or the index version bumps, so edits to codex entries
 * light up the manuscript without a reload.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorState } from "@tiptap/pm/state";
import type { Plugin as PMPlugin } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";

export interface CodexIndexItem {
  id: string;
  /** Lowercased names + aliases; anything shorter than 3 chars is dropped. */
  terms: string[];
}

/** Mutable index shared with the React layer (bump `version` on change). */
export const codexIndex: { current: CodexIndexItem[]; version: number } = {
  current: [],
  version: 0,
};

export function refreshCodexIndex(items: CodexIndexItem[]): void {
  codexIndex.current = items.filter((item) =>
    item.terms.some((term) => term.length >= 3),
  );
  codexIndex.version += 1;
}

const WORD_EDGE = /[\w'-]/;

interface Range {
  from: number;
  to: number;
  id: string;
}

function decorate(doc: PMNode, index: CodexIndexItem[]): DecorationSet {
  if (index.length === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    const text = node.textBetween(0, node.content.size);
    const lower = text.toLowerCase();
    const ranges: Range[] = [];

    for (const item of index) {
      for (const term of item.terms) {
        if (term.length < 3) continue;
        let from = 0;
        for (;;) {
          const hit = lower.indexOf(term, from);
          if (hit === -1) break;
          const before = hit === 0 ? "" : text[hit - 1];
          const after =
            hit + term.length >= text.length ? "" : text[hit + term.length];
          if (!WORD_EDGE.test(before) && !WORD_EDGE.test(after)) {
            ranges.push({ from: hit, to: hit + term.length, id: item.id });
          }
          from = hit + Math.max(1, term.length);
        }
      }
    }

    ranges.sort((a, b) => a.from - b.from || b.to - a.to);
    let lastEnd = -1;
    for (const range of ranges) {
      if (range.from < lastEnd) continue; // first (longest-first) wins overlaps
      lastEnd = range.to;
      decorations.push(
        Decoration.inline(pos + 1 + range.from, pos + 1 + range.to, {
          class: "pm-codex",
          "data-codex-id": range.id,
        }),
      );
    }
  });

  return DecorationSet.create(doc, decorations);
}

interface MentionState {
  set: DecorationSet;
  version: number;
}

const mentionKey = new PluginKey<MentionState>("skribstoCodexMentions");

const mentionPlugin: PMPlugin<MentionState> = new Plugin<MentionState>({
  key: mentionKey,
  state: {
    init: (_, state: EditorState) => ({
      set: decorate(state.doc, codexIndex.current),
      version: codexIndex.version,
    }),
    apply: (tr, value) => {
      if (tr.docChanged || value.version !== codexIndex.version) {
        return {
          set: decorate(tr.doc, codexIndex.current),
          version: codexIndex.version,
        };
      }
      return value;
    },
  },
  props: {
    // prosemirror-view invokes this with `view.state`; go through the
    // module-level key so we never depend on `this` being bound.
    decorations(state: EditorState) {
      return mentionKey.getState(state)?.set ?? DecorationSet.empty;
    },
  },
});

export const codexMentionsPlugin = Extension.create({
  name: "skribstoCodexMentions",
  addProseMirrorPlugins() {
    return [mentionPlugin];
  },
});

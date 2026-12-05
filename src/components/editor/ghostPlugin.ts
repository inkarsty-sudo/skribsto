/**
 * Ghost continuation.
 *
 * While the model writes the next lines, the streamed text is drawn as a
 * faded inline widget at the cursor — the author sees the suggestion land in
 * the prose itself, not in a side panel. Tab accepts (the text becomes real
 * paragraphs), Escape dismisses. Any real edit by the author clears the
 * ghost: suggestions never survive a document change.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export interface GhostState {
  /** The streamed continuation; empty when no ghost is active. */
  text: string;
  /** PM position the widget is anchored to; null when inactive. */
  pos: number | null;
}

const EMPTY: GhostState = { text: "", pos: null };

export const ghostKey = new PluginKey<GhostState>("skribstoGhost");

function decorations(state: EditorState): DecorationSet {
  const ghost = ghostKey.getState(state);
  if (!ghost || !ghost.text || ghost.pos === null) return DecorationSet.empty;
  const pos = Math.min(Math.max(ghost.pos, 0), state.doc.content.size);
  const el = document.createElement("span");
  el.className = "pm-ghost";
  el.textContent = ghost.text;
  el.setAttribute("aria-hidden", "true");
  return DecorationSet.create(state.doc, [
    Decoration.widget(pos, () => el, { side: 1, key: "skribsto-ghost" }),
  ]);
}

/** Draw (or update) the ghost at `pos`. Passing "" clears it. */
export function setGhost(view: EditorView, text: string, pos: number | null): void {
  const tr: Transaction = view.state.tr.setMeta(ghostKey, {
    text: text.trim().length > 0 ? text : "",
    pos: text.trim().length > 0 ? pos : null,
  });
  view.dispatch(tr);
}

export function getGhost(state: EditorState): GhostState | null {
  return ghostKey.getState(state) ?? null;
}

export function getGhostText(state: EditorState): string {
  return ghostKey.getState(state)?.text ?? "";
}

export function hasGhost(state: EditorState): boolean {
  const ghost = ghostKey.getState(state);
  return Boolean(ghost && ghost.text && ghost.pos !== null);
}

/** One extension per editor instance, so views never share ghost state. */
export function createGhostExtension(): Extension {
  const plugin = new Plugin<GhostState>({
    key: ghostKey,
    state: {
      init: () => EMPTY,
      apply: (tr, value) => {
        const meta = tr.getMeta(ghostKey) as GhostState | undefined;
        if (meta) return meta;
        // The author typed, deleted, or accepted something: the suggestion
        // is stale by definition.
        if (tr.docChanged) return EMPTY;
        return value;
      },
    },
    props: {
      decorations(state: EditorState) {
        return decorations(state);
      },
    },
  });

  return Extension.create({
    name: "skribstoGhost",
    addProseMirrorPlugins() {
      return [plugin];
    },
  });
}
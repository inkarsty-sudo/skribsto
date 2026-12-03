/**
 * Focus-mode decoration plugin.
 *
 * Marks the top-level block (paragraph/heading/quote) that contains the
 * cursor with `pm-focus-active`. The dimming itself is pure CSS gated on the
 * editor root carrying `.pm-focus`, so toggling the mode never rebuilds the
 * document or loses the cursor.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorView } from "@tiptap/pm/view";

const BLOCKS = new Set(["paragraph", "heading", "blockquote"]);

export const focusModeKey = new PluginKey("skribstoFocusMode");

export const focusModePlugin = Extension.create({
  name: "skribstoFocusMode",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: focusModeKey,
        view: () => {
          const build = (editorView: EditorView): DecorationSet => {
            const { state } = editorView;
            const cursor = state.selection.$from.pos;
            const decorations: Decoration[] = [];
            let activeFrom = -1;

            state.doc.forEach((node, offset) => {
              if (!BLOCKS.has(node.type.name)) return;
              const start = offset;
              const end = offset + node.nodeSize;
              if (start <= cursor && cursor <= end) activeFrom = start;
              decorations.push(
                Decoration.node(start, end, {
                  class:
                    start === activeFrom || (activeFrom === -1 && start <= cursor)
                      ? "pm-focus-active"
                      : "pm-focus-dim",
                }),
              );
            });
            return DecorationSet.create(state.doc, decorations);
          };

          return {
            update: (editorView) => build(editorView),
          };
        },
      }),
    ];
  },
});

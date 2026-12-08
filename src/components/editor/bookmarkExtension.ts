/**
 * Paragraph bookmark markers (ROADMAP §7 item 102).
 *
 * Keeps the project's bookmark list for *this* document in a ProseMirror
 * state field and decorates whichever top-level blocks they resolve to.
 * Resolution is preview-first (see `lib/bookmarks`), so decorations
 * follow the text as edits shift paragraph indexes; `setBookmarkMarks`
 * pushes fresh lists from the store, and any document change re-resolves
 * the marks already held.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { resolveBookmark } from "../../lib/bookmarks";

export interface BookmarkMark {
  paraIndex: number;
  preview: string;
}

interface BookmarkState {
  marks: BookmarkMark[];
  decos: DecorationSet;
}

export const bookmarkPluginKey = new PluginKey<BookmarkState>(
  "skribstoBookmarks",
);

const EMPTY: BookmarkState = {
  marks: [],
  decos: DecorationSet.empty,
};

/** Top-level block texts, in document order — the resolution input. */
function blockTexts(state: EditorState): string[] {
  const blocks: string[] = [];
  state.doc.forEach((node) => {
    blocks.push(node.textContent);
  });
  return blocks;
}

function computeDecos(state: EditorState, marks: BookmarkMark[]): DecorationSet {
  if (marks.length === 0) return DecorationSet.empty;
  const blocks = blockTexts(state);
  const decos: Decoration[] = [];
  // Resolve each mark against the block list, then walk to that block's
  // position for the node decoration.
  for (const mark of marks) {
    const index = resolveBookmark(blocks, mark);
    if (index === null) continue;
    let markPos = 0;
    for (let i = 0; i < index; i++) {
      markPos += state.doc.child(i).nodeSize;
    }
    decos.push(
      Decoration.node(markPos, markPos + state.doc.child(index).nodeSize, {
        class: "pm-bookmark",
      }),
    );
  }
  return DecorationSet.create(state.doc, decos);
}

export const bookmarkExtension = Extension.create({
  name: "skribstoBookmarks",

  addProseMirrorPlugins() {
    const key = bookmarkPluginKey;
    return [
      new Plugin<BookmarkState>({
        key,
        state: {
          init: () => EMPTY,
          apply(tr, prev, _old, newState) {
            const meta = tr.getMeta(key) as BookmarkMark[] | undefined;
            if (meta) {
              return { marks: meta, decos: computeDecos(newState, meta) };
            }
            if (tr.docChanged) {
              // Indexes may have drifted; re-resolve the same marks.
              return {
                marks: prev.marks,
                decos: computeDecos(newState, prev.marks),
              };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return key.getState(state)?.decos ?? null;
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      setBookmarkMarks:
        (marks: BookmarkMark[]) =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(bookmarkPluginKey, marks));
          }
          return true;
        },
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    skribstoBookmarks: {
      /** Replace this document's bookmark marks (store → decorations). */
      setBookmarkMarks: (marks: BookmarkMark[]) => ReturnType;
    };
  }
}

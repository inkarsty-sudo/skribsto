/**
 * Find & replace extension (roadmap item 97).
 *
 * Holds the query + computed matches in a ProseMirror state field,
 * decorates every hit, and moves the real selection to the current
 * match so native scrolling and the Replace button agree on what
 * "current" means. All scanning lives in `lib/findReplace` (pure,
 * unit-tested); this file only wires transactions.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  currentMatch,
  findInDoc,
  replaceAllEdits,
  type DocMatch,
} from "../../lib/findReplace";

interface FindState {
  query: string;
  caseSensitive: boolean;
  matches: DocMatch[];
}

export const findPluginKey = new PluginKey<FindState>("skribstoFind");

const EMPTY: FindState = { query: "", caseSensitive: false, matches: [] };

function matchesFor(state: EditorState): DocMatch[] {
  return findPluginKey.getState(state)?.matches ?? [];
}

/** Next match strictly after the selection's start, wrapping. */
function matchAfter(matches: DocMatch[], from: number): DocMatch | null {
  if (matches.length === 0) return null;
  return matches.find((m) => m.from >= from) ?? matches[0];
}

/** Previous match strictly before the selection's end, wrapping. */
function matchBefore(matches: DocMatch[], to: number): DocMatch | null {
  if (matches.length === 0) return null;
  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i].to <= to) return matches[i];
  }
  return matches[matches.length - 1];
}

export const findExtension = Extension.create({
  name: "skribstoFind",

  addProseMirrorPlugins() {
    const key = findPluginKey;
    return [
      new Plugin<FindState>({
        key,
        state: {
          init: () => EMPTY,
          apply(tr, prev, _old, newState) {
            const meta = tr.getMeta(key) as Partial<FindState> | undefined;
            const next = meta ? { ...prev, ...meta } : prev;
            if (!next.query) return { ...next, matches: [] };
            if (meta || tr.docChanged) {
              return {
                ...next,
                matches: findInDoc(newState.doc, next.query, next.caseSensitive),
              };
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            const { matches } = key.getState(state) ?? EMPTY;
            if (matches.length === 0) return null;
            const sel = state.selection;
            return DecorationSet.create(
              state.doc,
              matches.map((match) => {
                const current =
                  match.from === sel.from && match.to === sel.to;
                return Decoration.inline(match.from, match.to, {
                  class: current ? "pm-find-hit pm-find-current" : "pm-find-hit",
                });
              }),
            );
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      setFindQuery:
        (query: string, caseSensitive: boolean) =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(
              state.tr.setMeta(findPluginKey, { query, caseSensitive }),
            );
          }
          return true;
        },
      closeFind:
        () =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(findPluginKey, { query: "" }));
          }
          return true;
        },
      findNext:
        () =>
        ({ state, dispatch }) => {
          const match = matchAfter(matchesFor(state), state.selection.from);
          if (!match || !dispatch) return false;
          dispatch(
            state.tr
              .setSelection(
                TextSelection.create(state.doc, match.from, match.to),
              )
              .scrollIntoView(),
          );
          return true;
        },
      findPrev:
        () =>
        ({ state, dispatch }) => {
          const match = matchBefore(matchesFor(state), state.selection.to);
          if (!match || !dispatch) return false;
          dispatch(
            state.tr
              .setSelection(
                TextSelection.create(state.doc, match.from, match.to),
              )
              .scrollIntoView(),
          );
          return true;
        },
      replaceCurrent:
        (replacement: string) =>
        ({ state, dispatch }) => {
          const { query, caseSensitive } = findPluginKey.getState(state) ?? EMPTY;
          const match = currentMatch(
            matchesFor(state),
            state.selection.from,
            state.selection.to,
          );
          if (!match || !dispatch) return false;
          let tr = state.tr.insertText(replacement, match.from, match.to);
          // Land on the next occurrence so Replace can be hammered.
          const fresh = findInDoc(tr.doc, query, caseSensitive);
          const next =
            fresh.find((m) => m.from >= match.from + replacement.length) ??
            fresh[0];
          if (next) {
            tr = tr.setSelection(
              TextSelection.create(tr.doc, next.from, next.to),
            );
          }
          dispatch(tr.scrollIntoView());
          return true;
        },
      replaceAllMatches:
        (replacement: string) =>
        ({ state, dispatch }) => {
          const edits = replaceAllEdits(
            state.doc,
            findPluginKey.getState(state)?.query ?? "",
            replacement,
            findPluginKey.getState(state)?.caseSensitive ?? false,
          );
          if (edits.length === 0 || !dispatch) return false;
          let tr = state.tr;
          for (const edit of edits) {
            tr = tr.insertText(edit.text, edit.from, edit.to);
          }
          dispatch(tr.scrollIntoView());
          return true;
        },
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    skribstoFind: {
      setFindQuery: (query: string, caseSensitive: boolean) => ReturnType;
      closeFind: () => ReturnType;
      findNext: () => ReturnType;
      findPrev: () => ReturnType;
      replaceCurrent: (replacement: string) => ReturnType;
      replaceAllMatches: (replacement: string) => ReturnType;
    };
  }
}

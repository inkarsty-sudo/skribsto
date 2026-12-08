/**
 * The tracked-changes extension: the `trackChange` mark (redline
 * rendering) plus the plugin that (a) turns ordinary edits into redlines
 * while recording is on and (b) re-applies the per-document sidecar when
 * the editor opens, so pending redlines survive the markdown round-trip.
 *
 * All document math lives in lib/track.ts (pure, unit-tested); this file
 * only wires it to ProseMirror and the store.
 */
import { Extension, Mark } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import {
  TRACK_MARK,
  TRACK_META,
  buildSidecarRestore,
  buildTrackFollowUp,
  planTrackEdits,
  readTrackSidecar,
} from "../../lib/track";
import { useTrackStore } from "../../stores/trackStore";
import { extractPlain } from "./proseDecoration";

const trackKey = new PluginKey("skribstoTrack");

/** The redline mark: `type` is insert (proposed) or delete (struck). */
export const TrackMark = Mark.create({
  name: TRACK_MARK,
  addAttributes() {
    return {
      type: { default: "insert" },
      at: { default: 0 },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-track]" }];
  },
  renderHTML({ HTMLAttributes }) {
    const type = HTMLAttributes.type === "delete" ? "delete" : "insert";
    return [
      "span",
      {
        class: `pm-track pm-track-${type}`,
        "data-track": type,
      },
      0,
    ];
  },
});

export function trackPlugin(documentId: string): Extension {
  return Extension.create({
    name: "skribstoTrack",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: trackKey,
          appendTransaction: (transactions, oldState, newState) => {
            // Our own follow-up (or a sidecar restore) never re-tracks.
            if (transactions.some((t) => t.getMeta(TRACK_META))) return null;
            const docTrs = transactions.filter((t) => t.docChanged);
            if (docTrs.length !== 1) return null;
            const tr = docTrs[0];
            // Undo/redo (best-effort key match) restore, they don't edit.
            if (tr.getMeta("history$")) return null;
            if (!useTrackStore.getState().enabled) return null;
            const plan = planTrackEdits(oldState.doc, tr);
            if (!plan) return null;
            return buildTrackFollowUp(newState, plan);
          },
          view: (editorView) => {
            // The sidecar was written before the app closed: re-apply the
            // redlines after the view exists (microtask — never during
            // the EditorView constructor).
            queueMicrotask(() => {
              if (editorView.isDestroyed) return;
              const sidecar = readTrackSidecar(documentId);
              if (!sidecar) return;
              if (sidecar.entries.length === 0 && sidecar.dropped.length === 0)
                return;
              const blocks = extractPlain(editorView.state.doc).blocks;
              const tr = buildSidecarRestore(editorView.state, sidecar, blocks);
              if (tr && tr.steps.length > 0) {
                editorView.dispatch(tr);
                useTrackStore.getState().bump();
              }
            });
            return {
              destroy: () => {
                /* sidecar is rewritten on every save */
              },
            };
          },
        }),
      ];
    },
  });
}

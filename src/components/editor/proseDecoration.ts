/**
 * Detector decorations.
 *
 * Analysis findings carry offsets into the document's *plain text* (the same
 * string the worker receives). This module owns the one true extraction from
 * a ProseMirror document — `extractPlain` — plus the offset → position
 * mapping back, so underline positions can never drift from what was
 * analyzed. Each editor instance gets its own extension (and therefore its
 * own findings index); split and scrivenings views never share decorations.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorState } from "@tiptap/pm/state";
import type { Plugin as PMPlugin } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Finding } from "../../lib/prose/analyze";
import { getView } from "./viewRegistry";

/** Hard cap on simultaneously drawn decorations (long manuscripts). */
const MAX_DECORATIONS = 800;

export interface PlainBlock {
  /** Offset of this block's text inside the joined plain text. */
  start: number;
  /** PM position of the block's first character. */
  pmFrom: number;
  length: number;
}

export interface PlainExtract {
  text: string;
  blocks: PlainBlock[];
}

/**
 * The single source of plain-text truth: blocks joined with "\n". The editor
 * sends `.text` to the worker; decorations map through `.blocks`.
 */
export function extractPlain(doc: PMNode): PlainExtract {
  const blocks: PlainBlock[] = [];
  let text = "";
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    const blockText = node.textBetween(0, node.content.size);
    blocks.push({ start: text.length, pmFrom: pos + 1, length: blockText.length });
    if (blocks.length > 1) text += "\n";
    text += blockText;
  });
  return { text, blocks };
}

/** Map a plain-text range onto PM positions, clipped to one text block. */
function mapRange(
  blocks: PlainBlock[],
  start: number,
  end: number,
): { from: number; to: number } | null {
  let lo = 0;
  let hi = blocks.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const block = blocks[mid];
    if (start >= block.start && start < block.start + block.length) {
      found = mid;
      break;
    }
    if (start < block.start) hi = mid - 1;
    else lo = mid + 1;
  }
  if (found === -1) return null; // Landed on a separator or past the end.
  const block = blocks[found];
  const fromOffset = Math.min(start - block.start, block.length);
  const toOffset = Math.min(end - block.start, block.length);
  if (toOffset <= fromOffset) return null; // Empty or cross-block span.
  return { from: block.pmFrom + fromOffset, to: block.pmFrom + toOffset };
}

function decorate(doc: PMNode, findings: Finding[]): DecorationSet {
  if (findings.length === 0) return DecorationSet.empty;
  const { blocks } = extractPlain(doc);
  const decorations: Decoration[] = [];

  for (const finding of findings) {
    for (const span of finding.spans) {
      if (decorations.length >= MAX_DECORATIONS) {
        return DecorationSet.create(doc, decorations);
      }
      const mapped = mapRange(blocks, span.start, span.end);
      if (!mapped) continue;
      // The document may have moved since the analysis ran; only underline
      // when the text at the mapped position still matches what we saw.
      if (doc.textBetween(mapped.from, mapped.to) !== span.text) continue;
      decorations.push(
        Decoration.inline(mapped.from, mapped.to, {
          class: `pm-prose pm-prose-${finding.rule}`,
          "data-prose-rule": finding.rule,
          "data-prose-severity": finding.severity,
          title: finding.message,
        }),
      );
    }
  }
  return DecorationSet.create(doc, decorations);
}

interface ProseState {
  set: DecorationSet;
  version: number;
}

export interface ProseDecorationHandle {
  extension: Extension;
  /** Feed new findings; pass [] to silence this editor. */
  refresh: (findings: Finding[]) => void;
}

/**
 * Build a fresh detector extension for one editor instance. Keeps state out
 * of module scope so several editors can coexist (split / scrivenings).
 */
export function createProseExtension(): ProseDecorationHandle {
  const index: { current: Finding[]; version: number } = {
    current: [],
    version: 0,
  };
  const key = new PluginKey<ProseState>("skribstoProseDetector");

  const plugin: PMPlugin<ProseState> = new Plugin<ProseState>({
    key,
    state: {
      init: (_, state: EditorState) => ({
        set: decorate(state.doc, index.current),
        version: index.version,
      }),
      apply: (tr, value) => {
        if (tr.docChanged || value.version !== index.version) {
          return {
            set: decorate(tr.doc, index.current),
            version: index.version,
          };
        }
        return value;
      },
    },
    props: {
      // prosemirror-view invokes this with `view.state`.
      decorations(state: EditorState) {
        return key.getState(state)?.set ?? DecorationSet.empty;
      },
    },
  });

  const extension = Extension.create({
    name: "skribstoProseDetector",
    addProseMirrorPlugins() {
      return [plugin];
    },
  });

  return {
    extension,
    refresh(findings: Finding[]) {
      index.current = findings;
      index.version += 1;
    },
  };
}

/**
 * Select a plain-text range in whichever editor hosts `docId` and scroll it
 * into view. Returns false when the document isn't open in an editor.
 */
export function jumpToSpan(
  docId: string | null,
  start: number,
  end: number,
): boolean {
  if (!docId) return false;
  const view = getView(docId);
  if (!view) return false;
  const { blocks } = extractPlain(view.state.doc);
  const mapped = mapRange(blocks, start, end);
  if (!mapped) return false;
  const tr = view.state.tr
    .setSelection(TextSelection.create(view.state.doc, mapped.from, mapped.to))
    .scrollIntoView();
  view.dispatch(tr);
  view.focus();
  return true;
}
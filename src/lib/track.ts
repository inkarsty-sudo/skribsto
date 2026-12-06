/**
 * Tracked changes (ROADMAP 20) — the pure document logic.
 *
 * The mark contract (`trackChange` with `type: "insert" | "delete"`), the
 * grouping of marked runs into changes, the per-document sidecar that makes
 * redlines survive the markdown round-trip, and the follow-up plans that
 * turn ordinary edits into redlines while tracking is on.
 *
 * The saved markdown body is the ACCEPTED view: `htmlToMd` strips
 * delete-marked text (a block whose text is entirely deleted drops out
 * entirely) and unwraps insert marks. The sidecar — localStorage, one key
 * per document — records where each pending deletion sat (in
 * `[blockIndex, offset]` space) and which spans are proposed insertions,
 * so the next load re-applies the redlines. Exports read the body in Rust
 * and are therefore always the clean view: no backend changes, no new
 * IPC commands.
 *
 * Coordinate spaces:
 * - live positions — ProseMirror positions in the open document (marks);
 * - block/offset — the sidecar's own space: textblock ordinal in the live
 *   doc at save time, plus the accepted-text offset inside that block.
 *   Block ordinals survive the round-trip through `dropped` bookkeeping,
 *   so the `extractPlain` separator quirk never enters the math.
 */
import { ReplaceStep } from "@tiptap/pm/transform";
import type { Mark, Node as PMNode, Slice } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export const TRACK_MARK = "trackChange";
/** Meta that marks our own follow-up transactions so they never re-track. */
export const TRACK_META = "skribstoTrack";

export type TrackType = "insert" | "delete";

export interface TrackChange {
  type: TrackType;
  from: number;
  to: number;
  text: string;
  at: number;
}

export interface SidecarEntry {
  type: TrackType;
  /** Textblock ordinal in the live document at save time. */
  block: number;
  /** Accepted-text offset inside that block (insert: range; delete: anchor). */
  start: number;
  end: number;
  /** Delete runs carry their text; inserts are already in the body. */
  text: string;
  at: number;
}

/** A textblock whose entire text is tracked deletions (dropped on save). */
export interface DroppedBlock {
  index: number;
  tag: string;
  text: string;
}

export interface TrackSidecar {
  version: 1;
  dropped: DroppedBlock[];
  entries: SidecarEntry[];
}

/** Minimal shape of `extractPlain`'s blocks — keeps this module store-free. */
export interface PlainBlockLike {
  start: number;
  pmFrom: number;
  length: number;
}

function isMarked(node: PMNode, type: TrackType): boolean {
  return node.marks.some(
    (m) => m.type.name === TRACK_MARK && m.attrs.type === type,
  );
}

function markAt(node: PMNode, type: TrackType): number {
  const mark = node.marks.find(
    (m) => m.type.name === TRACK_MARK && m.attrs.type === type,
  );
  return Number(mark?.attrs.at) || 0;
}

/** Word/char counting sees the accepted view: deletions are not text. */
export function acceptedText(doc: PMNode): string {
  const parts: string[] = [];
  let firstBlock = true;
  doc.descendants((node) => {
    if (node.isText) {
      if (!isMarked(node, "delete")) parts.push(node.text ?? "");
      return false;
    }
    if (node.isTextblock) {
      if (!firstBlock) parts.push(" ");
      firstBlock = false;
    }
    return true;
  });
  return parts.join("");
}

/** Group marked runs into changes; adjacent same-type runs merge. */
export function collectChanges(doc: PMNode): TrackChange[] {
  const changes: TrackChange[] = [];
  let open: TrackChange | null = null;
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const mark = node.marks.find((m) => m.type.name === TRACK_MARK);
    if (!mark) {
      open = null;
      return true;
    }
    const type = mark.attrs.type as TrackType;
    const text = node.text ?? "";
    if (open && open.type === type && open.to === pos) {
      open.to = pos + node.nodeSize;
      open.text += text;
    } else {
      open = {
        type,
        from: pos,
        to: pos + node.nodeSize,
        text,
        at: Number(mark.attrs.at) || 0,
      };
      changes.push(open);
    }
    return true;
  });
  return changes;
}

// ---------------------------------------------------------------------------
// Sidecar
// ---------------------------------------------------------------------------

const SIDECAR_PREFIX = "skribsto:track:";
const SIDECAR_VERSION = 1 as const;

function blockTag(node: PMNode, parent: PMNode | null): string {
  // Mirror htmlToMd exactly: only top-level headings and top-level /
  // list-item paragraphs drop out of the body; blockquote content survives
  // as `>` lines, so those blocks keep their entries instead.
  if (parent && parent.type.name === "doc" && node.type.name === "heading")
    return `h${node.attrs.level ?? 1}`;
  if (
    node.type.name === "paragraph" &&
    parent &&
    (parent.type.name === "doc" || parent.type.name === "listItem")
  )
    return "p";
  return "";
}

/**
 * Extract the sidecar from the live document: accepted-text offsets inside
 * each textblock, plus the list of delete-only blocks htmlToMd will drop.
 */
export function sidecarFromDoc(doc: PMNode): TrackSidecar {
  const dropped: DroppedBlock[] = [];
  const entries: SidecarEntry[] = [];
  let blockIndex = -1;
  doc.descendants((node, _pos, parent) => {
    if (!node.isTextblock) return true;
    blockIndex += 1;

    // Would htmlToMd drop this block? (all of its text is deletions)
    let hasText = false;
    let allDelete = true;
    let text = "";
    node.descendants((inner) => {
      if (!inner.isText) return true;
      const t = inner.text ?? "";
      if (t) {
        hasText = true;
        text += t;
        if (!isMarked(inner, "delete")) allDelete = false;
      }
      return true;
    });
    const tag = blockTag(node, parent);
    if (hasText && allDelete && tag) {
      dropped.push({ index: blockIndex, tag, text });
      return true;
    }

    let local = 0;
    let openIns: SidecarEntry | null = null;
    const closeIns = () => {
      if (openIns) {
        entries.push(openIns);
        openIns = null;
      }
    };
    node.descendants((inner) => {
      if (!inner.isText) return true;
      const t = inner.text ?? "";
      if (!t) return true;
      if (isMarked(inner, "delete")) {
        closeIns();
        const last = entries[entries.length - 1];
        if (last && last.type === "delete" && last.start === local && last.block === blockIndex) {
          last.text += t;
        } else {
          entries.push({
            type: "delete",
            block: blockIndex,
            start: local,
            end: local,
            text: t,
            at: markAt(inner, "delete"),
          });
        }
      } else if (isMarked(inner, "insert")) {
        if (!openIns) {
          openIns = {
            type: "insert",
            block: blockIndex,
            start: local,
            end: local + t.length,
            text: "",
            at: markAt(inner, "insert"),
          };
        } else {
          openIns.end = local + t.length;
        }
        local += t.length;
      } else {
        closeIns();
        local += t.length;
      }
      return true;
    });
    closeIns();
    return true;
  });
  return { version: SIDECAR_VERSION, dropped, entries };
}

export function serializeSidecar(sidecar: TrackSidecar): string {
  return JSON.stringify(sidecar);
}

export function parseSidecar(raw: string | null): TrackSidecar | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Partial<TrackSidecar>;
    if (obj.version !== SIDECAR_VERSION) return null;
    const dropped = Array.isArray(obj.dropped)
      ? obj.dropped.filter(
          (d): d is DroppedBlock =>
            !!d && typeof d.index === "number" && typeof d.tag === "string" && typeof d.text === "string",
        )
      : [];
    const entries = Array.isArray(obj.entries)
      ? obj.entries.filter(
          (e): e is SidecarEntry =>
            !!e &&
            (e.type === "insert" || e.type === "delete") &&
            typeof e.block === "number" &&
            typeof e.start === "number" &&
            typeof e.end === "number" &&
            typeof e.text === "string",
        )
      : [];
    return { version: SIDECAR_VERSION, dropped, entries };
  } catch {
    return null;
  }
}

export function readTrackSidecar(docId: string): TrackSidecar | null {
  try {
    return parseSidecar(window.localStorage.getItem(SIDECAR_PREFIX + docId));
  } catch {
    return null;
  }
}

export function writeTrackSidecar(docId: string, doc: PMNode): void {
  try {
    const sidecar = sidecarFromDoc(doc);
    const key = SIDECAR_PREFIX + docId;
    if (sidecar.entries.length === 0 && sidecar.dropped.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, serializeSidecar(sidecar));
    }
  } catch {
    /* storage unavailable: redlines live for this session only */
  }
}

export function clearTrackSidecar(docId: string): void {
  try {
    window.localStorage.removeItem(SIDECAR_PREFIX + docId);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Follow-up plan: turn an ordinary edit into redlines (tracking is on)
// ---------------------------------------------------------------------------

export interface TrackPlan {
  /** Deleted inline content to restore as delete-marked, final coords, DESC. */
  restores: { pos: number; slice: Slice }[];
  /** Newly inserted ranges to mark, final coords, already shift-adjusted. */
  insertRanges: { from: number; to: number }[];
}

function sliceIsInline(slice: Slice): boolean {
  if (slice.content.childCount === 0) return false;
  for (let i = 0; i < slice.content.childCount; i++) {
    if (!slice.content.child(i).isInline) return false;
  }
  return true;
}

/**
 * Plan the follow-up for one document-changing transaction: inline
 * deletions come back as delete-marked text, insertions get the insert
 * mark. Structural edits (paragraph joins/splits, multi-block deletes)
 * pass through untouched — v1 tracks line edits inside a textblock.
 * Returns null when nothing needs to happen.
 */
export function planTrackEdits(startDoc: PMNode, tr: Transaction): TrackPlan | null {
  if (!tr.docChanged || tr.steps.length === 0) return null;

  let doc = startDoc;
  const rawRestores: { stepIndex: number; pos: number; slice: Slice }[] = [];
  const rawInserts: { stepIndex: number; from: number; to: number }[] = [];

  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i];
    if (step instanceof ReplaceStep) {
      const delLen = step.to - step.from;
      const insLen = step.slice.size;
      if (delLen > 0) {
        const deleted = doc.slice(step.from, step.to);
        if (sliceIsInline(deleted)) {
          rawRestores.push({ stepIndex: i, pos: step.from, slice: deleted });
        }
      }
      // Only a fully closed slice is content that did not exist in place:
      // replaceRange wraps structural edits in an open slice that re-includes
      // surviving nodes — those are not insertions.
      if (insLen > 0 && step.slice.openStart === 0 && step.slice.openEnd === 0) {
        rawInserts.push({
          stepIndex: i,
          from: step.from,
          to: step.from + insLen,
        });
      }
    }
    const applied = step.apply(doc);
    if (applied.failed || !applied.doc) return null;
    doc = applied.doc;
  }
  if (rawRestores.length === 0 && rawInserts.length === 0) return null;

  // Map each step's positions through the steps that follow it.
  const through = (stepIndex: number) => tr.mapping.slice(stepIndex + 1);

  const restores: TrackPlan["restores"] = [];
  for (const r of rawRestores) {
    // assoc -1: when a later step inserted at the very same point (type
    // over a selection), the struck text stays BEFORE the new text.
    const mapped = through(r.stepIndex).mapResult(r.pos, -1);
    // A later step in the same transaction deleted this region again —
    // resurrecting the text would undo the user's newest edit.
    if (mapped.deleted) continue;
    restores.push({ pos: mapped.pos, slice: r.slice });
  }
  restores.sort((a, b) => b.pos - a.pos);

  const insertRanges: TrackPlan["insertRanges"] = [];
  for (const r of rawInserts) {
    const map = through(r.stepIndex);
    const from = map.map(r.from, -1);
    const to = map.map(r.to, 1);
    // Shift past restored text that lands at/before this range.
    let shift = 0;
    for (const restore of restores) {
      if (restore.pos <= from) shift += restore.slice.content.size;
    }
    if (to + shift > from + shift) {
      insertRanges.push({ from: from + shift, to: to + shift });
    }
  }
  if (restores.length === 0 && insertRanges.length === 0) return null;
  return { restores, insertRanges };
}

/** Build the follow-up transaction for a plan (meta-tagged, never re-tracked). */
export function buildTrackFollowUp(
  state: EditorState,
  plan: TrackPlan,
): Transaction | null {
  const markType = state.schema.marks[TRACK_MARK];
  if (!markType) return null;
  const now = Date.now();
  const tr = state.tr.setMeta(TRACK_META, true);
  for (const restore of restoresForApply(plan)) {
    tr.replaceWith(restore.pos, restore.pos, restore.slice.content);
    tr.addMark(
      restore.pos,
      restore.pos + restore.slice.content.size,
      markType.create({ type: "delete", at: now }),
    );
  }
  for (const range of plan.insertRanges) {
    if (range.to > range.from) {
      tr.addMark(
        range.from,
        range.to,
        markType.create({ type: "insert", at: now }),
      );
    }
  }
  return tr.steps.length > 0 ? tr : null;
}

/** Restores are pre-sorted DESC; apply in that order so positions hold. */
function restoresForApply(plan: TrackPlan): TrackPlan["restores"] {
  return [...plan.restores].sort((a, b) => b.pos - a.pos);
}

// ---------------------------------------------------------------------------
// Sidecar restore: re-apply redlines to a freshly loaded document
// ---------------------------------------------------------------------------

interface RestoreOp {
  pos: number;
  text: string;
  tag: string;
  index: number;
  size: number;
  atEnd: boolean;
}

interface MarkOp {
  from: number;
  to: number;
  at: number;
}

function makeBlockNode(
  state: EditorState,
  op: RestoreOp,
  deleteMark: Mark,
): PMNode | null {
  const schema = state.schema;
  const text = schema.text(op.text, [deleteMark]);
  if (op.tag.startsWith("h")) {
    const heading = schema.nodes.heading;
    if (!heading) return null;
    return heading.create({ level: Number(op.tag.slice(1)) || 1 }, text);
  }
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return null;
  return paragraph.create(null, text);
}

/**
 * Re-apply a sidecar to the loaded document. `blocks` are the loaded
 * document's extractPlain blocks. Returns a meta-tagged transaction or
 * null when nothing (valid) could be restored.
 */
export function buildSidecarRestore(
  state: EditorState,
  sidecar: TrackSidecar,
  blocks: PlainBlockLike[],
): Transaction | null {
  const markType = state.schema.marks[TRACK_MARK];
  if (!markType) return null;

  const droppedSorted = sidecar.dropped.map((d) => d.index).sort((a, b) => a - b);
  const droppedSet = new Set(droppedSorted);
  const originalTotal = blocks.length + droppedSorted.length;
  const rankOf = (index: number) =>
    index - droppedSorted.filter((x) => x < index).length;
  const nextSurviving = (index: number): number | null => {
    let t = index + 1;
    while (t < originalTotal && droppedSet.has(t)) t++;
    return t < originalTotal ? t : null;
  };

  const restores: RestoreOp[] = [];
  const marks: MarkOp[] = [];

  for (const entry of sidecar.entries) {
    if (droppedSet.has(entry.block)) continue; // covered by dropped record
    const rank = rankOf(entry.block);
    if (rank < 0 || rank >= blocks.length) continue; // external drift
    const block = blocks[rank];
    if (entry.type === "insert") {
      const from = block.pmFrom + Math.min(entry.start, block.length);
      const to = block.pmFrom + Math.min(entry.end, block.length);
      if (to > from) marks.push({ from, to, at: entry.at });
    } else if (entry.text) {
      const pos = block.pmFrom + Math.min(entry.start, block.length);
      restores.push({
        pos,
        text: entry.text,
        tag: "",
        index: entry.block,
        size: entry.text.length,
        atEnd: false,
      });
    }
  }

  const atEnd: RestoreOp[] = [];
  for (const d of sidecar.dropped) {
    const next = nextSurviving(d.index);
    const rank = next === null ? -1 : rankOf(next);
    const op: RestoreOp = {
      pos: -1,
      text: d.text,
      tag: d.tag,
      index: d.index,
      size: d.text.length + 2, // paragraph/heading node wrapper
      atEnd: false,
    };
    if (next === null || rank < 0 || rank >= blocks.length) {
      op.atEnd = true;
      atEnd.push(op);
    } else {
      op.pos = blocks[rank].pmFrom - 1; // before that block
      restores.push(op);
    }
  }

  // Inserted restores shift every mark that starts at/after them.
  for (const mark of marks) {
    let shift = 0;
    for (const restore of restores) {
      if (restore.pos <= mark.from) shift += restore.size;
    }
    mark.from += shift;
    mark.to += shift;
  }

  const tr = state.tr.setMeta(TRACK_META, true);
  const deleteMark = markType.create({ type: "delete", at: Date.now() });

  const inline = restores
    .filter((r) => !r.atEnd && !r.tag)
    .sort((a, b) => b.pos - a.pos || b.index - a.index);
  const blocksInPlace = restores
    .filter((r) => !r.atEnd && r.tag)
    .sort((a, b) => b.pos - a.pos || b.index - a.index);

  for (const op of [...inline, ...blocksInPlace]) {
    if (op.tag) {
      const node = makeBlockNode(state, op, deleteMark);
      if (node) tr.insert(op.pos, node);
    } else {
      tr.replaceWith(op.pos, op.pos, state.schema.text(op.text));
      tr.addMark(op.pos, op.pos + op.text.length, deleteMark);
    }
  }
  for (const mark of marks) {
    tr.addMark(
      mark.from,
      mark.to,
      markType.create({ type: "insert", at: mark.at }),
    );
  }
  // Trailing dropped blocks append at the live end, original order first.
  for (const op of atEnd.sort((a, b) => a.index - b.index)) {
    const node = makeBlockNode(state, op, deleteMark);
    if (node) tr.insert(tr.doc.content.size, node);
  }
  return tr.steps.length > 0 ? tr : null;
}

// ---------------------------------------------------------------------------
// Accept / reject
// ---------------------------------------------------------------------------

function applyChange(
  tr: Transaction,
  state: EditorState,
  change: TrackChange,
  action: "accept" | "reject",
): void {
  const markType = state.schema.marks[TRACK_MARK];
  if (!markType) return;
  if (change.type === "insert") {
    if (action === "accept") tr.removeMark(change.from, change.to, markType);
    else tr.delete(change.from, change.to);
  } else {
    if (action === "accept") tr.delete(change.from, change.to);
    else tr.removeMark(change.from, change.to, markType);
  }
}

export function resolveTrackChange(
  view: EditorView,
  change: TrackChange,
  action: "accept" | "reject",
): void {
  const tr = view.state.tr.setMeta(TRACK_META, true);
  applyChange(tr, view.state, change, action);
  if (tr.steps.length > 0) view.dispatch(tr);
}

/** Accept/reject every change; applied back-to-front so positions hold. */
export function resolveAllTrackChanges(
  view: EditorView,
  action: "accept" | "reject",
): void {
  const changes = collectChanges(view.state.doc);
  if (changes.length === 0) return;
  const tr = view.state.tr.setMeta(TRACK_META, true);
  for (let i = changes.length - 1; i >= 0; i--) {
    applyChange(tr, view.state, changes[i], action);
  }
  if (tr.steps.length > 0) view.dispatch(tr);
}

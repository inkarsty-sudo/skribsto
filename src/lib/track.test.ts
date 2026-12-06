/**
 * Tracked changes: redline grouping, the markdown-round-trip sidecar,
 * and the follow-up plans that turn ordinary edits into redlines.
 * Everything here runs against a real ProseMirror schema in node — no
 * DOM, no stores.
 */
import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import {
  TRACK_MARK,
  TRACK_META,
  acceptedText,
  buildSidecarRestore,
  buildTrackFollowUp,
  collectChanges,
  parseSidecar,
  planTrackEdits,
  serializeSidecar,
  sidecarFromDoc,
} from "./track";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block" },
    heading: {
      content: "inline*",
      group: "block",
      attrs: { level: { default: 1 } },
    },
    blockquote: { content: "block+", group: "block" },
    bulletList: { content: "listItem+", group: "block" },
    listItem: { content: "paragraph+" },
    text: { group: "inline" },
  },
  marks: {
    [TRACK_MARK]: {
      attrs: { type: { default: "insert" }, at: { default: 0 } },
    },
  },
});

const ins = (at = 1) => schema.mark(TRACK_MARK, { type: "insert", at });
const del = (at = 2) => schema.mark(TRACK_MARK, { type: "delete", at });

function stateOf(...blocks: PMNode[]): EditorState {
  return EditorState.create({ doc: schema.nodes.doc.create(null, blocks) });
}

function p(text: string, marks?: ReturnType<typeof schema.mark>[]): PMNode {
  return schema.nodes.paragraph.create(
    null,
    text ? schema.text(text, marks) : null,
  );
}

describe("acceptedText", () => {
  it("skips delete-marked runs and keeps insert-marked text", () => {
    const mixed = schema.nodes.paragraph.create(null, [
      schema.text("keep", [ins()]),
      schema.text("gone", [del()]),
      schema.text("here"),
    ]);
    const doc = schema.nodes.doc.create(null, [mixed]);
    expect(acceptedText(doc)).toBe("keephere");
  });

  it("joins blocks like the counter expects", () => {
    const doc = schema.nodes.doc.create(null, [p("one"), p("two")]);
    expect(acceptedText(doc)).toBe("one two");
  });
});

describe("collectChanges", () => {
  it("groups adjacent same-type runs into one change", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text("hi ", undefined),
        schema.text("th", [ins(5)]),
        schema.text("ere", [ins(6)]),
        schema.text(" friend", undefined),
      ]),
    ]);
    const changes = collectChanges(doc);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ type: "insert", text: "there", at: 5 });
  });

  it("splits insert and delete runs into separate changes", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text("new", [ins()]),
        schema.text("old", [del()]),
      ]),
    ]);
    const changes = collectChanges(doc);
    expect(changes.map((c) => c.type)).toEqual(["insert", "delete"]);
    expect(changes.map((c) => c.text)).toEqual(["new", "old"]);
  });

  it("returns nothing for a clean document", () => {
    expect(collectChanges(stateOf(p("clean")).doc)).toEqual([]);
  });
});

describe("sidecarFromDoc", () => {
  it("records insert ranges and delete anchors in block/offset space", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text("abc", undefined),
        schema.text("DEF", [del()]),
        schema.text("ghi", [ins(9)]),
      ]),
    ]);
    const sidecar = sidecarFromDoc(doc);
    expect(sidecar.dropped).toEqual([]);
    expect(sidecar.entries).toHaveLength(2);
    const [deletion, insertion] = sidecar.entries;
    expect(deletion).toMatchObject({ type: "delete", block: 0, start: 3, text: "DEF" });
    expect(insertion).toMatchObject({ type: "insert", block: 0, start: 3, end: 6 });
  });

  it("drops a top-level delete-only paragraph, but keeps blockquote content", () => {
    const gone = schema.nodes.paragraph.create(null, [
      schema.text("vanish", [del()]),
    ]);
    const inQuote = schema.nodes.blockquote.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text("kept", undefined),
        schema.text("quote-gone", [del()]),
      ]),
    ]);
    const doc = schema.nodes.doc.create(null, [
      p("intro"),
      gone,
      inQuote,
    ]);
    const sidecar = sidecarFromDoc(doc);
    // Only the top-level paragraph drops; the blockquote survives as `>`.
    expect(sidecar.dropped).toEqual([
      { index: 1, tag: "p", text: "vanish" },
    ]);
    const quoteEntries = sidecar.entries.filter((e) => e.block === 2);
    expect(quoteEntries).toHaveLength(1);
    expect(quoteEntries[0]).toMatchObject({ type: "delete", text: "quote-gone" });
  });

  it("records a delete-only heading with its level tag", () => {
    const heading = schema.nodes.heading.create(
      { level: 2 },
      schema.text("title", [del()]),
    );
    const sidecar = sidecarFromDoc(schema.nodes.doc.create(null, [heading]));
    expect(sidecar.dropped).toEqual([{ index: 0, tag: "h2", text: "title" }]);
  });
});

describe("parseSidecar / serializeSidecar", () => {
  it("round-trips a valid sidecar", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text("a", [del()]),
        schema.text("b", [ins()]),
      ]),
    ]);
    const sidecar = sidecarFromDoc(doc);
    expect(parseSidecar(serializeSidecar(sidecar))).toEqual(sidecar);
  });

  it("rejects garbage and unknown versions", () => {
    expect(parseSidecar(null)).toBeNull();
    expect(parseSidecar("not json")).toBeNull();
    expect(parseSidecar('{"version":99,"dropped":[],"entries":[]}')).toBeNull();
  });
});

describe("planTrackEdits", () => {
  it("marks plain typing as an insert", () => {
    const state = stateOf(p("hello"));
    const tr = state.tr.insertText("x", 6);
    const plan = planTrackEdits(state.doc, tr);
    expect(plan).not.toBeNull();
    expect(plan!.restores).toHaveLength(0);
    expect(plan!.insertRanges).toEqual([{ from: 6, to: 7 }]);
  });

  it("restores an inline deletion as delete-marked text", () => {
    const state = stateOf(p("hello"));
    const tr = state.tr.delete(5, 6); // backspace over "o"
    const plan = planTrackEdits(state.doc, tr);
    expect(plan).not.toBeNull();
    expect(plan!.restores).toHaveLength(1);
    expect(plan!.restores[0].pos).toBe(5);
    expect(plan!.insertRanges).toHaveLength(0);
  });

  it("keeps struck text before newly typed text (type-over)", () => {
    const state = stateOf(p("hello"));
    const tr = state.tr.delete(1, 3).insertText("XY", 1);
    const plan = planTrackEdits(state.doc, tr);
    expect(plan).not.toBeNull();
    const edited = state.apply(tr);
    const follow = buildTrackFollowUp(edited, plan!);
    expect(follow).not.toBeNull();
    expect(follow!.getMeta(TRACK_META)).toBe(true);
    const after = edited.apply(follow!);
    const changes = collectChanges(after.doc);
    expect(changes.map((c) => `${c.type}:${c.text}`)).toEqual([
      "delete:he",
      "insert:XY",
    ]);
    expect(after.doc.textContent).toBe("heXYllo");
  });

  it("leaves multi-block (structural) deletions alone", () => {
    const state = stateOf(p("one"), p("two"));
    const tr = state.tr.delete(0, 6);
    const plan = planTrackEdits(state.doc, tr);
    // The slice holds paragraphs — not inline — so nothing restores.
    expect(plan).toBeNull();
  });

  it("turns a completed follow-up into real marks", () => {
    const state = stateOf(p("hello"));
    const editTr = state.tr.insertText("!", 6);
    const typing = planTrackEdits(state.doc, editTr)!;
    const edited = state.apply(editTr);
    const follow = buildTrackFollowUp(edited, typing)!;
    expect(follow.getMeta(TRACK_META)).toBe(true);
    const after = edited.apply(follow);
    const changes = collectChanges(after.doc);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ type: "insert", text: "!" });
  });
});

describe("buildSidecarRestore", () => {
  const blocksOf = (doc: PMNode) =>
    // Same shape extractPlain produces (start/ pmFrom / length).
    (() => {
      const out: { start: number; pmFrom: number; length: number }[] = [];
      let offset = 0;
      doc.descendants((node, pos) => {
        if (!node.isTextblock) return;
        const length = node.textContent.length;
        out.push({ start: offset, pmFrom: pos + 1, length });
        if (out.length > 1) offset += 1; // separator
        offset += length;
      });
      return out;
    })();

  it("re-applies a delete anchor and an insert range", () => {
    // Saved when "world" had "w" struck and "!" proposed after "hello":
    // the body reads "hello orld!" — anchors below are block/offset.
    const loaded = stateOf(
      p("hello orld!"),
    );
    const tr = buildSidecarRestore(
      loaded,
      {
        version: 1,
        dropped: [],
        entries: [
          { type: "delete", block: 0, start: 6, end: 6, text: "w", at: 10 },
          { type: "insert", block: 0, start: 10, end: 11, text: "", at: 11 },
        ],
      },
      blocksOf(loaded.doc),
    );
    expect(tr).not.toBeNull();
    const after = loaded.apply(tr!);
    expect(after.doc.textContent).toBe("hello world!");
    const changes = collectChanges(after.doc);
    expect(changes.map((c) => `${c.type}:${c.text}`)).toEqual([
      "delete:w",
      "insert:!",
    ]);
  });

  it("re-creates a dropped delete-only paragraph at the end", () => {
    const loaded = stateOf(p("kept"));
    const tr = buildSidecarRestore(
      loaded,
      {
        version: 1,
        dropped: [{ index: 1, tag: "p", text: "gone" }],
        entries: [],
      },
      blocksOf(loaded.doc),
    );
    expect(tr).not.toBeNull();
    const after = loaded.apply(tr!);
    expect(after.doc.childCount).toBe(2);
    expect(after.doc.textContent).toBe("keptgone");
    expect(collectChanges(after.doc)).toMatchObject([
      { type: "delete", text: "gone" },
    ]);
  });

  it("re-creates a dropped paragraph before surviving blocks", () => {
    const loaded = stateOf(p("second"));
    const tr = buildSidecarRestore(
      loaded,
      {
        version: 1,
        dropped: [{ index: 0, tag: "p", text: "first" }],
        entries: [],
      },
      blocksOf(loaded.doc),
    );
    expect(tr).not.toBeNull();
    const after = loaded.apply(tr!);
    expect(after.doc.childCount).toBe(2);
    expect(after.doc.firstChild!.textContent).toBe("first");
    expect(after.doc.textContent).toBe("firstsecond");
  });

  it("returns null when there is nothing to restore", () => {
    const loaded = stateOf(p("plain"));
    expect(
      buildSidecarRestore(
        loaded,
        { version: 1, dropped: [], entries: [] },
        blocksOf(loaded.doc),
      ),
    ).toBeNull();
  });
});

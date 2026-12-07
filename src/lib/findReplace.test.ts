/**
 * Find & replace scanning: position round-trips against the real
 * schema, mark-crossing matches, case folding, block boundaries, and
 * the descending replace-all edit order.
 */
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { EditorState } from "@tiptap/pm/state";
import {
  currentMatch,
  findInDoc,
  replaceAllEdits,
} from "./findReplace";

const schema = getSchema([StarterKit]);

function para(...nodes: unknown[]) {
  return schema.nodes.paragraph.create(null, nodes as never);
}

function doc(...blocks: unknown[]) {
  return schema.nodes.doc.create(null, blocks as never);
}

function text(value: string, marks: unknown[] = []) {
  return schema.text(value, marks as never);
}

function bold(value: string) {
  return text(value, [schema.marks.bold.create()]);
}

function italic(value: string) {
  return text(value, [schema.marks.italic.create()]);
}

describe("findInDoc", () => {
  it("finds every match and round-trips its exact text", () => {
    const target = doc(para(text("hello world, hello again")));
    const matches = findInDoc(target, "hello");
    expect(matches).toHaveLength(2);
    for (const match of matches) {
      expect(target.textBetween(match.from, match.to)).toBe("hello");
    }
  });

  it("matches across marks inside one block", () => {
    const target = doc(para(text("hel"), bold("lo")));
    const matches = findInDoc(target, "hello");
    expect(matches).toHaveLength(1);
    expect(target.textBetween(matches[0].from, matches[0].to)).toBe("hello");
  });

  it("folds case unless asked not to", () => {
    const target = doc(para(text("The THE the")));
    expect(findInDoc(target, "the")).toHaveLength(3);
    expect(findInDoc(target, "the", true)).toHaveLength(1);
  });

  it("never matches across blocks", () => {
    const target = doc(para(text("ab")), para(text("cd")));
    expect(findInDoc(target, "abcd")).toHaveLength(0);
    expect(findInDoc(target, "ab")).toHaveLength(1);
    expect(findInDoc(target, "cd")).toHaveLength(1);
  });

  it("returns nothing for an empty query", () => {
    expect(findInDoc(doc(para(text("abc"))), "")).toEqual([]);
  });

  it("finds matches spanning several text chunks (marks mid-word)", () => {
    const target = doc(para(text("mis"), italic("spell"), text("ed day")));
    const matches = findInDoc(target, "misspelled");
    expect(matches).toHaveLength(1);
    expect(target.textBetween(matches[0].from, matches[0].to)).toBe(
      "misspelled",
    );
  });
});

describe("replaceAllEdits", () => {
  it("returns edits in descending order so each application is safe", () => {
    const target = doc(para(text("aXaXa")));
    const edits = replaceAllEdits(target, "X", "yy");
    expect(edits).toHaveLength(2);
    expect(edits[0].from).toBeGreaterThan(edits[1].from);
  });

  it("applied to a transaction rewrites every match", () => {
    const target = doc(para(text("cat cat cat")));
    const state = EditorState.create({ schema, doc: target });
    let tr = state.tr;
    for (const edit of replaceAllEdits(target, "cat", "dog")) {
      tr = tr.insertText(edit.text, edit.from, edit.to);
    }
    expect(tr.doc.textContent).toBe("dog dog dog");
  });

  it("an empty query produces no edits", () => {
    expect(replaceAllEdits(doc(para(text("abc"))), "", "!")).toEqual([]);
  });
});

describe("currentMatch", () => {
  const matches = [
    { from: 2, to: 5 },
    { from: 10, to: 13 },
    { from: 20, to: 23 },
  ];

  it("prefers the match under the selection", () => {
    expect(currentMatch(matches, 10, 13)).toEqual(matches[1]);
    expect(currentMatch(matches, 11, 12)).toEqual(matches[1]);
  });

  it("otherwise takes the next match after the caret, wrapping", () => {
    expect(currentMatch(matches, 0, 0)).toEqual(matches[0]);
    expect(currentMatch(matches, 14, 14)).toEqual(matches[2]);
    expect(currentMatch(matches, 30, 30)).toEqual(matches[0]);
  });

  it("is null when there is nothing to replace", () => {
    expect(currentMatch([], 0, 0)).toBeNull();
  });
});

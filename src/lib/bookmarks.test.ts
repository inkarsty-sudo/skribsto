import { describe, expect, it } from "vitest";
import type { Bookmark } from "../types";
import { blockPreview, bookmarkAt, normalizePreview, resolveBookmark } from "./bookmarks";

const mark = (paraIndex: number, preview: string): Bookmark => ({
  docId: "doc-1",
  paraIndex,
  preview,
  createdAt: "2026-12-07T00:00:00.000Z",
});

describe("blockPreview / normalizePreview", () => {
  it("collapses whitespace and caps the length", () => {
    expect(normalizePreview("  a\n\t b  c ")).toBe("a b c");
    expect(blockPreview("x".repeat(200))).toHaveLength(80);
    expect(blockPreview("  The   storm\t broke ")).toBe("The storm broke");
  });
});

describe("resolveBookmark", () => {
  const blocks = ["Opening line.", "The storm broke over the bay.", "Later."];

  it("resolves by preview even after indexes drift", () => {
    // Stored index is stale (0), but the preview still names the block.
    expect(resolveBookmark(blocks, { paraIndex: 0, preview: "The storm broke" })).toBe(1);
  });

  it("falls back to the stored index when the preview no longer matches", () => {
    expect(resolveBookmark(blocks, { paraIndex: 2, preview: "gone forever" })).toBe(2);
  });

  it("returns null when neither half resolves", () => {
    expect(resolveBookmark(blocks, { paraIndex: 9, preview: "gone" })).toBeNull();
    expect(resolveBookmark([], { paraIndex: 0, preview: "x" })).toBeNull();
  });

  it("prefers an exact preview over an earlier index guess", () => {
    // Both halves would resolve differently: preview wins.
    expect(resolveBookmark(blocks, { paraIndex: 0, preview: "Later." })).toBe(2);
  });
});

describe("bookmarkAt", () => {
  const blocks = ["One.", "Two.", "Three."];
  const bookmarks: Bookmark[] = [
    mark(1, "Two."),
    { ...mark(0, "One."), docId: "other-doc" },
  ];

  it("finds the bookmark resolving to the live block", () => {
    expect(bookmarkAt(blocks, bookmarks, "doc-1", 1)?.paraIndex).toBe(1);
  });

  it("ignores other documents and unbookmarked blocks", () => {
    expect(bookmarkAt(blocks, bookmarks, "doc-1", 0)).toBeNull();
    expect(bookmarkAt(blocks, bookmarks, "other-doc", 0)?.docId).toBe("other-doc");
    expect(bookmarkAt(blocks, bookmarks, "doc-1", 2)).toBeNull();
  });
});

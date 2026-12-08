/**
 * Paragraph bookmarks (ROADMAP §7 item 102).
 *
 * A bookmark stores the block's top-level index *and* its opening text
 * (`preview`). Indexes drift whenever text above the bookmark is edited,
 * so resolution tries the preview first and only then falls back to the
 * stored index — the same pairing the Rust side keeps in `bookmarks`.
 *
 * Pure library: no ProseMirror, no IPC — the editor passes plain
 * top-level block strings.
 */

import type { Bookmark } from "../types";

/** Collapse whitespace and trim — the stored form of a preview. */
export function normalizePreview(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The opening of a block, capped: what `toggle_bookmark` persists. */
export function blockPreview(text: string, max = 80): string {
  return normalizePreview(text).slice(0, max);
}

/**
 * Resolve a bookmark to a top-level block index inside `blocks`.
 * Preview match first (indexes shift as the manuscript is edited), then
 * the stored index when it is still in range, else null.
 */
export function resolveBookmark(
  blocks: string[],
  bookmark: { paraIndex: number; preview: string },
): number | null {
  const preview = bookmark.preview.trim();
  if (preview) {
    const hit = blocks.findIndex((block) =>
      normalizePreview(block).startsWith(preview),
    );
    if (hit >= 0) return hit;
  }
  if (
    Number.isInteger(bookmark.paraIndex) &&
    bookmark.paraIndex >= 0 &&
    bookmark.paraIndex < blocks.length
  ) {
    return bookmark.paraIndex;
  }
  return null;
}

/**
 * The bookmark (if any) that currently sits on `blockIndex` — the toggle
 * needs the *stored* key to remove, which may differ from the live index
 * after edits shifted things around.
 */
export function bookmarkAt(
  blocks: string[],
  bookmarks: Bookmark[],
  docId: string,
  blockIndex: number,
): Bookmark | null {
  for (const bookmark of bookmarks) {
    if (bookmark.docId !== docId) continue;
    if (resolveBookmark(blocks, bookmark) === blockIndex) return bookmark;
  }
  return null;
}

/**
 * Find & replace over a ProseMirror document (roadmap item 97).
 *
 * Pure scanning: every text block is walked independently, so a match
 * never spans a block boundary, while marks inside a block (bold in the
 * middle of a word) join the haystack transparently. Positions are real
 * document positions — the extension turns them into selections,
 * decorations, and transactions.
 */
import type { Node as PMNode } from "@tiptap/pm/model";

export interface DocMatch {
  from: number;
  to: number;
}

/** Character index → document position, per text chunk of one block. */
interface Chunk {
  start: number;
  pos: number;
}

function toDocPos(chunks: Chunk[], index: number): number {
  // Chunks arrive in document order; the last one starting at ≤ index
  // owns this character.
  let found = chunks[0];
  for (const chunk of chunks) {
    if (chunk.start > index) break;
    found = chunk;
  }
  return found.pos + (index - found.start);
}

/**
 * All matches of `query` in document order. Empty query → no matches;
 * matches never cross paragraphs (a multi-scene haystack would make
 * replace-all destructive in surprising ways).
 */
export function findInDoc(
  doc: PMNode,
  query: string,
  caseSensitive = false,
): DocMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: DocMatch[] = [];
  doc.forEach((block, blockPos) => {
    if (!block.isTextblock) return;
    let hay = "";
    const chunks: Chunk[] = [];
    block.forEach((child, inlinePos) => {
      if (!child.isText) return;
      const text = child.text ?? "";
      chunks.push({ start: hay.length, pos: blockPos + 1 + inlinePos });
      hay += text;
    });
    if (!hay || chunks.length === 0) return;
    const source = caseSensitive ? hay : hay.toLowerCase();
    let at = source.indexOf(needle);
    while (at !== -1) {
      matches.push({
        from: toDocPos(chunks, at),
        to: toDocPos(chunks, at + needle.length - 1) + 1,
      });
      at = source.indexOf(needle, at + needle.length);
    }
  });
  return matches;
}

export interface ReplaceEdit {
  from: number;
  to: number;
  text: string;
}

/**
 * Replace-all as DESCENDING edits: applying them in the returned order
 * keeps every not-yet-applied position valid (earlier ranges are
 * untouched by later ones).
 */
export function replaceAllEdits(
  doc: PMNode,
  query: string,
  replacement: string,
  caseSensitive = false,
): ReplaceEdit[] {
  return findInDoc(doc, query, caseSensitive)
    .map((match) => ({ from: match.from, to: match.to, text: replacement }))
    .reverse();
}

/**
 * The match the Replace button acts on: the one under the selection when
 * the selection IS a match, otherwise the next match after the caret
 * (wrapping) — so Replace works as a rhythm even before find-next.
 */
export function currentMatch(
  matches: DocMatch[],
  selectionFrom: number,
  selectionTo: number,
): DocMatch | null {
  if (matches.length === 0) return null;
  const covering = matches.find(
    (m) => m.from <= selectionFrom && selectionTo <= m.to,
  );
  if (covering) return covering;
  const next = matches.find((m) => m.from >= selectionFrom);
  return next ?? matches[0];
}

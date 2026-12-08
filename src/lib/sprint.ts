/** Word-sprint math — pure, so the status bar and tests share it. */

/**
 * Words written in the sprint so far: the banked total from documents
 * already left behind, plus the delta on the document currently open.
 * A negative baseline (-1) means the next document's count hasn't
 * arrived yet — nothing counts until it does.
 */
export function sprintWords(
  banked: number,
  docStart: number,
  liveWords: number,
): number {
  if (docStart < 0) return banked;
  return banked + Math.max(0, liveWords - docStart);
}

/** "24:59" style countdown from a millisecond remainder. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

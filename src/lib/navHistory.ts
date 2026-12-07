/**
 * Back/forward history for document navigation (roadmap item 101).
 *
 * Pure stack logic — the store delegates here so the rules (what records,
 * what clears the forward branch, the depth cap) are unit-testable
 * without touching Tauri or React.
 */

export interface NavHistory {
  /** Most recent visit last — `navBack` pops the tail. */
  past: string[];
  /** Oldest re-do first — `navForward` shifts the head. */
  future: string[];
}

export const EMPTY_NAV: NavHistory = { past: [], future: [] };

/** Deep enough for any writing session; keeps memory bounded. */
const CAP = 50;

/**
 * Record moving from `from` to `to`. Null legs and same-id hops never
 * record, and a fresh visit clears the forward branch (standard browser
 * semantics: going somewhere new kills redo).
 */
export function recordVisit(
  nav: NavHistory,
  from: string | null,
  to: string | null,
): NavHistory {
  if (!from || !to || from === to) return nav;
  const past = [...nav.past, from];
  while (past.length > CAP) past.shift();
  return { past, future: [] };
}

/** One step back: updated stacks plus the document to open (null = none). */
export function goBack(
  nav: NavHistory,
  current: string | null,
): { nav: NavHistory; target: string | null } {
  const target = nav.past[nav.past.length - 1];
  if (!target) return { nav, target: null };
  const past = nav.past.slice(0, -1);
  const future = current ? [current, ...nav.future].slice(0, CAP) : nav.future;
  return { nav: { past, future }, target };
}

/** One step forward — the mirror of {@link goBack}. */
export function goForward(
  nav: NavHistory,
  current: string | null,
): { nav: NavHistory; target: string | null } {
  const target = nav.future[0];
  if (!target) return { nav, target: null };
  const future = nav.future.slice(1);
  const past = current ? [...nav.past, current].slice(-CAP) : nav.past;
  return { nav: { past, future }, target };
}

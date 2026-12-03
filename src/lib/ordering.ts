/**
 * Fractional ordering helpers for the Binder tree.
 *
 * Siblings carry float `sortOrder`s; a move inserts at the midpoint between
 * neighbours. When two neighbours get so close that no float fits between
 * them, the folder is rebalanced to whole numbers first.
 */
export function midpoint(left: number, right: number): number {
  return (left + right) / 2;
}

/** True when no representable number fits strictly between left and right. */
export function needsRebalance(left: number, right: number): boolean {
  const mid = (left + right) / 2;
  return !Number.isFinite(mid) || mid === left || mid === right;
}

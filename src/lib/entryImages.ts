/**
 * Data-URL cache for codex entry images (portraits, maps, diagrams).
 *
 * The backend hands images over as `data:` URLs (the CSP already allows
 * them); gallery and hover-card surfaces would otherwise refetch the
 * same bytes on every mount. Cached per root+entry and invalidated the
 * moment an image is set or cleared.
 */
import { getCodexImage } from "./tauri";

const cache = new Map<string, string>();

const keyOf = (root: string, id: string) => `${root} ${id}`;

/** Fetch (or reuse) an entry's image; null when it has none. */
export async function fetchEntryImage(root: string, id: string): Promise<string | null> {
  const key = keyOf(root, id);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const url = await getCodexImage(root, id);
  if (url) cache.set(key, url);
  return url;
}

/** Cached value without fetching (render paths that should not await). */
export function peekEntryImage(root: string, id: string): string | null {
  return cache.get(keyOf(root, id)) ?? null;
}

/** Drop a cached image after set/clear so the next read is fresh. */
export function invalidateEntryImage(root: string, id: string): void {
  cache.delete(keyOf(root, id));
}

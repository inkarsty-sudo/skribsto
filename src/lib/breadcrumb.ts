/**
 * Breadcrumb trail above the editor (roadmap item 100): the ancestor
 * chain of the open document, root first, so the header can render
 * Part › Chapter › Scene with every step clickable.
 */
import type { DocumentNode } from "../types";

export interface Crumb {
  id: string;
  title: string;
}

/**
 * Ancestor chain for `node`, root first, node included last. Defensive
 * against corrupt trees: a cycle stops instead of hanging, and a dangling
 * parentId simply ends the trail.
 */
export function breadcrumbChain(
  nodes: DocumentNode[],
  node: DocumentNode,
): Crumb[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const chain: Crumb[] = [];
  const seen = new Set<string>();
  let cursor: DocumentNode | undefined = node;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.unshift({ id: cursor.id, title: cursor.title });
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return chain;
}

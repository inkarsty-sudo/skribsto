/**
 * Breadcrumb chains (roadmap item 100) — root-first trails, with the
 * defensive rules that keep a corrupt tree from hanging the header.
 */
import { describe, expect, it } from "vitest";
import { breadcrumbChain } from "./breadcrumb";
import type { DocumentNode } from "../types";

function node(
  id: string,
  title: string,
  parentId: string | null,
): DocumentNode {
  return {
    id,
    title,
    parentId,
    docType: "scene",
    sortOrder: 0,
  } as DocumentNode;
}

describe("breadcrumbChain", () => {
  const tree = [
    node("act", "Act I", null),
    node("ch", "Chapter 1", "act"),
    node("sc", "Opening", "ch"),
  ];

  it("returns root → … → node with the node last", () => {
    const chain = breadcrumbChain(tree, tree[2]);
    expect(chain.map((c) => c.title)).toEqual([
      "Act I",
      "Chapter 1",
      "Opening",
    ]);
    expect(chain[2].id).toBe("sc");
  });

  it("a root-level node is a single crumb", () => {
    expect(breadcrumbChain(tree, tree[0])).toEqual([
      { id: "act", title: "Act I" },
    ]);
  });

  it("a dangling parentId ends the trail instead of throwing", () => {
    const orphan = node("loose", "Loose", "missing");
    expect(breadcrumbChain(tree, orphan)).toEqual([
      { id: "loose", title: "Loose" },
    ]);
  });

  it("a cycle in the tree terminates", () => {
    const cyclic = [
      node("a", "A", "b"),
      node("b", "B", "a"),
    ];
    const chain = breadcrumbChain(cyclic, cyclic[0]);
    expect(chain.length).toBeGreaterThanOrEqual(1);
    expect(chain.length).toBeLessThanOrEqual(2);
  });
});

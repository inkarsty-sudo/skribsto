/**
 * Back/forward stacks (roadmap item 101): what records, what clears
 * redo, and the depth cap — pure, no store involved.
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_NAV,
  goBack,
  goForward,
  recordVisit,
} from "./navHistory";

describe("recordVisit", () => {
  it("pushes the origin onto the past and clears the future", () => {
    const nav = recordVisit({ past: ["a"], future: ["z"] }, "a", "b");
    expect(nav).toEqual({ past: ["a", "a"], future: [] });
  });

  it("ignores null legs and same-id hops", () => {
    expect(recordVisit(EMPTY_NAV, null, "b")).toBe(EMPTY_NAV);
    expect(recordVisit(EMPTY_NAV, "a", null)).toBe(EMPTY_NAV);
    expect(recordVisit(EMPTY_NAV, "a", "a")).toBe(EMPTY_NAV);
  });

  it("caps the stack at 50 entries", () => {
    let nav = EMPTY_NAV;
    for (let i = 0; i < 60; i++) {
      nav = recordVisit(nav, `d${i}`, `d${i + 1}`);
    }
    expect(nav.past.length).toBe(50);
    expect(nav.past[0]).toBe("d10"); // oldest entries fell off the front
  });
});

describe("goBack / goForward", () => {
  it("back pops the tail and parks the current doc in the future", () => {
    const nav = { past: ["a", "b"], future: [] as string[] };
    const result = goBack(nav, "c");
    expect(result.target).toBe("b");
    expect(result.nav).toEqual({ past: ["a"], future: ["c"] });
  });

  it("forward shifts the head and restores the past", () => {
    const nav = { past: ["a"], future: ["c", "d"] };
    const result = goForward(nav, "b");
    expect(result.target).toBe("c");
    expect(result.nav).toEqual({ past: ["a", "b"], future: ["d"] });
  });

  it("empty stacks are no-ops", () => {
    expect(goBack(EMPTY_NAV, "x").target).toBeNull();
    expect(goForward(EMPTY_NAV, "x").target).toBeNull();
  });

  it("round-trips: back then forward lands where you were", () => {
    let nav = recordVisit(EMPTY_NAV, "a", "b");
    nav = recordVisit(nav, "b", "c");
    const back = goBack(nav, "c");
    expect(back.target).toBe("b");
    const fwd = goForward(back.nav, "b");
    expect(fwd.target).toBe("c");
    expect(fwd.nav.past).toEqual(["a", "b"]);
  });
});

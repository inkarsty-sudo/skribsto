import { readFileSync } from "node:fs";
import { Typo } from "typo-js";
import { describe, expect, it } from "vitest";
import { suggestCorrections } from "./spellcheck";

/**
 * The bounded suggester behind the spell popover. Typo.suggest was the
 * left-click freeze: exponential in word length (measured 9 chars ≈ 0.6 s,
 * 40 chars ≈ 24 s, 80 chars ≈ OOM). These tests pin both the quality on
 * classic typos and the hard bound that keeps the UI responsive.
 */
const dictDir = "src/assets/dictionaries/en-GB";
const typo = new Typo(
  "en-GB",
  readFileSync(`${dictDir}/index.aff`, "utf8"),
  readFileSync(`${dictDir}/index.dic`, "utf8"),
);

describe("suggestCorrections", () => {
  it("is loaded", () => {
    expect(typo.loaded).toBe(true);
  });

  it("fixes classic single-edit typos", () => {
    expect(suggestCorrections(typo, "teh")).toContain("the");
    expect(suggestCorrections(typo, "speling")).toContain("spelling");
    expect(suggestCorrections(typo, "recieve")).toContain("receive");
    expect(suggestCorrections(typo, "misspelld")).toContain("misspell");
  });

  it("respects the limit and never returns the word itself", () => {
    const sugg = suggestCorrections(typo, "teh", 3);
    expect(sugg.length).toBeLessThanOrEqual(3);
    expect(sugg).not.toContain("teh");
  });

  it("caps pathological tokens instead of hanging", () => {
    const t0 = performance.now();
    expect(suggestCorrections(typo, "a".repeat(200))).toEqual([]);
    const mid = suggestCorrections(typo, "pneumono" + "x".repeat(40), 6);
    expect(Array.isArray(mid)).toBe(true);
    expect(suggestCorrections(typo, "a".repeat(30))).toEqual([]);
    // The whole batch must finish in well under a frame budget — the old
    // path took 24 seconds for 40 characters.
    expect(performance.now() - t0).toBeLessThan(250);
  });

  it("completes quickly on a realistic long word", () => {
    const t0 = performance.now();
    suggestCorrections(typo, "incompatibilities", 6);
    expect(performance.now() - t0).toBeLessThan(250);
  });
});

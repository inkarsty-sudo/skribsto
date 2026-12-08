/**
 * Spell panel helpers: grouping flagged spans into the issue list, and
 * copying a misspelling's capitalization onto its replacement.
 */
import { describe, expect, it } from "vitest";
import { groupIssues, matchCase, wordsIn } from "./spellcheck";

describe("groupIssues", () => {
  it("groups case-insensitively and counts occurrences", () => {
    const issues = groupIssues([
      { word: "Recieve" },
      { word: "RECIEVE" },
      { word: "recieve" },
      { word: "Thier" },
    ]);
    expect(issues).toEqual([
      { word: "recieve", count: 3 },
      { word: "thier", count: 1 },
    ]);
  });

  it("breaks count ties alphabetically", () => {
    const issues = groupIssues([
      { word: "zebra" },
      { word: "apple" },
      { word: "mango" },
    ]);
    expect(issues.map((i) => i.word)).toEqual(["apple", "mango", "zebra"]);
  });

  it("returns an empty list for a clean document", () => {
    expect(groupIssues([])).toEqual([]);
  });
});

describe("matchCase", () => {
  it("leaves lowercase originals alone", () => {
    expect(matchCase("thier", "their")).toBe("their");
  });

  it("capitalizes sentence-initial replacements", () => {
    expect(matchCase("Thier", "their")).toBe("Their");
  });

  it("uppercases for all-caps originals", () => {
    expect(matchCase("THIER", "their")).toBe("THEIR");
  });

  it("passes suggestions through when either side is empty", () => {
    expect(matchCase("", "their")).toBe("their");
    expect(matchCase("Thier", "")).toBe("");
  });
});

describe("wordsIn", () => {
  it("yields every token with document offsets (replace-all source)", () => {
    const spans = wordsIn("Thier book, thier rules", 100, () => false);
    expect(spans.map((s) => [s.word, s.from, s.to])).toEqual([
      ["Thier", 100, 105],
      ["book", 106, 110],
      ["thier", 112, 117],
      ["rules", 118, 123],
    ]);
  });

  it("skips digit tokens and quote-edge tokens like the decorator does", () => {
    const spans = wordsIn("'tis room2024 fine", 0, () => false);
    expect(spans.map((s) => s.word)).toEqual(["fine"]);
  });
});

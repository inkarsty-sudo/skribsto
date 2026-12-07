/**
 * The update dialog's release-notes parser: headings, bullets, and bold
 * spans from real GitHub markdown — and nothing that can throw.
 */
import { describe, expect, it } from "vitest";
import { parseReleaseNotes } from "./releaseNotes";

describe("parseReleaseNotes", () => {
  it("reads headings, bullets, and paragraphs in order", () => {
    const lines = parseReleaseNotes(
      ["## What's new", "", "- First", "- Second", "", "Closing line"].join("\n"),
    );
    expect(lines.map((l) => l.kind)).toEqual([
      "heading",
      "bullet",
      "bullet",
      "text",
    ]);
    expect(lines[0].spans[0].text).toBe("What's new");
    expect(lines[1].spans[0].text).toBe("First");
    expect(lines[3].spans[0].text).toBe("Closing line");
  });

  it("splits bold runs into spans and keeps the rest plain", () => {
    const [line] = parseReleaseNotes("- **Mobile picker** now ships");
    expect(line.spans).toEqual([
      { text: "Mobile picker", bold: true },
      { text: " now ships", bold: false },
    ]);
  });

  it("accepts both dash and star bullets and deep headings", () => {
    const lines = parseReleaseNotes("* star bullet\n###### deep heading");
    expect(lines[0]).toMatchObject({ kind: "bullet" });
    expect(lines[1]).toMatchObject({ kind: "heading" });
    expect(lines[1].spans[0].text).toBe("deep heading");
  });

  it("collapses blank lines and returns [] for empty input", () => {
    expect(parseReleaseNotes("")).toEqual([]);
    expect(parseReleaseNotes("  \n\n \n")).toEqual([]);
    expect(parseReleaseNotes("a\n\n\n\nb")).toHaveLength(2);
  });

  it("never throws on hostile input", () => {
    expect(() => parseReleaseNotes("****\n# \n- \n[broken](\u0000")).not.toThrow();
    // A lone bold opener stays literal text rather than crashing.
    const [line] = parseReleaseNotes("**unterminated");
    expect(line.spans[0].text).toBe("**unterminated");
  });
});

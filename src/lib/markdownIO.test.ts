/**
 * The two "empty block" spellings htmlToMd emits must survive the reload:
 * a genuinely empty paragraph (`<p></p>`) and a bare heading (`#`). Before
 * the tracked-changes round-trip work, both reloaded as literal text.
 */
import { describe, expect, it } from "vitest";
import { mdToHtml } from "./markdownIO";

describe("mdToHtml empty blocks", () => {
  it("keeps a genuinely empty paragraph as a paragraph", () => {
    const html = mdToHtml("<p></p>");
    expect(html).toContain("<p></p>");
    expect(html).not.toContain("&lt;p&gt;");
  });

  it("keeps a bare heading as an empty heading", () => {
    expect(mdToHtml("#")).toContain("<h1></h1>");
    expect(mdToHtml("###")).toContain("<h3></h3>");
    expect(mdToHtml("#")).not.toContain("&lt;");
  });

  it("still parses normal prose and headings", () => {
    expect(mdToHtml("hello")).toContain("<p>hello</p>");
    expect(mdToHtml("# Title")).toContain("<h1>Title</h1>");
    expect(mdToHtml("- one\n- two")).toContain("<li>one</li>");
  });
});

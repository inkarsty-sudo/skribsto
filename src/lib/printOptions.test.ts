/**
 * Print-to-PDF options (item 15): trim sizes and running heads.
 * Pure functions — no network, no book files.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRINT,
  PRINT_HEAD_ID,
  TRIM_SIZES,
  buildPageCss,
  buildPrintExtras,
  loadPrintOptions,
} from "./printOptions";

describe("trim sizes", () => {
  it("maps each trim to a CSS size (or null for the browser default)", () => {
    expect(TRIM_SIZES.trade).toBe("5.5in 8.5in");
    expect(TRIM_SIZES.digest).toBe("6in 9in");
    expect(TRIM_SIZES.a5).toBe("148mm 210mm");
    expect(TRIM_SIZES.letter).toBe("8.5in 11in");
    expect(TRIM_SIZES.none).toBeNull();
  });

  it("builds an @page rule for a trim", () => {
    const css = buildPageCss({ trim: "a5", runningHeads: false });
    expect(css).toContain("@page");
    expect(css).toContain("148mm 210mm");
  });

  it("emits no @page rule when the trim is the browser default", () => {
    expect(buildPageCss({ trim: "none", runningHeads: true })).toBe("");
  });
});

describe("running heads", () => {
  it("injects a hidden head carrying the book title", () => {
    const extras = buildPrintExtras(
      { trim: "trade", runningHeads: true },
      "The Great Novel",
    );
    expect(extras.body).toContain(PRINT_HEAD_ID);
    expect(extras.body).toContain("The Great Novel");
    expect(extras.css).toContain("@media print");
    expect(extras.css).toContain("5.5in 8.5in");
    // Hidden until printing.
    expect(extras.css).toContain(`#${PRINT_HEAD_ID} { display: none; }`);
  });

  it("omits the head when disabled (page size still applies)", () => {
    const extras = buildPrintExtras(
      { trim: "letter", runningHeads: false },
      "The Great Novel",
    );
    expect(extras.body).toBe("");
    expect(extras.css).toContain("8.5in 11in");
  });

  it("escapes markup in the title", () => {
    const extras = buildPrintExtras(
      { trim: "none", runningHeads: true },
      "<script>alert(1)</script>",
    );
    expect(extras.body).not.toContain("<script>");
    expect(extras.body).toContain("&lt;script&gt;");
  });
});

describe("loadPrintOptions", () => {
  it("falls back to defaults when storage is unavailable or garbage", () => {
    expect(loadPrintOptions()).toEqual(DEFAULT_PRINT);
  });
});

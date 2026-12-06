/** Sprint countdown and word banking. */
import { describe, expect, it } from "vitest";
import { formatRemaining, sprintWords } from "./sprint";

describe("sprintWords", () => {
  it("counts the delta on the open document", () => {
    expect(sprintWords(0, 1000, 1125)).toBe(125);
  });

  it("banks across document switches", () => {
    expect(sprintWords(400, 500, 620)).toBe(520);
  });

  it("never counts a drop (undo/deletion) as negative", () => {
    expect(sprintWords(0, 1000, 900)).toBe(0);
  });

  it("waits while the next document's baseline is unknown (-1)", () => {
    expect(sprintWords(400, -1, 5000)).toBe(400);
  });
});

describe("formatRemaining", () => {
  it("formats as m:ss", () => {
    expect(formatRemaining(25 * 60_000)).toBe("25:00");
    expect(formatRemaining(61_000)).toBe("1:01");
    expect(formatRemaining(999)).toBe("0:01");
    expect(formatRemaining(-5)).toBe("0:00");
  });
});

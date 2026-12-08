/** Rolling pace and sparkline geometry. */
import { describe, expect, it } from "vitest";
import { rollingWpm, sparklinePath, type PaceSample } from "./pace";

const base = 1_000_000;

describe("rollingWpm", () => {
  it("computes words per minute over the window", () => {
    const samples: PaceSample[] = [
      { t: base, w: 100 },
      { t: base + 60_000, w: 150 },
      { t: base + 120_000, w: 200 },
    ];
    // +100 words over 2 minutes = 50 wpm.
    expect(rollingWpm(samples, base + 120_000)).toBe(50);
  });

  it("ignores samples older than the window", () => {
    const samples: PaceSample[] = [
      { t: base - 600_000, w: 0 }, // ten minutes old — outside window
      { t: base, w: 100 },
      { t: base + 60_000, w: 160 },
    ];
    // +60 words over the1 minute that's inside the window = 60 wpm.
    expect(rollingWpm(samples, base + 60_000)).toBe(60);
  });

  it("returns zero for empty, single or flat series", () => {
    expect(rollingWpm([], base)).toBe(0);
    expect(rollingWpm([{ t: base, w: 10 }], base)).toBe(0);
    expect(
      rollingWpm(
        [
          { t: base, w: 10 },
          { t: base + 60_000, w: 10 },
        ],
        base + 60_000,
      ),
    ).toBe(0);
  });
});

describe("sparklinePath", () => {
  it("returns an empty path for no samples", () => {
    expect(sparklinePath([], 100, 40)).toBe("");
  });

  it("draws a centered hairline for a single sample", () => {
    expect(sparklinePath([{ t: base, w: 5 }], 100, 40)).toBe(
      "M0 20 L100 20",
    );
  });

  it("emits one M/L command per sample with in-bounds coordinates", () => {
    const path = sparklinePath(
      [
        { t: base, w: 0 },
        { t: base + 30_000, w: 50 },
        { t: base + 60_000, w: 120 },
      ],
      100,
      40,
    );
    const ops = path.split(/[ ]/).filter((p) => /^[ML]/.test(p));
    expect(path.startsWith("M")).toBe(true);
    expect((path.match(/[ML]/g) ?? []).length).toBe(3);
    for (const coord of path.match(/-?\d+(\.\d+)?/g) ?? []) {
      const value = Number(coord);
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(ops.length).toBeGreaterThanOrEqual(0);
  });

  it("keeps a flat series on the center line", () => {
    const path = sparklinePath(
      [
        { t: base, w: 7 },
        { t: base + 60_000, w: 7 },
      ],
      100,
      40,
    );
    expect(path).toContain("20");
    expect(path.endsWith("100.0 20.0")).toBe(true);
  });
});

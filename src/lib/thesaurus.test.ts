/** Offline synonym lookup — forgiving keys, sensible caps. */
import { describe, expect, it } from "vitest";
import { synonymsFor, type Thesaurus } from "./thesaurus";

const dict: Thesaurus = {
  run: ["sprint", "dash", "jog"],
  happy: ["glad", "cheerful", "joyful"],
  book: ["volume", "tome"],
};

describe("synonymsFor", () => {
  it("finds an exact entry, case-insensitively", () => {
    expect(synonymsFor(dict, "Happy")).toEqual(["glad", "cheerful", "joyful"]);
  });

  it("trims surrounding whitespace", () => {
    expect(synonymsFor(dict, "  run  ")[0]).toBe("sprint");
  });

  it("strips a plural to reach the headword", () => {
    expect(synonymsFor(dict, "books")).toEqual(["volume", "tome"]);
  });

  it("respects the limit", () => {
    expect(synonymsFor(dict, "run", 2)).toEqual(["sprint", "dash"]);
  });

  it("returns nothing for unknown words and empty input", () => {
    expect(synonymsFor(dict, "zzqxj")).toEqual([]);
    expect(synonymsFor(dict, "   ")).toEqual([]);
  });

  it("does not strip short words into nonsense keys", () => {
    // "as" must not become "a" (and miss because of it).
    expect(synonymsFor({ a: ["first"] }, "as")).toEqual([]);
  });
});

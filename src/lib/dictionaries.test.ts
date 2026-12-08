/**
 * Bundled-dictionary contract: every language the spellcheck picker
 * offers must ship its hunspell pair inside the app, the pair must parse
 * under typo-js, a real word must pass and nonsense must fail — all
 * without touching the network (files are read straight from disk, which
 * is exactly how offline loading behaves).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Typo } from "typo-js";
import { DEFAULT_SPELL_LANG, SPELL_LANGS } from "./spellcheck";

/** One word that must be in each dictionary. */
const SAMPLE: Record<string, string> = {
  "en-US": "the",
  "en-GB": "the",
  "fr": "bonjour",
  "de": "und",
  "es-MX": "el",
  "es": "el",
  "it": "di",
  "pt": "de",
  "nl": "het",
  "ru": "и",
  "cs": "a",
  "pl": "i",
  "sk": "a",
  "sl": "in",
  "sr": "и",
  "hr": "i",
  "mk": "и",
  "bg": "на",
  "uk": "і",
  "ro": "și",
  "hu": "és",
  "el": "και",
  "tr": "ve",
  "da": "og",
  "nb": "og",
  "sv": "och",
  "is": "og",
  "et": "ja",
  "lv": "un",
  "lt": "ir",
  "ca": "i",
  "vi": "và",
  "ko": "그리고",
};

/**
 * Nonsense that must be rejected. Korean is the exception in Latin: the
 * dictionary lists a–z as acronym stems and accepts letter chains as
 * compounds, so its nonsense has to be Hangul.
 */
const NONSENSE: Record<string, string> = { ko: "ㅄㅄㅄ" };

function pairFor(id: string): [string, string] {
  if (id === "en-US") {
    return [
      readFileSync("node_modules/typo-js/dictionaries/en_US/en_US.aff", "utf8"),
      readFileSync("node_modules/typo-js/dictionaries/en_US/en_US.dic", "utf8"),
    ];
  }
  const dir = path.join("src/assets/dictionaries", id);
  return [
    readFileSync(path.join(dir, "index.aff"), "utf8"),
    readFileSync(path.join(dir, "index.dic"), "utf8"),
  ];
}

describe("bundled dictionaries", () => {
  it("covers every language the picker offers", () => {
    expect(SPELL_LANGS.map((l) => l.id).sort()).toEqual(
      Object.keys(SAMPLE).sort(),
    );
    expect(SPELL_LANGS.some((l) => l.id === DEFAULT_SPELL_LANG)).toBe(true);
  });

  for (const lang of SPELL_LANGS) {
    it(`${lang.id} parses and checks words offline`, () => {
      const [aff, dic] = pairFor(lang.id);
      expect(aff.length).toBeGreaterThan(0);
      expect(dic.length).toBeGreaterThan(0);
      const typo = new Typo(lang.id, aff, dic);
      expect(typo.loaded, `${lang.id} failed to parse`).toBe(true);
      expect(typo.check(SAMPLE[lang.id]), `${lang.id} sample word`).toBe(true);
      expect(typo.check(NONSENSE[lang.id] ?? "qxzjvbnmw")).toBe(false);
    });
  }
});

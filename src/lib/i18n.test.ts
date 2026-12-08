/**
 * i18n contract: English and French stay in lockstep — same keys, no
 * empty strings, same {placeholder} tokens so .replace() never silently
 * no-ops in one language.
 */
import { describe, expect, it } from "vitest";
import { en } from "./i18n/en";
import { fr } from "./i18n/fr";

const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

describe("i18n", () => {
  it("has identical key sets in both languages", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
  });

  it("has no empty values", () => {
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), `en.${key}`).not.toBe("");
    }
    for (const [key, value] of Object.entries(fr)) {
      expect(value.trim(), `fr.${key}`).not.toBe("");
    }
  });

  it("keeps the same placeholders in both languages", () => {
    for (const key of Object.keys(en)) {
      expect(placeholders(fr[key]), `placeholders for ${key}`).toEqual(
        placeholders(en[key]),
      );
    }
  });
});

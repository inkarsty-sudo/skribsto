/**
 * Regression: the suggestions popover opens only when the plugin can
 * RECOGNIZE its own decorations. ProseMirror stores inline attributes on
 * `deco.type.attrs` — `deco.spec` is `{}` unless the 4th constructor
 * argument is passed, which `decorate()` does not pass — so the original
 * `deco.spec.class === "pm-spell-bad"` filter matched nothing: wavy lines
 * rendered, but left-click, right-click, and the Spelling tab all failed
 * to open the popover.
 */
import { describe, expect, it } from "vitest";
import { Decoration } from "@tiptap/pm/view";
import { isSpellDecoration } from "./spellMarks";

describe("isSpellDecoration", () => {
  it("recognizes an attrs-only inline decoration (how decorate() builds them)", () => {
    const deco = Decoration.inline(4, 8, {
      class: "pm-spell-bad",
      "data-word": "teh",
    });
    expect(isSpellDecoration(deco)).toBe(true);
  });

  it("recognizes a decoration that also carries an explicit spec", () => {
    const deco = Decoration.inline(
      4,
      8,
      { class: "pm-spell-bad" },
      { class: "pm-spell-bad" },
    );
    expect(isSpellDecoration(deco)).toBe(true);
  });

  it("rejects decorations that are not ours", () => {
    expect(
      isSpellDecoration(Decoration.inline(0, 3, { class: "footnote" })),
    ).toBe(false);
    expect(isSpellDecoration(Decoration.inline(0, 3, {}))).toBe(false);
  });
});

/**
 * Recognition of the spellcheck's own ProseMirror decorations, kept in a
 * store-free module so the regression test can import it without pulling
 * in uiStore (which reads `document` at module init).
 *
 * ProseMirror stores an inline decoration's attributes on `deco.type.attrs`
 * — the public `spec` getter only reflects the optional 4th constructor
 * argument, which `decorate()` does not pass. A filter on
 * `deco.spec.class` therefore matches nothing: the wavy lines still render
 * (the renderer reads attrs directly), but every click, right-click, and
 * Spelling-tab jump silently fails to open the suggestions popover.
 */
import type { Decoration } from "@tiptap/pm/view";

export function isSpellDecoration(deco: Decoration): boolean {
  const spec = deco.spec as { class?: string } | null | undefined;
  if (spec?.class === "pm-spell-bad") return true;
  const type = (deco as unknown as { type?: { attrs?: { class?: string } } })
    .type;
  return type?.attrs?.class === "pm-spell-bad";
}

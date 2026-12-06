/**
 * Global keystroke dispatcher for rebindable shortcuts. Mounted once by
 * the Workspace; stands down entirely while the shortcuts dialog is
 * capturing a keystroke.
 */
import { useEffect } from "react";
import { flushEditor } from "../../lib/editorFlush";
import {
  comboFor,
  isCaptureActive,
  matchesCombo,
  SHORTCUT_ACTIONS,
} from "../../lib/shortcuts";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";

function runAction(id: string): void {
  const ui = useUI.getState();
  switch (id) {
    case "save": {
      const docId = useProject.getState().selectedId;
      if (docId) void flushEditor(docId);
      break;
    }
    case "export":
      ui.setExportOpen(true);
      break;
    case "sync":
      ui.setSyncOpen(true);
      break;
    case "palette":
      ui.setPaletteOpen(!ui.paletteOpen);
      break;
    case "zen":
      ui.setZen(!ui.zen);
      break;
    case "typewriter":
      ui.setTypewriter(!ui.typewriter);
      break;
    case "focus":
      ui.setFocus(!ui.focus);
      break;
    case "inbox":
      useUI.getState().setInboxOpen(true);
      return;
    case "theme":
      ui.cycleTheme();
      break;
    default:
      break;
  }
}

function isField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable === true
  );
}

export function ShortcutListener() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isCaptureActive() || event.defaultPrevented) return;
      const inField = isField(event.target);
      for (const action of SHORTCUT_ACTIONS) {
        const combo = comboFor(action.id);
        if (!matchesCombo(event, combo)) continue;
        // Plain (modifier-less) bindings never fire while typing.
        if (inField && !combo.includes("mod")) continue;
        event.preventDefault();
        runAction(action.id);
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return null;
}

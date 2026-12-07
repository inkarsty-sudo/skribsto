/**
 * Rebindable global shortcuts (ameliorations item 10).
 *
 * Pure library: combo parsing, matching, and localStorage persistence
 * (`skribsto.shortcuts`). Dispatch lives in `ShortcutListener`; the
 * capture UI in `ShortcutDialog`. Combos are normalized as
 * `mod+alt+shift+<key>` — `mod` matches Ctrl on Linux/Windows and ⌘ on
 * macOS. The key part comes from `event.code` where possible so
 * Shift-combos ("mod+shift+1") survive the shifted character.
 */

export interface ShortcutAction {
  id: string;
  labelKey: string;
  defaultCombo: string;
}

/** Global, always-available actions. Editor-local keys (Tab/Escape on a
 * ghost suggestion, Ctrl+K continue) are not rebindable in v1. */
export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  { id: "save", labelKey: "shortcuts.save", defaultCombo: "mod+s" },
  { id: "export", labelKey: "shortcuts.export", defaultCombo: "mod+e" },
  { id: "sync", labelKey: "shortcuts.sync", defaultCombo: "mod+shift+s" },
  { id: "palette", labelKey: "shortcuts.palette", defaultCombo: "mod+p" },
  // Item 97 — find & replace in the open scene.
  { id: "find", labelKey: "shortcuts.find", defaultCombo: "mod+f" },
  // Item 99 — go to document (titles only, Enter opens).
  { id: "goto", labelKey: "shortcuts.goto", defaultCombo: "mod+g" },
  // Item 102 — paragraph bookmark jump list.
  { id: "bookmarks", labelKey: "shortcuts.bookmarks", defaultCombo: "mod+shift+b" },
  { id: "zen", labelKey: "shortcuts.zen", defaultCombo: "mod+shift+z" },
  {
    id: "typewriter",
    labelKey: "shortcuts.typewriter",
    defaultCombo: "mod+shift+t",
  },
  { id: "focus", labelKey: "shortcuts.focus", defaultCombo: "mod+shift+f" },
  { id: "theme", labelKey: "shortcuts.theme", defaultCombo: "mod+shift+l" },
  // Item 8 — idea capture; the OS-global twin is Ctrl/Cmd+Alt+I.
  { id: "inbox", labelKey: "shortcuts.inbox", defaultCombo: "mod+shift+i" },
];

const STORAGE_KEY = "skribsto.shortcuts";

/** True while the shortcuts dialog is capturing a keystroke — the global
 * listener stands down so the captured combo never fires its action. */
let captureActive = false;

export function setCaptureActive(active: boolean): void {
  captureActive = active;
}

export function isCaptureActive(): boolean {
  return captureActive;
}

function loadCustom(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [id, combo] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof combo === "string" && combo) out[id] = combo;
    }
    return out;
  } catch {
    return {}; // corrupted storage falls back to defaults
  }
}

/** The combo bound to an action: custom override or the default. */
export function comboFor(id: string): string {
  const custom = loadCustom()[id];
  if (custom) return custom;
  return SHORTCUT_ACTIONS.find((action) => action.id === id)?.defaultCombo ?? "";
}

function persist(custom: Record<string, string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(custom));
  } catch {
    /* quota/privacy mode — bindings just won't survive the session */
  }
}

export function saveCombo(id: string, combo: string): void {
  const custom = loadCustom();
  custom[id] = combo;
  persist(custom);
}

export function resetCombo(id: string): void {
  const custom = loadCustom();
  if (id in custom) {
    delete custom[id];
    persist(custom);
  }
}

export function resetAllShortcuts(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function isCustomized(id: string): boolean {
  return id in loadCustom();
}

const MODIFIER_KEYS = new Set(["control", "meta", "alt", "shift"]);

/** Stable key base: code beats key (shift doesn't rename it). */
function codeBase(event: KeyboardEvent): string | null {
  const { code } = event;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  const key = event.key.toLowerCase();
  if (!key || key === "unidentified" || MODIFIER_KEYS.has(key)) return null;
  return key;
}

/** From a real keystroke: "mod+shift+s"; null while only modifiers hold. */
export function eventToCombo(event: KeyboardEvent): string | null {
  const base = codeBase(event);
  if (!base) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("mod");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  parts.push(base);
  return parts.join("+");
}

/** Does this keystroke fire the given combo? */
export function matchesCombo(event: KeyboardEvent, combo: string): boolean {
  if (!combo) return false;
  const parts = combo.split("+");
  const base = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));
  const wantsMod = mods.has("mod");
  if ((event.ctrlKey || event.metaKey) !== wantsMod) return false;
  if ((mods.has("alt") ? true : false) !== event.altKey) return false;
  if ((mods.has("shift") ? true : false) !== event.shiftKey) return false;
  return codeBase(event) === base;
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** Human label for a combo chip: "Ctrl+Shift+S" or "⇧⌘S". */
export function displayCombo(combo: string): string {
  if (!combo) return "";
  const rendered = combo.split("+").map((part) => {
    if (part === "mod") return IS_MAC ? "⌘" : "Ctrl";
    if (part === "shift") return IS_MAC ? "⇧" : "Shift";
    if (part === "alt") return IS_MAC ? "⌥" : "Alt";
    return part.length === 1 ? part.toUpperCase() : part;
  });
  return rendered.join(IS_MAC ? "" : "+");
}

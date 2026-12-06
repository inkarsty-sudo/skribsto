import type { EditorView } from "@tiptap/pm/view";

/**
 * Which ProseMirror views are mounted for which documents. The detector
 * panel uses this to jump from a finding to the text that produced it,
 * even when several editors share the screen (scrivenings, split).
 */
const views = new Map<string, EditorView>();

export function registerView(docId: string, view: EditorView): void {
  views.set(docId, view);
}

export function unregisterView(docId: string, view: EditorView): void {
  if (views.get(docId) === view) views.delete(docId);
}

export function getView(docId: string): EditorView | undefined {
  return views.get(docId);
}

/** The document the writer last focused — insert-at-cursor target. */
let activeDocId: string | null = null;

export function setActiveDoc(docId: string): void {
  activeDocId = docId;
}

/** The view to insert into: the active document, else any mounted one. */
export function getActiveView(): EditorView | undefined {
  if (activeDocId) {
    const active = views.get(activeDocId);
    if (active) return active;
  }
  const first = views.values().next();
  return first.done ? undefined : first.value;
}
/**
 * A way for stores to land the editor's debounced autosave *before* they
 * overwrite the file from outside (branch switches, snapshot restores).
 *
 * ManuscriptEditor owns the autosave timer; without this, a switch right
 * after typing would race the pending flush — the unmount cleanup would
 * write the pre-switch text over the file the backend just rewrote.
 */

type FlushFn = () => Promise<void>;

const flushers = new Map<string, FlushFn>();

export function setEditorFlusher(documentId: string, fn: FlushFn): void {
  flushers.set(documentId, fn);
}

export function clearEditorFlusher(documentId: string): void {
  flushers.delete(documentId);
}

/** Await any pending autosave for the page; resolves immediately if idle. */
export async function flushEditor(documentId: string): Promise<void> {
  await flushers.get(documentId)?.();
}

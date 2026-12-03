/**
 * Export: the binder tree out of the studio as Markdown, plain text, or a
 * styled HTML page. The backend renders; the author picks the destination
 * with the native save dialog; nothing is written until then.
 */
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { X } from "lucide-react";
import {
  exportManuscript,
  formatTauriError,
  saveExport,
} from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { ExportFormat, ExportScope } from "../../types";

const FORMATS: { value: ExportFormat; label: string; hint: string }[] = [
  { value: "md", label: "Markdown", hint: "the manuscript's native tongue" },
  { value: "txt", label: "Plain text", hint: "no markup, for anywhere" },
  { value: "html", label: "Styled HTML", hint: "one page, set in serif" },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ExportDialog({ open, onOpenChange }: Props) {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const nodes = useProject((s) => s.current?.nodes ?? []);
  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;

  const [format, setFormat] = useState<ExportFormat>("md");
  const [scope, setScope] = useState<ExportScope>("book");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const bundle = await exportManuscript({
        root: current.root,
        scope,
        docId: selectedId,
        format,
      });
      const path = await saveDialog({
        defaultPath: bundle.fileName,
        title: "Export the manuscript",
      });
      if (typeof path !== "string" || path === "") {
        setBusy(false);
        return; // The author closed the save dialog: nothing was written.
      }
      await saveExport(path, bundle.content);
      useUI.getState().toast("success", `Saved ${path}`);
      onOpenChange(false);
    } catch (err) {
      setError(formatTauriError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-serif text-lg">
              Export the manuscript
            </Dialog.Title>
            <Dialog.Close
              className="text-faint transition-colors hover:text-ink"
              aria-label="Close"
            >
              <X size={16} strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-1 text-xs leading-5 text-muted">
            Research notes stay behind — only the book leaves the room. You
            choose where it lands.
          </Dialog.Description>

          <div className="mt-4 space-y-4">
            <div>
              <p className="label-caps">Format</p>
              <div className="mt-1.5 space-y-1">
                {FORMATS.map((option) => (
                  <label
                    key={option.value}
                    className={
                      "flex cursor-pointer items-baseline gap-2 rounded border px-2.5 py-1.5 transition-colors " +
                      (format === option.value
                        ? "border-accent bg-layer-2"
                        : "border-edge hover:border-muted")
                    }
                  >
                    <input
                      type="radio"
                      name="export-format"
                      className="accent-[var(--accent)]"
                      checked={format === option.value}
                      onChange={() => setFormat(option.value)}
                    />
                    <span className="text-sm text-ink">{option.label}</span>
                    <span className="ml-auto text-[10px] text-faint">
                      {option.hint}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <p className="label-caps">Scope</p>
              <div className="mt-1.5 flex gap-1">
                {(
                  [
                    { value: "book", label: "Whole book" },
                    { value: "scene", label: "This scene" },
                  ] as { value: ExportScope; label: string }[]
                ).map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    disabled={option.value === "scene" && !selectedNode}
                    className={
                      "flex-1 rounded border px-2 py-1.5 text-xs transition-colors disabled:opacity-40 " +
                      (scope === option.value
                        ? "border-accent bg-layer-2 text-ink"
                        : "border-edge text-muted hover:border-muted")
                    }
                    onClick={() => setScope(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {scope === "scene" && selectedNode ? (
                <p className="mt-1 truncate text-[10px] text-faint">
                  {selectedNode.title}
                </p>
              ) : null}
            </div>

            {error ? <p className="text-xs text-danger">{error}</p> : null}

            <div className="flex justify-end gap-2 pt-1">
              <Dialog.Close className="btn-text !py-1 text-xs">
                Cancel
              </Dialog.Close>
              <button
                type="button"
                className="btn-primary !px-3 !py-1 text-xs"
                disabled={busy}
                onClick={() => void run()}
              >
                {busy ? "Rendering…" : "Export…"}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
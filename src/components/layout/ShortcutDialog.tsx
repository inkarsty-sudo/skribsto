/**
 * Keyboard shortcuts dialog (ameliorations item 10): every global
 * action, its combo as a chip, click-to-rebind capture, per-row and
 * global reset. Combos persist in localStorage (see lib/shortcuts).
 */
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { RotateCcw, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  comboFor,
  displayCombo,
  eventToCombo,
  isCustomized,
  resetAllShortcuts,
  resetCombo,
  saveCombo,
  setCaptureActive,
  SHORTCUT_ACTIONS,
} from "../../lib/shortcuts";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShortcutDialog({ open, onOpenChange }: Props) {
  const { t } = useI18n();
  const [capturing, setCapturing] = useState<string | null>(null);
  // Bump to re-read combos after a save/reset.
  const [version, setVersion] = useState(0);

  // Capture keystrokes for the row that asked for them.
  useEffect(() => {
    if (!capturing) return;
    setCaptureActive(true);
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturing(null);
        setCaptureActive(false);
        return;
      }
      const combo = eventToCombo(event);
      if (!combo) return; // still holding modifiers
      saveCombo(capturing, combo);
      setCapturing(null);
      setCaptureActive(false);
      setVersion((v) => v + 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      setCaptureActive(false);
    };
  }, [capturing]);

  useEffect(() => {
    if (!open) {
      setCapturing(null);
      setCaptureActive(false);
    }
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-serif text-lg">
              {t("shortcuts.title")}
            </Dialog.Title>
            <Dialog.Close
              className="btn-icon !h-7 !w-7 text-faint hover:text-ink"
              aria-label={t("common.close")}
              title={t("common.close")}
            >
              <X size={16} strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-1 text-xs leading-5 text-muted">
            {t("shortcuts.hint")}
          </Dialog.Description>

          <ul className="mt-4 space-y-1.5" data-version={version}>
            {SHORTCUT_ACTIONS.map((action) => {
              const isCapturing = capturing === action.id;
              const combo = comboFor(action.id);
              return (
                <li
                  key={action.id}
                  className="flex items-center justify-between gap-2 rounded border border-edge px-2.5 py-1.5"
                >
                  <span className="min-w-0 truncate text-sm text-ink">
                    {t(action.labelKey)}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      className={
                        "rounded border px-2 py-0.5 font-mono text-[11px] transition-colors " +
                        (isCapturing
                          ? "border-accent bg-accent-soft text-accent animate-pulse"
                          : "border-edge text-muted hover:border-muted")
                      }
                      onClick={() => setCapturing(isCapturing ? null : action.id)}
                    >
                      {isCapturing
                        ? t("shortcuts.press")
                        : displayCombo(combo)}
                    </button>
                    {isCustomized(action.id) ? (
                      <button
                        type="button"
                        className="btn-icon !h-6 !w-6 text-faint hover:text-ink"
                        title={t("shortcuts.reset")}
                        aria-label={t("shortcuts.reset")}
                        onClick={() => {
                          resetCombo(action.id);
                          setVersion((v) => v + 1);
                        }}
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="mt-4 flex items-center justify-between gap-2">
            <p className="min-w-0 flex-1 text-[10px] leading-4 text-faint">
              {t("shortcuts.fixed")}
            </p>
            <button
              type="button"
              className="btn-ghost shrink-0 !px-2.5 !py-1 text-xs"
              onClick={() => {
                resetAllShortcuts();
                setCapturing(null);
                setVersion((v) => v + 1);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              <span className="ml-1">{t("shortcuts.resetAll")}</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

import { useEffect, useRef, useState } from "react";
import { Check, Globe } from "lucide-react";
import { LANGS, useI18n } from "../../lib/i18n";

/**
 * Globe button that opens a two-item menu (English / Français).
 * Placed in the launcher header and the workspace top bar.
 */
export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className={`btn-icon ${compact ? "!h-6 !w-6" : ""}`}
        title={`${t("lang.label")}: ${LANGS.find((l) => l.id === lang)?.label ?? lang}`}
        aria-label={t("lang.label")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Globe className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t("lang.label")}
          className="absolute right-0 z-50 mt-1 w-36 rounded-lg border border-edge bg-layer-1 p-1 shadow-lg"
        >
          {LANGS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={lang === option.id}
              className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs text-ink transition-colors hover:bg-layer-2"
              onClick={() => {
                setLang(option.id);
                setOpen(false);
              }}
            >
              {option.label}
              {lang === option.id && (
                <Check className="h-3 w-3 text-accent" aria-hidden />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

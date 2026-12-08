import { X } from "lucide-react";
import { useUI } from "../../stores/uiStore";

const BORDER: Record<string, string> = {
  error: "border-danger/50",
  info: "border-edge",
  success: "border-success/50",
};

export function Toasts() {
  const toasts = useUI((s) => s.toasts);
  const dismiss = useUI((s) => s.dismiss);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-80 flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`panel pointer-events-auto flex items-start gap-2 p-3 text-sm ${BORDER[toast.kind]}`}
          // The whole toast is the dismiss target — a 14px × is a
          // hostile touch goal on a phone.
          onClick={() => dismiss(toast.id)}
        >
          <span className="flex-1 text-muted">{toast.text}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismiss(toast.id)}
            className="text-faint transition-colors hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

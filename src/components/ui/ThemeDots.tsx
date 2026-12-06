import { useUI } from "../../stores/uiStore";
import { useI18n } from "../../lib/i18n";
import type { ThemeName } from "../../types";

const SWATCH: Record<ThemeName, string> = {
  dark: "#171b22",
  light: "#f4efe5",
  sepia: "#eadcbc",
  nord: "#3b4252",
  eink: "#ffffff",
};

const ORDER: ThemeName[] = ["dark", "light", "sepia", "nord", "eink"];

/** Five ink dots — the theme picker, as quiet as it should be. */
export function ThemeDots() {
  const { t } = useI18n();
  const theme = useUI((s) => s.theme);
  const setTheme = useUI((s) => s.setTheme);
  const themeAuto = useUI((s) => s.themeAuto);
  const setThemeAuto = useUI((s) => s.setThemeAuto);

  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-2" role="radiogroup" aria-label={t("theme.aria")}>
      {ORDER.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={theme === id}
          aria-label={id}
          title={id}
          onClick={() => setTheme(id)}
          className={
            "h-3.5 w-3.5 rounded-full border border-edge transition-transform hover:scale-110 " +
            (theme === id ? "ring-1 ring-accent ring-offset-2 ring-offset-surface" : "")
          }
          style={{ backgroundColor: SWATCH[id] }}
        />
        ))}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={themeAuto}
        title={t("theme.autoHint")}
        onClick={() => setThemeAuto(!themeAuto)}
        className={
          "rounded border px-1.5 py-0.5 text-[10px] leading-none transition-colors " +
          (themeAuto
            ? "border-accent bg-accent-soft text-accent"
            : "border-edge text-faint hover:text-muted")
        }
      >
        {t("theme.auto")}
      </button>
    </div>
  );
}

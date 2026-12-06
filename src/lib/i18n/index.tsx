import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { en } from "./en";
import { fr } from "./fr";

/**
 * Tiny i18n: a context with `t(key)`, a persisted language choice, and
 * English fallback for any key a language has not translated yet.
 * Dictionaries live in ./en.ts (source of truth) and ./fr.ts.
 */

export type Lang = "en" | "fr";

export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "fr", label: "Français" },
];

const DICTS: Record<Lang, Record<string, string>> = { en, fr };
const STORAGE_KEY = "skribsto.lang";

function isLang(value: unknown): value is Lang {
  return value === "en" || value === "fr";
}

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    /* storage can be unavailable (private mode) */
  }
  const nav = typeof navigator !== "undefined" ? navigator.language : "";
  return nav.toLowerCase().startsWith("fr") ? "fr" : "en";
}

interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Translate a key; falls back to English, then to the key itself. */
  t: (key: string) => string;
}

const I18nContext = createContext<I18nValue>({
  lang: "en",
  setLang: () => {},
  t: (key) => key,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detect);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* non-fatal */
    }
  }, []);

  // Keep <html lang> honest for screen readers and hyphenation.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback(
    (key: string) => DICTS[lang][key] ?? en[key] ?? key,
    [lang],
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

/**
 * Translate outside React (store toasts, error paths). Reads the persisted
 * language fresh each call — cheap, and always current after a switch.
 */
export function translate(key: string): string {
  return DICTS[detect()][key] ?? en[key] ?? key;
}

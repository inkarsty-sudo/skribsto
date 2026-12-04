/**
 * The spellcheck engine: language list, dictionary acquisition, word checks.
 *
 * English ships bundled with typo-js; every other language is a hunspell
 * dictionary pair (.aff + .dic) downloaded from the public
 * wooorm/dictionaries repository on GitHub the first time the author picks
 * it, then cached in the OS cache directory so switching back is instant.
 * Checking itself is synchronous (trie lookups); only the download is async.
 */
import { Typo } from "typo-js";
import enAffUrl from "typo-js/dictionaries/en_US/en_US.aff?url";
import enDicUrl from "typo-js/dictionaries/en_US/en_US.dic?url";
import { readCachedDictionary, saveCachedDictionary } from "./tauri";

export interface SpellLang {
  /** Cache key, setting value, and the typo dictionary name. */
  id: string;
  /** Directory inside wooorm/dictionaries on GitHub. */
  dir: string;
  /** Native-language label — language names are not translated. */
  label: string;
  bundled?: boolean;
}

export const SPELL_LANGS: SpellLang[] = [
  { id: "en-US", dir: "en", label: "English (US)", bundled: true },
  { id: "fr", dir: "fr", label: "Français" },
  { id: "de", dir: "de", label: "Deutsch" },
  { id: "es-MX", dir: "es-MX", label: "Español" },
  { id: "it", dir: "it", label: "Italiano" },
  { id: "pt", dir: "pt", label: "Português" },
  { id: "nl", dir: "nl", label: "Nederlands" },
  { id: "ru", dir: "ru", label: "Русский" },
  { id: "cs", dir: "cs", label: "Čeština" },
  { id: "pl", dir: "pl", label: "Polski" },
];

export const DEFAULT_SPELL_LANG = "en-US";

const RAW_BASE =
  "https://raw.githubusercontent.com/wooorm/dictionaries/main/dictionaries";

/** Parsed dictionaries, one per language, for the lifetime of the tab. */
const loaded = new Map<string, Typo>();

/**
 * Module-level context the editor plugin reads on every transaction. The
 * store bumps `version` whenever anything here changes, which is what makes
 * the decorations rebuild without the plugin importing the store.
 */
export interface SpellContext {
  version: number;
  enabled: boolean;
  typo: Typo | null;
  /** Lowercased Story Bible names and aliases — never flagged. */
  allowed: Set<string>;
  /** Lowercased personal dictionary — never flagged. */
  ignores: Set<string>;
}

export const spellContext: { current: SpellContext } = {
  current: {
    version: 0,
    enabled: false,
    typo: null,
    allowed: new Set(),
    ignores: new Set(),
  },
};

export function bumpSpellContext(
  patch: Partial<Omit<SpellContext, "version">>,
): void {
  Object.assign(spellContext.current, patch);
  spellContext.current.version += 1;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} → HTTP ${response.status}`);
  }
  return response.text();
}

/**
 * The dictionary for a language: bundled for English, OS cache (desktop) or
 * GitHub download for everything else. Throws when the download fails — the
 * store turns that into a status line; the app never crashes on it.
 */
export async function loadDictionary(langId: string): Promise<Typo> {
  const hit = loaded.get(langId);
  if (hit) return hit;
  const lang = SPELL_LANGS.find((l) => l.id === langId);
  if (!lang) throw new Error(`unknown spellcheck language: ${langId}`);

  let aff: string;
  let dic: string;
  if (lang.bundled) {
    [aff, dic] = await Promise.all([fetchText(enAffUrl), fetchText(enDicUrl)]);
  } else {
    // Desktop reads the OS cache first; in the browser preview the invoke
    // fails and we fall straight through to the network.
    const cached = await readCachedDictionary(langId).catch(() => null);
    if (cached) {
      [aff, dic] = cached;
    } else {
      [aff, dic] = await Promise.all([
        fetchText(`${RAW_BASE}/${lang.dir}/index.aff`),
        fetchText(`${RAW_BASE}/${lang.dir}/index.dic`),
      ]);
      await saveCachedDictionary(langId, aff, dic).catch(() => {});
    }
  }

  const typo = new Typo(langId, aff, dic);
  if (!typo.loaded) {
    throw new Error(`the ${langId} dictionary failed to parse`);
  }
  loaded.set(langId, typo);
  return typo;
}

/**
 * Candidate words: letters, apostrophes and hyphens, two characters up.
 * Digits join a run ("42nd" stays one token) and tokens carrying a digit are
 * rejected below — a date or a room number is not a spelling mistake.
 */
const WORD_RE = /[\p{L}\p{M}\d'’-]{2,}/gu;

export interface WordSpan {
  from: number;
  to: number;
  word: string;
}

/**
 * Every candidate word in one text node, as absolute doc positions, with the
 * known-good words filtered out by `isGood` (which receives the word as it
 * appears in the prose).
 */
export function wordsIn(
  text: string,
  base: number,
  isGood: (word: string) => boolean,
): WordSpan[] {
  const spans: WordSpan[] = [];
  for (const match of text.matchAll(WORD_RE)) {
    const word = match[0];
    if (/\d/.test(word)) continue;
    if (/^['’-]|['’-]$/.test(word)) continue;
    if (isGood(word)) continue;
    const from = base + (match.index ?? 0);
    spans.push({ from, to: from + word.length, word });
  }
  return spans;
}

/**
 * A misspelling checker with a per-dictionary word cache, so retyping one
 * keystroke of a long chapter never re-checks its ten thousand words.
 * A word passes if any of its case forms is in the dictionary — mid-sentence
 * "aran" against an entry "Aran" is not a spelling mistake.
 */
export function makeChecker(typo: Typo): (word: string) => boolean {
  const cache = new Map<string, boolean>();
  return (word: string): boolean => {
    const lower = word.toLowerCase();
    const hit = cache.get(lower);
    if (hit !== undefined) return hit;
    const capitalized = word.charAt(0).toUpperCase() + word.slice(1);
    const bad =
      !typo.check(word) && !typo.check(lower) && !typo.check(capitalized);
    cache.set(lower, bad);
    return bad;
  };
}
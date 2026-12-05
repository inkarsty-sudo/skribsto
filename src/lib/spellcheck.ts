/**
 * The spellcheck engine: language list, dictionary acquisition, word checks.
 *
 * Every language the picker offers ships INSIDE the app — no system
 * packages, no "install dictionaries" step, no network on first use:
 *
 * - English comes from typo-js's own en_US pair (bundled by Vite);
 * - the other nine are hunspell pairs vendored from the wooorm
 *   dictionaries npm packages under src/assets/dictionaries/<lang>/,
 *   each with its license file alongside (see that folder's README).
 *
 * A mirrored network path (jsDelivr → raw GitHub → OS cache) remains only
 * as a safety net for future languages added to SPELL_LANGS without a
 * bundled pair. Checking itself is synchronous (trie lookups); loading a
 * bundled pair is two asset fetches from the app's own origin.
 */
import { Typo } from "typo-js";
import enAffUrl from "typo-js/dictionaries/en_US/en_US.aff?url";
import enDicUrl from "typo-js/dictionaries/en_US/en_US.dic?url";
import csAffUrl from "../assets/dictionaries/cs/index.aff?url";
import csDicUrl from "../assets/dictionaries/cs/index.dic?url";
import deAffUrl from "../assets/dictionaries/de/index.aff?url";
import deDicUrl from "../assets/dictionaries/de/index.dic?url";
import esMxAffUrl from "../assets/dictionaries/es-MX/index.aff?url";
import esMxDicUrl from "../assets/dictionaries/es-MX/index.dic?url";
import frAffUrl from "../assets/dictionaries/fr/index.aff?url";
import frDicUrl from "../assets/dictionaries/fr/index.dic?url";
import itAffUrl from "../assets/dictionaries/it/index.aff?url";
import itDicUrl from "../assets/dictionaries/it/index.dic?url";
import nlAffUrl from "../assets/dictionaries/nl/index.aff?url";
import nlDicUrl from "../assets/dictionaries/nl/index.dic?url";
import plAffUrl from "../assets/dictionaries/pl/index.aff?url";
import plDicUrl from "../assets/dictionaries/pl/index.dic?url";
import ptAffUrl from "../assets/dictionaries/pt/index.aff?url";
import ptDicUrl from "../assets/dictionaries/pt/index.dic?url";
import ruAffUrl from "../assets/dictionaries/ru/index.aff?url";
import ruDicUrl from "../assets/dictionaries/ru/index.dic?url";
import { readCachedDictionary, saveCachedDictionary } from "./tauri";

export interface SpellLang {
  /** Setting value and dictionary key. */
  id: string;
  /** Directory inside wooorm/dictionaries — mirror fallback only. */
  dir: string;
  /** Native-language label — language names are not translated. */
  label: string;
}

export const SPELL_LANGS: SpellLang[] = [
  { id: "en-US", dir: "en", label: "English (US)" },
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

/** Pairs shipped with the app: language id → bundled asset URLs. */
const BUNDLED: Record<string, { aff: string; dic: string }> = {
  "en-US": { aff: enAffUrl, dic: enDicUrl },
  fr: { aff: frAffUrl, dic: frDicUrl },
  de: { aff: deAffUrl, dic: deDicUrl },
  "es-MX": { aff: esMxAffUrl, dic: esMxDicUrl },
  it: { aff: itAffUrl, dic: itDicUrl },
  pt: { aff: ptAffUrl, dic: ptDicUrl },
  nl: { aff: nlAffUrl, dic: nlDicUrl },
  ru: { aff: ruAffUrl, dic: ruDicUrl },
  cs: { aff: csAffUrl, dic: csDicUrl },
  pl: { aff: plAffUrl, dic: plDicUrl },
};

/**
 * Mirrors for future languages without a bundled pair: jsDelivr first (a
 * CDN reachable where raw.githubusercontent.com often is not), raw GitHub
 * second. Results still land in the OS cache so the pair is fetched once.
 */
const MIRRORS = [
  "https://cdn.jsdelivr.net/gh/wooorm/dictionaries@main/dictionaries",
  "https://raw.githubusercontent.com/wooorm/dictionaries/main/dictionaries",
];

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

/** Try each mirror in order; the first complete pair wins. */
async function fetchMirrored(dir: string): Promise<[string, string]> {
  let last: Error = new Error("no dictionary mirror answered");
  for (const base of MIRRORS) {
    try {
      const [aff, dic] = await Promise.all([
        fetchText(`${base}/${dir}/index.aff`),
        fetchText(`${base}/${dir}/index.dic`),
      ]);
      return [aff, dic];
    } catch (err) {
      last = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw last;
}

/**
 * The dictionary for a language. Bundled pairs (all ten the picker offers)
 * load from the app's own assets — offline, instantly. Anything else goes
 * OS cache (desktop) → mirror download. Throws when even that fails; the
 * store turns that into a status line, the app never crashes on it.
 */
export async function loadDictionary(langId: string): Promise<Typo> {
  const hit = loaded.get(langId);
  if (hit) return hit;
  const lang = SPELL_LANGS.find((l) => l.id === langId);
  if (!lang) throw new Error(`unknown spellcheck language: ${langId}`);

  let aff: string;
  let dic: string;
  const bundled = BUNDLED[langId];
  if (bundled) {
    [aff, dic] = await Promise.all([
      fetchText(bundled.aff),
      fetchText(bundled.dic),
    ]);
  } else {
    // Desktop reads the OS cache first; in the browser preview the invoke
    // fails and we fall straight through to the mirrors.
    const cached = await readCachedDictionary(langId).catch(() => null);
    if (cached) {
      [aff, dic] = cached;
    } else {
      [aff, dic] = await fetchMirrored(lang.dir);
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

/** Candidate words: letters, apostrophes and hyphens, two characters up.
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

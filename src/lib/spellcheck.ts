/**
 * The spellcheck engine: language list, dictionary acquisition, word checks.
 *
 * Every language the picker offers ships INSIDE the app — no system
 * packages, no "install dictionaries" step, no network on first use:
 *
 * - English comes from typo-js's own en_US pair (bundled by Vite);
 * - the other 32 are hunspell pairs vendored from the wooorm
 *   dictionaries npm packages under src/assets/dictionaries/<lang>/,
 *   each with its license file alongside (see that folder's README).
 *
 * 33 languages total: US/UK English, French, German, Spanish (MX and
 * Spain), Italian, Portuguese, Dutch, Russian, Czech, Polish, Slovak,
 * Slovenian, Serbian, Croatian, Macedonian, Bulgarian, Ukrainian,
 * Romanian, Hungarian, Greek, Turkish, Danish, Norwegian, Swedish,
 * Icelandic, Estonian, Latvian, Lithuanian, Catalan, Vietnamese,
 * Korean.
 *
 * A mirrored network path (jsDelivr → raw GitHub → OS cache) remains only
 * as a safety net for future languages added to SPELL_LANGS without a
 * bundled pair. Checking itself is synchronous (trie lookups); loading a
 * bundled pair is two asset fetches from the app's own origin.
 */
import { Typo } from "typo-js";
import enAffUrl from "typo-js/dictionaries/en_US/en_US.aff?url";
import enDicUrl from "typo-js/dictionaries/en_US/en_US.dic?url";
import enGbAffUrl from "../assets/dictionaries/en-GB/index.aff?url";
import enGbDicUrl from "../assets/dictionaries/en-GB/index.dic?url";
import frAffUrl from "../assets/dictionaries/fr/index.aff?url";
import frDicUrl from "../assets/dictionaries/fr/index.dic?url";
import deAffUrl from "../assets/dictionaries/de/index.aff?url";
import deDicUrl from "../assets/dictionaries/de/index.dic?url";
import esMxAffUrl from "../assets/dictionaries/es-MX/index.aff?url";
import esMxDicUrl from "../assets/dictionaries/es-MX/index.dic?url";
import esAffUrl from "../assets/dictionaries/es/index.aff?url";
import esDicUrl from "../assets/dictionaries/es/index.dic?url";
import itAffUrl from "../assets/dictionaries/it/index.aff?url";
import itDicUrl from "../assets/dictionaries/it/index.dic?url";
import ptAffUrl from "../assets/dictionaries/pt/index.aff?url";
import ptDicUrl from "../assets/dictionaries/pt/index.dic?url";
import nlAffUrl from "../assets/dictionaries/nl/index.aff?url";
import nlDicUrl from "../assets/dictionaries/nl/index.dic?url";
import ruAffUrl from "../assets/dictionaries/ru/index.aff?url";
import ruDicUrl from "../assets/dictionaries/ru/index.dic?url";
import csAffUrl from "../assets/dictionaries/cs/index.aff?url";
import csDicUrl from "../assets/dictionaries/cs/index.dic?url";
import plAffUrl from "../assets/dictionaries/pl/index.aff?url";
import plDicUrl from "../assets/dictionaries/pl/index.dic?url";
import skAffUrl from "../assets/dictionaries/sk/index.aff?url";
import skDicUrl from "../assets/dictionaries/sk/index.dic?url";
import slAffUrl from "../assets/dictionaries/sl/index.aff?url";
import slDicUrl from "../assets/dictionaries/sl/index.dic?url";
import srAffUrl from "../assets/dictionaries/sr/index.aff?url";
import srDicUrl from "../assets/dictionaries/sr/index.dic?url";
import hrAffUrl from "../assets/dictionaries/hr/index.aff?url";
import hrDicUrl from "../assets/dictionaries/hr/index.dic?url";
import mkAffUrl from "../assets/dictionaries/mk/index.aff?url";
import mkDicUrl from "../assets/dictionaries/mk/index.dic?url";
import bgAffUrl from "../assets/dictionaries/bg/index.aff?url";
import bgDicUrl from "../assets/dictionaries/bg/index.dic?url";
import ukAffUrl from "../assets/dictionaries/uk/index.aff?url";
import ukDicUrl from "../assets/dictionaries/uk/index.dic?url";
import roAffUrl from "../assets/dictionaries/ro/index.aff?url";
import roDicUrl from "../assets/dictionaries/ro/index.dic?url";
import huAffUrl from "../assets/dictionaries/hu/index.aff?url";
import huDicUrl from "../assets/dictionaries/hu/index.dic?url";
import elAffUrl from "../assets/dictionaries/el/index.aff?url";
import elDicUrl from "../assets/dictionaries/el/index.dic?url";
import trAffUrl from "../assets/dictionaries/tr/index.aff?url";
import trDicUrl from "../assets/dictionaries/tr/index.dic?url";
import daAffUrl from "../assets/dictionaries/da/index.aff?url";
import daDicUrl from "../assets/dictionaries/da/index.dic?url";
import nbAffUrl from "../assets/dictionaries/nb/index.aff?url";
import nbDicUrl from "../assets/dictionaries/nb/index.dic?url";
import svAffUrl from "../assets/dictionaries/sv/index.aff?url";
import svDicUrl from "../assets/dictionaries/sv/index.dic?url";
import isAffUrl from "../assets/dictionaries/is/index.aff?url";
import isDicUrl from "../assets/dictionaries/is/index.dic?url";
import etAffUrl from "../assets/dictionaries/et/index.aff?url";
import etDicUrl from "../assets/dictionaries/et/index.dic?url";
import lvAffUrl from "../assets/dictionaries/lv/index.aff?url";
import lvDicUrl from "../assets/dictionaries/lv/index.dic?url";
import ltAffUrl from "../assets/dictionaries/lt/index.aff?url";
import ltDicUrl from "../assets/dictionaries/lt/index.dic?url";
import caAffUrl from "../assets/dictionaries/ca/index.aff?url";
import caDicUrl from "../assets/dictionaries/ca/index.dic?url";
import viAffUrl from "../assets/dictionaries/vi/index.aff?url";
import viDicUrl from "../assets/dictionaries/vi/index.dic?url";
import koAffUrl from "../assets/dictionaries/ko/index.aff?url";
import koDicUrl from "../assets/dictionaries/ko/index.dic?url";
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
  { id: "en-US", dir: "en-Us", label: "English (US)" },
  { id: "en-GB", dir: "en-Gb", label: "English (UK)" },
  { id: "fr", dir: "fr", label: "Français" },
  { id: "de", dir: "de", label: "Deutsch" },
  { id: "es-MX", dir: "es-Mx", label: "Español (México)" },
  { id: "es", dir: "es", label: "Español (España)" },
  { id: "it", dir: "it", label: "Italiano" },
  { id: "pt", dir: "pt", label: "Português" },
  { id: "nl", dir: "nl", label: "Nederlands" },
  { id: "ru", dir: "ru", label: "Русский" },
  { id: "cs", dir: "cs", label: "Čeština" },
  { id: "pl", dir: "pl", label: "Polski" },
  { id: "sk", dir: "sk", label: "Slovenčina" },
  { id: "sl", dir: "sl", label: "Slovenščina" },
  { id: "sr", dir: "sr", label: "Српски" },
  { id: "hr", dir: "hr", label: "Hrvatski" },
  { id: "mk", dir: "mk", label: "Македонски" },
  { id: "bg", dir: "bg", label: "Български" },
  { id: "uk", dir: "uk", label: "Українська" },
  { id: "ro", dir: "ro", label: "Română" },
  { id: "hu", dir: "hu", label: "Magyar" },
  { id: "el", dir: "el", label: "Ελληνικά" },
  { id: "tr", dir: "tr", label: "Türkçe" },
  { id: "da", dir: "da", label: "Dansk" },
  { id: "nb", dir: "nb", label: "Norsk (bokmål)" },
  { id: "sv", dir: "sv", label: "Svenska" },
  { id: "is", dir: "is", label: "Íslenska" },
  { id: "et", dir: "et", label: "Eesti" },
  { id: "lv", dir: "lv", label: "Latviešu" },
  { id: "lt", dir: "lt", label: "Lietuvių" },
  { id: "ca", dir: "ca", label: "Català" },
  { id: "vi", dir: "vi", label: "Tiếng Việt" },
  { id: "ko", dir: "ko", label: "한국어" },
];

export const DEFAULT_SPELL_LANG = "en-US";

/** Pairs shipped with the app: language id → bundled asset URLs. */
const BUNDLED: Record<string, { aff: string; dic: string }> = {
  "en-US": { aff: enAffUrl, dic: enDicUrl },
  "en-GB": { aff: enGbAffUrl, dic: enGbDicUrl },
  "fr": { aff: frAffUrl, dic: frDicUrl },
  "de": { aff: deAffUrl, dic: deDicUrl },
  "es-MX": { aff: esMxAffUrl, dic: esMxDicUrl },
  "es": { aff: esAffUrl, dic: esDicUrl },
  "it": { aff: itAffUrl, dic: itDicUrl },
  "pt": { aff: ptAffUrl, dic: ptDicUrl },
  "nl": { aff: nlAffUrl, dic: nlDicUrl },
  "ru": { aff: ruAffUrl, dic: ruDicUrl },
  "cs": { aff: csAffUrl, dic: csDicUrl },
  "pl": { aff: plAffUrl, dic: plDicUrl },
  "sk": { aff: skAffUrl, dic: skDicUrl },
  "sl": { aff: slAffUrl, dic: slDicUrl },
  "sr": { aff: srAffUrl, dic: srDicUrl },
  "hr": { aff: hrAffUrl, dic: hrDicUrl },
  "mk": { aff: mkAffUrl, dic: mkDicUrl },
  "bg": { aff: bgAffUrl, dic: bgDicUrl },
  "uk": { aff: ukAffUrl, dic: ukDicUrl },
  "ro": { aff: roAffUrl, dic: roDicUrl },
  "hu": { aff: huAffUrl, dic: huDicUrl },
  "el": { aff: elAffUrl, dic: elDicUrl },
  "tr": { aff: trAffUrl, dic: trDicUrl },
  "da": { aff: daAffUrl, dic: daDicUrl },
  "nb": { aff: nbAffUrl, dic: nbDicUrl },
  "sv": { aff: svAffUrl, dic: svDicUrl },
  "is": { aff: isAffUrl, dic: isDicUrl },
  "et": { aff: etAffUrl, dic: etDicUrl },
  "lv": { aff: lvAffUrl, dic: lvDicUrl },
  "lt": { aff: ltAffUrl, dic: ltDicUrl },
  "ca": { aff: caAffUrl, dic: caDicUrl },
  "vi": { aff: viAffUrl, dic: viDicUrl },
  "ko": { aff: koAffUrl, dic: koDicUrl },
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

/** One misspelled word in the open document, with its occurrence count. */
export interface SpellIssue {
  word: string;
  count: number;
}

/**
 * Group flagged spans into unique lowercased words, most frequent first
 * (ties broken alphabetically) — the spell panel's issue list.
 */
export function groupIssues(
  spans: readonly { word: string }[],
): SpellIssue[] {
  const counts = new Map<string, number>();
  for (const span of spans) {
    const key = span.word.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

/**
 * Copy the original word's capitalization onto a replacement suggestion:
 * "Thier" → "Their", "QWERTY" → the suggestion in full caps.
 */
export function matchCase(original: string, suggestion: string): string {
  if (!original || !suggestion) return suggestion;
  if (original === original.toUpperCase() && /\p{Lu}/u.test(original)) {
    return suggestion.toUpperCase();
  }
  if (/^\p{Lu}/u.test(original)) {
    return suggestion.charAt(0).toUpperCase() + suggestion.slice(1);
  }
  return suggestion;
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

/** Characters a suggestion may insert (letters plus apostrophes/hyphens). */
const SUGGEST_ALPHA = "abcdefghijklmnopqrstuvwxyz'’-";

/**
 * Bounded suggestion generator — click-safe by construction.
 *
 * `Typo.suggest` enumerates candidates from the DICTIONARY and its cost
 * explodes with word length: measured against the bundled en-GB pair,
 * 3 chars ≈ 50 ms, 9 chars ≈ 600 ms, 40 chars ≈ 24 s, 80 chars ≈ heap OOM.
 * Clicking a flagged long token therefore froze the editor. We enumerate
 * edit-distance-1 candidates from the WORD instead (delete, transpose,
 * replace, insert) and verify each with `Typo.check` — a microsecond
 * dictionary lookup (≈2 000 checks in 2 ms). Cost is linear in word length,
 * tokens over the cap get no suggestions, and Ignore / Add to dictionary
 * keep working either way.
 */
export function suggestCorrections(typo: Typo, word: string, limit = 6): string[] {
  if (word.length < 2 || word.length > 40) return [];
  const seen = new Set<string>([word]);
  // [tier, candidate]: tier ranks classic typo patterns — a swapped pair
  // ("teh" → "the") almost always beats a same-length dictionary word the
  // user never meant ("tel").
  const hits: Array<[number, string]> = [];
  const push = (candidate: string, tier: number) => {
    if (candidate.length < 2 || seen.has(candidate)) return;
    seen.add(candidate);
    // check() already accepts "The" for "the"; the lowercase fallback covers
    // all-caps tokens like "TEH" against a lowercase dictionary.
    if (typo.check(candidate) || typo.check(candidate.toLowerCase())) {
      hits.push([tier, candidate]);
    }
  };
  for (let i = 0; i < word.length; i++) {
    // one deletion
    push(word.slice(0, i) + word.slice(i + 1), 1);
    // one transposition
    if (i + 1 < word.length) {
      push(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2), 0);
    }
    // one replacement
    for (const ch of SUGGEST_ALPHA) {
      push(word.slice(0, i) + ch + word.slice(i + 1), 2);
    }
    // one insertion before position i
    for (const ch of SUGGEST_ALPHA) {
      push(word.slice(0, i) + ch + word.slice(i), 1);
    }
  }
  for (const ch of SUGGEST_ALPHA) {
    push(word + ch, 1);
  }
  hits.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] - b[0];
    const da = Math.abs(a[1].length - word.length);
    const db = Math.abs(b[1].length - word.length);
    return da - db || a[1].localeCompare(b[1]);
  });
  return hits.slice(0, limit).map(([, candidate]) => candidate);
}

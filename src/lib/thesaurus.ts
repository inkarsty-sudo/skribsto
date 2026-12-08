/**
 * Offline synonyms from the bundled Moby Thesaurus I (lazy-loaded from
 * the app's own assets — no network). Lookup is forgiving: exact match
 * first, then light singular/tense stripping so "runs" finds "run".
 */
import thesaurusUrl from "../assets/thesaurus/moby.json?url";

export type Thesaurus = Record<string, string[]>;

let cached: Thesaurus | null = null;
let pending: Promise<Thesaurus> | null = null;

/** Fetch the dictionary once; later calls share the same promise. */
export function loadThesaurus(): Promise<Thesaurus> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetch(thesaurusUrl)
    .then((response) => {
      if (!response.ok) {
        throw new Error(`thesaurus → HTTP ${response.status}`);
      }
      return response.json() as Promise<Thesaurus>;
    })
    .then((dict) => {
      cached = dict;
      return dict;
    });
  return pending;
}

/** Candidate keys for a word, most specific first. */
function variants(word: string): string[] {
  const keys = [word];
  const stripped = [
    word.replace(/s$/, ""),
    word.replace(/es$/, ""),
    word.replace(/ed$/, ""),
    word.replace(/ing$/, ""),
  ];
  for (const key of stripped) {
    // Never strip a two-letter word down to nothing meaningful.
    if (key.length >= 3 && key !== word) keys.push(key);
  }
  return keys;
}

/**
 * Up to `limit` synonyms for a word or phrase; empty when the thesaurus
 * has nothing (phrases and rare words simply miss).
 */
export function synonymsFor(
  dict: Thesaurus,
  word: string,
  limit = 12,
): string[] {
  const key = word.trim().toLowerCase();
  if (!key) return [];
  for (const candidate of variants(key)) {
    const hit = dict[candidate];
    if (hit && hit.length > 0) return hit.slice(0, limit);
  }
  return [];
}

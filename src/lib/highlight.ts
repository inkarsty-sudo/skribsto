/**
 * Split text into parts for safe search-hit highlighting (no dangerouslySet-
 * InnerHTML anywhere: the caller renders hits as React nodes).
 */
export interface HighlightPart {
  text: string;
  hit: boolean;
}

export function highlightParts(text: string, query: string): HighlightPart[] {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9'-]/g, ""))
    .filter((token) => token.length >= 2);

  if (tokens.length === 0) return [{ text, hit: false }];

  const parts: HighlightPart[] = [];
  let rest = text;
  while (rest.length > 0) {
    const lower = rest.toLowerCase();
    let best = -1;
    let bestLen = 0;
    for (const token of tokens) {
      const index = lower.indexOf(token);
      if (index >= 0 && (best === -1 || index < best)) {
        best = index;
        bestLen = token.length;
      }
    }
    if (best === -1) {
      parts.push({ text: rest, hit: false });
      break;
    }
    if (best > 0) parts.push({ text: rest.slice(0, best), hit: false });
    parts.push({ text: rest.slice(best, bestLen), hit: true });
    rest = rest.slice(best + bestLen);
  }
  return parts;
}

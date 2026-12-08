/**
 * Minimal BibTeX parser (item 14): enough of the format for the citation
 * manager — `@type{key, field = {value} | "value" | value, …}` with
 * balanced braces, comments, and quoted values. Pure and unit-tested.
 */

export interface BibEntry {
  key: string;
  type: string;
  fields: Record<string, string>;
}

const FIELD_RE = /^([a-zA-Z][a-zA-Z0-9_-]*)\s*=\s*/;

function skipWs(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

/** Reads a braced `{…}` value starting at `i` (which must be `{`). */
function readBraced(text: string, i: number): { value: string; next: number } {
  let depth = 0;
  let start = i;
  for (let j = i; j < text.length; j += 1) {
    if (text[j] === "{") depth += 1;
    else if (text[j] === "}") {
      depth -= 1;
      if (depth === 0) return { value: text.slice(start + 1, j), next: j + 1 };
    }
  }
  throw new Error("unbalanced braces in BibTeX entry");
}

function readValue(text: string, i: number): { value: string; next: number } {
  i = skipWs(text, i);
  if (text[i] === "{") return readBraced(text, i);
  if (text[i] === '"') {
    const end = text.indexOf('"', i + 1);
    if (end === -1) throw new Error("unterminated quoted BibTeX value");
    return { value: text.slice(i + 1, end), next: end + 1 };
  }
  // Bare value: up to comma or closing brace.
  let j = i;
  while (j < text.length && text[j] !== "," && text[j] !== "}") j += 1;
  return { value: text.slice(i, j).trim(), next: j };
}

/** Parse a whole `.bib` file. Throws on structurally broken entries. */
export function parseBibtex(text: string): BibEntry[] {
  const entries: BibEntry[] = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf("@", i);
    if (at === -1) break;
    const typeMatch = /^@([a-zA-Z]+)\s*([{(])/.exec(text.slice(at));
    if (!typeMatch) {
      i = at + 1;
      continue;
    }
    const type = typeMatch[1].toLowerCase();
    if (type === "comment" || type === "preamble" || type === "string") {
      i = at + typeMatch[0].length;
      continue;
    }
    const open = typeMatch[2];
    const close = open === "{" ? "}" : ")";
    let j = at + typeMatch[0].length;
    j = skipWs(text, j);
    const keyStart = j;
    while (j < text.length && text[j] !== "," && text[j] !== close) j += 1;
    const key = text.slice(keyStart, j).trim();
    if (!key || text[j] !== ",") {
      throw new Error(`BibTeX entry "${type}" is missing its citation key`);
    }
    j += 1;
    const fields: Record<string, string> = {};
    for (;;) {
      j = skipWs(text, j);
      if (j >= text.length) throw new Error("unterminated BibTeX entry");
      if (text[j] === close) {
        j += 1;
        break;
      }
      const fieldMatch = FIELD_RE.exec(text.slice(j));
      if (!fieldMatch) throw new Error(`unexpected BibTeX content near "${key}"`);
      const name = fieldMatch[1].toLowerCase();
      j += fieldMatch[0].length;
      const read = readValue(text, j);
      fields[name] = read.value.replace(/\s+/g, " ").trim();
      j = skipWs(text, read.next);
      if (text[j] === ",") j += 1;
    }
    entries.push({ key, type, fields });
    i = j;
  }
  return entries;
}

/** Flatten a parsed entry into the citation-manager record. */
export function bibToCitation(entry: BibEntry): {
  key: string;
  author: string;
  title: string;
  year: string;
  publisher: string;
  url: string;
} {
  const f = entry.fields;
  return {
    key: entry.key,
    author: f.author ?? f.editor ?? "",
    title: (f.title ?? "").replace(/[{}]/g, ""),
    year: f.year ?? "",
    publisher: f.publisher ?? f.school ?? f.organization ?? "",
    url: f.url ?? "",
  };
}

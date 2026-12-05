/**
 * Word-level diff for the inline rewrite widget.
 *
 * A classic LCS over word tokens — selections are bounded (the widget caps
 * input), and the DP table stays comfortably under a megabyte. Above the
 * cap we fall back to a plain replacement preview rather than freezing the
 * editor thread.
 */

const MAX_TOKENS = 1200;

export type DiffOp = "equal" | "insert" | "delete";

export interface DiffSegment {
  op: DiffOp;
  text: string;
}

interface Token {
  /** The word plus its trailing whitespace, kept so joins round-trip. */
  raw: string;
  /** Lowercased word core, for comparison. */
  key: string;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(/\S+\s*/g)) {
    const raw = match[0];
    tokens.push({ raw, key: raw.trim().toLowerCase() });
  }
  return tokens;
}

/**
 * Diff two texts into equal/insert/delete segments. Whitespace-only changes
 * count as equal (novelists care about words, not spaces).
 */
export function diffWords(before: string, after: string): DiffSegment[] {
  const a = tokenize(before);
  const b = tokenize(after);

  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    // Too big for the table: show old/new plainly instead of hanging.
    return [
      ...(before.trim() ? [{ op: "delete" as const, text: before }] : []),
      ...(after.trim() ? [{ op: "insert" as const, text: after }] : []),
    ];
  }

  const n = a.length;
  const m = b.length;
  // LCS length table (m+1 rows × n+1 cols of u32 — fine at our cap).
  const table: Uint32Array = new Uint32Array((n + 1) * (m + 1));
  const at = (row: number, col: number) => row * (m + 1) + col;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[at(i, j)] =
        a[i].key === b[j].key
          ? table[at(i + 1, j + 1)] + 1
          : Math.max(table[at(i + 1, j)], table[at(i, j + 1)]);
    }
  }

  const segments: DiffSegment[] = [];
  const push = (op: DiffOp, text: string) => {
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.op === op) {
      last.text += text;
    } else {
      segments.push({ op, text });
    }
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i].key === b[j].key) {
      push("equal", a[i].raw);
      i += 1;
      j += 1;
    } else if (table[at(i + 1, j)] >= table[at(i, j + 1)]) {
      push("delete", a[i].raw);
      i += 1;
    } else {
      push("insert", b[j].raw);
      j += 1;
    }
  }
  while (i < n) {
    push("delete", a[i].raw);
    i += 1;
  }
  while (j < m) {
    push("insert", b[j].raw);
    j += 1;
  }
  return mergeWhitespace(segments);
}

/** Fold segments that differ only in whitespace into one equal segment. */
function mergeWhitespace(segments: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const segment of segments) {
    const last = out[out.length - 1];
    if (
      last &&
      last.op !== segment.op &&
      last.text.trim() === "" &&
      segment.text.trim() === ""
    ) {
      last.text += segment.text;
    } else {
      out.push({ ...segment });
    }
  }
  return out;
}
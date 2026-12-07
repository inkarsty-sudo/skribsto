/**
 * Minimal release-notes renderer for the update dialog.
 *
 * GitHub release bodies are markdown; the dialog shows them as structured
 * lines instead of raw `##` / `**` noise. Deliberately tiny: headings
 * (`#`…`######`), bullets (`-`/`*`), and `**bold**` spans — enough for
 * release notes, with no dependency and nothing that can throw on
 * hostile input.
 */

export interface NoteSpan {
  text: string;
  bold: boolean;
}

export type ReleaseNoteLine =
  | { kind: "heading"; spans: NoteSpan[] }
  | { kind: "bullet"; spans: NoteSpan[] }
  | { kind: "text"; spans: NoteSpan[] };

/** Split `**bold**` runs into spans; everything else is plain. */
function inline(src: string): NoteSpan[] {
  const spans: NoteSpan[] = [];
  const bold = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = bold.exec(src)) !== null) {
    if (match.index > last) {
      spans.push({ text: src.slice(last, match.index), bold: false });
    }
    spans.push({ text: match[1], bold: true });
    last = match.index + match[0].length;
  }
  if (last < src.length) {
    spans.push({ text: src.slice(last), bold: false });
  }
  return spans.length ? spans : [{ text: "", bold: false }];
}

/** Parse a release body into display lines (blank lines collapse away). */
export function parseReleaseNotes(raw: string): ReleaseNoteLine[] {
  const lines: ReleaseNoteLine[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const heading = trimmed.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      lines.push({ kind: "heading", spans: inline(heading[1]) });
      continue;
    }
    const bullet = trimmed.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      lines.push({ kind: "bullet", spans: inline(bullet[1]) });
      continue;
    }
    lines.push({ kind: "text", spans: inline(trimmed) });
  }
  return lines;
}

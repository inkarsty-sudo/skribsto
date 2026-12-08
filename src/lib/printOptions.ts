/**
 * Print-to-PDF options (item 15): trim sizes and running heads.
 *
 * The `@page` size comes from here (injected into the print preview), and
 * the running head is a fixed-position element that Chromium repeats on
 * every printed page. Page numbers stay the browser print dialog's job.
 * Preferences persist in localStorage — they are a UI setting, not book data.
 */

export type TrimKey = "trade" | "digest" | "a5" | "letter" | "none";

export interface PrintOptions {
  trim: TrimKey;
  runningHeads: boolean;
}

/** CSS `@page { size: … }` values; null = leave the browser's default. */
export const TRIM_SIZES: Record<TrimKey, string | null> = {
  trade: "5.5in 8.5in",
  digest: "6in 9in",
  a5: "148mm 210mm",
  letter: "8.5in 11in",
  none: null,
};

export const TRIM_ORDER: TrimKey[] = ["trade", "digest", "a5", "letter", "none"];

export const PRINT_KEY = "skribsto.print";
export const PRINT_HEAD_ID = "skr-print-head";

export const DEFAULT_PRINT: PrintOptions = { trim: "trade", runningHeads: true };

function isTrimKey(value: unknown): value is TrimKey {
  return typeof value === "string" && value in TRIM_SIZES;
}

export function loadPrintOptions(): PrintOptions {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_PRINT };
    const raw = localStorage.getItem(PRINT_KEY);
    if (!raw) return { ...DEFAULT_PRINT };
    const parsed = JSON.parse(raw) as Partial<PrintOptions>;
    return {
      trim: isTrimKey(parsed.trim) ? parsed.trim : DEFAULT_PRINT.trim,
      runningHeads:
        typeof parsed.runningHeads === "boolean"
          ? parsed.runningHeads
          : DEFAULT_PRINT.runningHeads,
    };
  } catch {
    return { ...DEFAULT_PRINT };
  }
}

export function savePrintOptions(options: PrintOptions): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PRINT_KEY, JSON.stringify(options));
  } catch {
    /* private mode / quota — the setting just won't persist */
  }
}

/** The `@page` rule for the chosen trim ("" when the browser decides). */
export function buildPageCss(options: PrintOptions): string {
  const size = TRIM_SIZES[options.trim];
  if (!size) return "";
  // Comfortable book margins; the running head lives in the top margin.
  return `@page { size: ${size}; margin: 18mm 16mm; }`;
}

/**
 * Pieces injected into the print preview: `css` (the `@page` rule plus
 * running-head styles) goes into <head>, `body` (the head element itself,
 * when enabled) into <body>. Chromium repeats fixed elements on every
 * printed page — that is the running head. Hidden on screen.
 */
export function buildPrintExtras(
  options: PrintOptions,
  title: string,
): { css: string; body: string } {
  const pageCss = buildPageCss(options);
  const safeTitle = title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const head = options.runningHeads
    ? `<div id="${PRINT_HEAD_ID}" aria-hidden="true"><span>${safeTitle}</span></div>`
    : "";
  const headCss = options.runningHeads
    ? `
#${PRINT_HEAD_ID} { display: none; }
@media print {
  #${PRINT_HEAD_ID} {
    display: flex !important;
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    justify-content: space-between;
    padding: 3mm 0 2mm;
    font-size: 8pt;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #555;
    border-bottom: 0.5pt solid #bbb;
  }
  body { padding-top: 12mm !important; }
}`
    : "";
  return { css: `${pageCss}${headCss}`, body: head };
}

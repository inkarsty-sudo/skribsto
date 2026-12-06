/**
 * Markdown ⇄ HTML bridge for the TipTap editor.
 *
 * The manuscript files on disk are Markdown; TipTap speaks HTML. This module
 * covers the subset a novel actually uses: paragraphs, headings, lists,
 * blockquotes, `* * *` separators, and inline bold/italic/code/links. It is
 * deliberately conservative — anything it doesn't understand survives as a
 * plain paragraph rather than being mangled.
 */

const NUL = String.fromCharCode(0); // placeholder delimiter (never in prose)

// ---------------------------------------------------------------------------
// Markdown → HTML
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function inline(text: string): string {
  let s = escapeHtml(text);

  // Protect code spans from the emphasis/link passes.
  const codes: string[] = [];
  s = s.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(code);
    return `${NUL}code${codes.length - 1}${NUL}`;
  });

  // Links: sanitize the URL so quotes can't break out of the attribute.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const safe = url.replace(/"/g, "%22").replace(/\s/g, "%20");
    return `<a href="${safe}">${label}</a>`;
  });

  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, "$1<em>$2</em>");

  s = s.replace(
    new RegExp(`${NUL}code(\\d+)${NUL}`, "g"),
    (_m, index: string) => `<code>${codes[Number(index)]}</code>`,
  );
  return s;
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/;
const BULLET = /^[-*+]\s+(.*)$/;
const ORDERED = /^\d+[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;

export function mdToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  let para: string[] = [];
  let listType: "ul" | "ol" | null = null;
  let listItems: string[] = [];
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length > 0) {
      out.push(`<p>${inline(para.join(" "))}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (listType && listItems.length > 0) {
      const items = listItems
        .map((item) => `<li>${inline(item)}</li>`)
        .join("");
      out.push(`<${listType}>${items}</${listType}>`);
    }
    listType = null;
    listItems = [];
  };
  const flushQuote = () => {
    if (quote.length > 0) {
      out.push(`<blockquote><p>${inline(quote.join(" "))}</p></blockquote>`);
      quote = [];
    }
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      flushAll();
      continue;
    }
    // Round-trip the two "empty block" spellings htmlToMd emits: a
    // genuinely empty paragraph (`<p></p>`) and a bare heading (`#`).
    // Without these rules the markup reloaded as literal text.
    if (trimmed === "<p></p>") {
      flushAll();
      out.push("<p></p>");
      continue;
    }
    const bareHeading = /^(#{1,6})$/.exec(trimmed);
    if (bareHeading) {
      flushAll();
      out.push(`<h${bareHeading[1].length}></h${bareHeading[1].length}>`);
      continue;
    }
    const heading = HEADING.exec(trimmed);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (RULE.test(trimmed)) {
      flushAll();
      out.push("<hr>");
      continue;
    }
    const quoted = QUOTE.exec(trimmed);
    if (quoted) {
      flushPara();
      flushList();
      quote.push(quoted[1]);
      continue;
    }
    flushQuote();

    const bullet = BULLET.exec(trimmed);
    const ordered = ORDERED.exec(trimmed);
    if (bullet || ordered) {
      flushPara();
      const type: "ul" | "ol" = bullet ? "ul" : "ol";
      if (listType !== type) {
        flushList();
        listType = type;
      }
      listItems.push((bullet?.[1] ?? ordered?.[1]) as string);
      continue;
    }
    flushList();
    para.push(trimmed);
  }
  flushAll();
  return out.join("");
}

// ---------------------------------------------------------------------------
// HTML → Markdown
// ---------------------------------------------------------------------------

function escapeInline(text: string): string {
  // Only escape characters that would change meaning on reload.
  return text.replace(/([*_`])/g, "\\$1");
}

function inlineToMd(el: Node): string {
  let out = "";
  el.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      out += escapeInline(child.textContent ?? "");
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const node = child as Element;
    switch (node.nodeName) {
    case "STRONG":
    case "B": {
      const inner = inlineToMd(node);
      if (inner) out += `**${inner}**`;
      break;
    }
    case "EM":
    case "I": {
      const inner = inlineToMd(node);
      if (inner) out += `*${inner}*`;
      break;
    }
    case "CODE":
      out += "`" + (node.textContent ?? "") + "`";
      break;
    case "A": {
      const inner = inlineToMd(node);
      if (inner)
        out += `[${inner}](${node.getAttribute("href") ?? ""})`;
      break;
    }
    case "BR":
      out += "\n";
      break;
    case "SPAN": {
      const cls = node.getAttribute("class") ?? "";
      // A tracked deletion never reaches the body; a proposed insertion
      // unwraps to plain text (the sidecar re-applies the marks on load).
      if (cls.includes("pm-track-delete")) break;
      out += inlineToMd(node);
      break;
    }
    default:
      out += inlineToMd(node);
    }
  });
  return out;
}

/**
 * A block whose surviving markdown is empty because its only content is
 * tracked deletions: htmlToMd drops it from the body, and the sidecar
 * re-creates it on the next load (lib/track.ts keeps this in lockstep —
 * `blockTag` mirrors exactly which blocks drop here).
 */
function deleteOnly(el: Element, inner: string): boolean {
  return inner === "" && el.querySelector(".pm-track-delete") !== null;
}

function blockToMd(el: Element): string {
  switch (el.nodeName) {
    case "H1":
    case "H2":
    case "H3":
    case "H4":
    case "H5":
    case "H6": {
      const level = Number(el.nodeName[1]);
      const inner = inlineToMd(el);
      if (deleteOnly(el, inner)) return "";
      return `${"#".repeat(level)} ${inner}\n\n`;
    }
    case "UL": {
      const items: string[] = [];
      Array.from(el.children).forEach((li) => {
        const text = inlineToMd(li);
        if (!deleteOnly(li, text)) items.push(`- ${text}`);
      });
      if (items.length === 0) return "";
      return items.join("\n") + "\n\n";
    }
    case "OL": {
      const items: string[] = [];
      Array.from(el.children).forEach((li) => {
        const text = inlineToMd(li);
        if (!deleteOnly(li, text)) items.push(text);
      });
      if (items.length === 0) return "";
      return items.map((text, index) => `${index + 1}. ${text}`).join("\n") + "\n\n";
    }
    case "BLOCKQUOTE":
      return (
        inlineToMd(el)
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n") + "\n\n"
      );
    case "HR":
      return "* * *\n\n";
    default: {
      const inner = inlineToMd(el);
      if (deleteOnly(el, inner)) return "";
      return `${inner}\n\n`;
    }
  }
}

export function htmlToMd(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let out = "";
  doc.body.childNodes.forEach((child) => {
    if (child.nodeType === Node.ELEMENT_NODE) {
      out += blockToMd(child as Element);
    }
  });
  return out.replace(/\n{3,}/g, "\n\n").trimEnd();
}

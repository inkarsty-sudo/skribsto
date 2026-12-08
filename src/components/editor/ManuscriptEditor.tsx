import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { ScanText, ShieldCheck, Sparkles, Users } from "lucide-react";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { htmlToMd, mdToHtml } from "../../lib/markdownIO";
import { useI18n } from "../../lib/i18n";
import { aiTransform, cancelChatStream, continueWriting, formatTauriError } from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useEditorStore } from "../../stores/editorStore";
import { useCodex } from "../../stores/codexStore";
import { useUI } from "../../stores/uiStore";
import { useAiStore } from "../../stores/aiStore";
import { useAuditStore, type AuditHit } from "../../stores/auditStore";
import { useBoardStore } from "../../stores/boardStore";
import type { BoardHit } from "../../types";
import { useContinuityStore } from "../../stores/continuityStore";
import { snapshotBeforeAiEdit } from "../../stores/snapshotStore";
import { focusModePlugin } from "./focusPlugin";
import { codexMentionsPlugin, refreshCodexIndex } from "./codexDecoration";
import { spellcheckPlugin } from "./spellDecoration";
import { TrackMark, trackPlugin } from "./trackExtension";
import { acceptedText, writeTrackSidecar } from "../../lib/track";
import { useTrackStore } from "../../stores/trackStore";
import { clearEditorFlusher, setEditorFlusher } from "../../lib/editorFlush";
import { SpellPopover } from "./SpellPopover";
import { FindBar } from "./FindBar";
import { findExtension } from "./findExtension";
import { bookmarkExtension } from "./bookmarkExtension";
import {
  blockPreview,
  bookmarkAt,
  resolveBookmark,
} from "../../lib/bookmarks";
import { useSpellStore } from "../../stores/spellStore";
import {
  createProseExtension,
  extractPlain,
  type AuditMark,
  type ProseDecorationHandle,
} from "./proseDecoration";
import {
  createGhostExtension,
  getGhost,
  hasGhost,
  setGhost,
} from "./ghostPlugin";
import { AiBubbleMenu } from "./AiBubbleMenu";
import { TransformCard, type TransformUi } from "./TransformCard";
import {
  registerView,
  setActiveDoc,
  unregisterView,
} from "./viewRegistry";
import { useDetectorStore } from "../../stores/detectorStore";
import { CodexHoverCard } from "../codex/CodexHoverCard";
import type { AiChunk, TransformAction } from "../../types";

const NO_FINDINGS: never[] = [];
const NO_HITS: AuditHit[] = [];
const NO_BOARD_HITS: BoardHit[] = [];

/** Rewrites are bounded so the diff table and the API stay sane. */
const MAX_TRANSFORM_CHARS = 4000;

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The position just after the text block that contains `pos` (walking up
 * from the caret, so list items and blockquotes resolve too). Null when
 * the position sits outside any text block.
 */
function blockStop(doc: PMNode, pos: number): number | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.isTextblock) {
      return $pos.before(depth) + node.nodeSize;
    }
  }
  return null;
}

/**
 * Take the tail of `text` without ever splitting a UTF-16 surrogate pair —
 * a lone surrogate crossing the IPC boundary would fail Rust's UTF-8 check.
 */
function safeTail(text: string, max: number): string {
  const tail = text.slice(-max);
  const lead = tail.charCodeAt(0);
  if (lead >= 0xd800 && lead <= 0xdbff) return tail.slice(1);
  return tail;
}

function auditTitle(hit: AuditHit): string {
  const { finding } = hit;
  const head = `${finding.category} — ${finding.explanation}`;
  return finding.suggestions.length > 0
    ? `${head}\nTry: ${finding.suggestions.join(" · ")}`
    : head;
}

/** Hover title for a board mark: which editor spoke, and why. */
function boardTitle(hit: BoardHit, members: { id: string; name: string }[]): string {
  const { editor, finding } = hit.finding;
  const seat = members.find((member) => member.id === editor)?.name ?? editor;
  const head = `${seat} · ${finding.category} — ${finding.explanation}`;
  return finding.suggestions.length > 0
    ? `${head}\nTry: ${finding.suggestions.join(" · ")}`
    : head;
}

/** Ghost-text run bookkeeping (module type, component-held ref). */
interface GhostRun {
  pos: number;
  requestId: string;
  buf: string;
  raf: number;
  started: boolean;
}

interface TransformRun {
  requestId: string;
  buf: string;
  raf: number;
}

interface Props {
  documentId: string;
  /** Markdown body as stored on disk. */
  body: string;
  /** The scrollable page container, used by typewriter mode. */
  scrollParent: React.RefObject<HTMLDivElement>;
}

const AUTOSAVE_MS = 900;
const CENTER_COOLDOWN_MS = 180;

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Characters excluding whitespace — the number writers mean by "length". */
function countChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function parseAliases(aliasesJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(aliasesJson);
    if (Array.isArray(parsed)) {
      return parsed.filter((alias): alias is string => typeof alias === "string");
    }
  } catch {
    /* malformed aliases are ignored, not fatal */
  }
  return [];
}

interface HoverState {
  id: string;
  x: number;
  y: number;
}

/**
 * The manuscript surface: TipTap over the stored Markdown, autosaved to the
 * disk-first pipeline (file first, index second) with a 900 ms debounce.
 * Codex mentions are underlined live; hovering one opens the quick-look card.
 */
export function ManuscriptEditor({ documentId, body, scrollParent }: Props) {
  const { t } = useI18n();
  const saveContent = useProject((s) => s.saveContent);
  const markDirty = useEditorStore((s) => s.markDirty);
  const markSaving = useEditorStore((s) => s.markSaving);
  const markSaved = useEditorStore((s) => s.markSaved);
  const markIdle = useEditorStore((s) => s.markIdle);
  const setLiveCounts = useEditorStore((s) => s.setLiveCounts);
  // Scrivenings/split mount several editors; only the active one owns the
  // Find bar (and the shared z-50 overlay slot).
  const activeDocId = useEditorStore((s) => s.activeDocId);
  const focus = useUI((s) => s.focus);
  const typewriter = useUI((s) => s.typewriter);
  const entries = useCodex((s) => s.entries);
  const highlight = useCodex((s) => s.highlight);
  const decorationsOn = useDetectorStore((s) => s.decorationsOn);
  const detectorFindings = useDetectorStore((s) =>
    s.docId === documentId ? s.findings : NO_FINDINGS,
  );
  // One detector extension per editor instance, so split/scrivenings views
  // never share decoration state.
  const [prose] = useState<ProseDecorationHandle>(() => createProseExtension());
  const [ghostExt] = useState(() => createGhostExtension());

  const timerRef = useRef<number | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const typewriterRef = useRef(typewriter);
  const lastCenterRef = useRef(0);
  const [hover, setHover] = useState<HoverState | null>(null);
  typewriterRef.current = typewriter;

  // --- AI tools: bubble-menu transforms, ghost continuation, audit --------
  const [transform, setTransform] = useState<TransformUi | null>(null);
  const transformRunRef = useRef<TransformRun | null>(null);
  const ghostRunRef = useRef<GhostRun | null>(null);
  const [ghostActive, setGhostActive] = useState(false);
  const [ghostStreaming, setGhostStreaming] = useState(false);
  const auditHits = useAuditStore((s) => (s.docId === documentId ? s.hits : NO_HITS));
  const auditRunning = useAuditStore((s) => s.running);
  const boardHits = useBoardStore((s) =>
    s.docId === documentId ? s.hits : NO_BOARD_HITS,
  );
  const boardRunning = useBoardStore((s) => s.running);
  const boardMembers = useBoardStore((s) => s.members);
  const continuityCount = useContinuityStore((s) =>
    s.docId === documentId ? s.hits.length : 0,
  );
  const continuityRunning = useContinuityStore((s) => s.running);

  const auditMarks = useMemo<AuditMark[]>(
    () =>
      auditHits.flatMap((hit) =>
        hit.spans.map((span) => ({
          start: span.start,
          end: span.end,
          text: span.text,
          severity:
            hit.finding.severity === "high" || hit.finding.severity === "medium"
              ? hit.finding.severity
              : ("low" as const),
          category: hit.finding.category,
          title: auditTitle(hit),
        })),
      ),
    [auditHits],
  );

  /** Board notes underline like audit marks, tagged with the editor. */
  const boardMarks = useMemo<AuditMark[]>(
    () =>
      boardHits.flatMap((hit) =>
        hit.spans.map((span) => ({
          start: span.start,
          end: span.end,
          text: span.text,
          severity:
            hit.finding.finding.severity === "high" ||
            hit.finding.finding.severity === "medium"
              ? hit.finding.finding.severity
              : ("low" as const),
          category: hit.finding.finding.category,
          title: boardTitle(hit, boardMembers),
        })),
      ),
    [boardHits, boardMembers],
  );

  /** Bubble-menu action: stream a rewrite of the selection into the card. */
  const runTransform = useCallback((action: TransformAction) => {
    const live = editorRef.current;
    if (!live || transformRunRef.current || ghostRunRef.current) return;
    const root = useProject.getState().current?.root;
    if (!root) return;
    const { from, to, empty } = live.state.selection;
    if (empty || from === to) return;
    const original = live.state.doc.textBetween(from, to);
    if (!original.trim()) return;
    if (original.length > MAX_TRANSFORM_CHARS) {
      useUI
        .getState()
        .toast("error", "Select less than 4,000 characters to rewrite.");
      return;
    }
    // One paragraph at a time: the diff, the replace, and the staleness
    // check all assume the selection never crosses a block boundary.
    const stopFrom = blockStop(live.state.doc, from);
    const stopTo = blockStop(live.state.doc, to);
    if (stopFrom === null || stopFrom !== stopTo) {
      useUI
        .getState()
        .toast("error", "Keep the selection inside a single paragraph.");
      return;
    }

    const requestId = newRequestId();
    const run: TransformRun = { requestId, buf: "", raf: 0 };
    transformRunRef.current = run;
    setTransform({
      action,
      phase: "streaming",
      original,
      from,
      to,
      streamed: "",
      result: null,
      error: null,
      requestId,
    });

    const flush = () => {
      run.raf = 0;
      setTransform((prev) =>
        prev && prev.requestId === requestId
          ? { ...prev, streamed: run.buf }
          : prev,
      );
    };
    const onChunk = (chunk: AiChunk) => {
      if (chunk.kind !== "delta") return;
      run.buf += chunk.text;
      if (!run.raf) run.raf = window.requestAnimationFrame(flush);
    };
    void aiTransform({
      root,
      profileId: useAiStore.getState().activeProfileId,
      action,
      selection: original,
      requestId,
      onChunk,
    })
      .then((result) => {
        if (run.raf) {
          window.cancelAnimationFrame(run.raf);
          run.raf = 0;
        }
        transformRunRef.current = null;
        setTransform((prev) =>
          prev && prev.requestId === requestId
            ? { ...prev, phase: "review", streamed: run.buf, result }
            : prev,
        );
      })
      .catch((err) => {
        if (run.raf) {
          window.cancelAnimationFrame(run.raf);
          run.raf = 0;
        }
        transformRunRef.current = null;
        const message = formatTauriError(err);
        // A cancelled rewrite is the author changing their mind.
        if (/cancel/i.test(message)) {
          setTransform(null);
          return;
        }
        setTransform((prev) =>
          prev && prev.requestId === requestId
            ? { ...prev, phase: "error", error: message }
            : prev,
        );
      });
  }, []);

  const acceptTransform = useCallback(() => {
    const live = editorRef.current;
    const t = transform;
    if (!live || !t || t.phase !== "review" || t.result === null) return;
    // The range was captured when the rewrite began. If the prose moved
    // underneath it, refuse rather than overwrite fresh work.
    if (live.state.doc.textBetween(t.from, t.to) !== t.original) {
      useUI
        .getState()
        .toast("error", "The passage changed while the rewrite was in flight — nothing was replaced.");
      setTransform(null);
      return;
    }
    const paragraphs = t.result
      .split(/\n{2,}/)
      .map((p) => p.trim().replace(/\s*\n\s*/g, " "))
      .filter(Boolean);
    const content =
      paragraphs.length > 1
        ? paragraphs.map((p) => ({
            type: "paragraph",
            content: [{ type: "text", text: p }],
          }))
        : t.result;
    // Safety net: the prose the model touched stays recoverable.
    const root = useProject.getState().current?.root;
    if (root) snapshotBeforeAiEdit(root, documentId, `before ${t.action}`);
    live.chain().focus().insertContentAt({ from: t.from, to: t.to }, content).run();
    setTransform(null);
  }, [transform]);

  const rejectTransform = useCallback(() => setTransform(null), []);

  const cancelTransform = useCallback(() => {
    const run = transformRunRef.current;
    if (run) void cancelChatStream(run.requestId);
    transformRunRef.current = null;
    setTransform(null);
  }, []);

  /** Ghost continuation: the model writes on under the caret; Tab accepts. */
  const startContinue = useCallback(() => {
    const live = editorRef.current;
    if (!live || ghostRunRef.current || transformRunRef.current) return;
    const root = useProject.getState().current?.root;
    if (!root) return;
    const { $from, empty } = live.state.selection;
    if (!empty) {
      useUI
        .getState()
        .toast("error", "Deselect first — the continuation picks up from the caret.");
      return;
    }
    if ($from.parent.type.spec.code || $from.depth > 1) {
      useUI
        .getState()
        .toast("error", "Move the caret into plain prose to continue.");
      return;
    }
    const preceding = live.state.doc.textBetween(0, $from.pos, "", "\n\n");
    if (!preceding.trim()) {
      useUI
        .getState()
        .toast("error", "Write a few lines first — there is nothing to continue from.");
      return;
    }

    const pos = blockStop(live.state.doc, $from.pos);
    if (pos === null) {
      useUI
        .getState()
        .toast("error", "Move the caret into plain prose to continue.");
      return;
    }
    const requestId = newRequestId();
    const run: GhostRun = { pos, requestId, buf: "", raf: 0, started: false };
    ghostRunRef.current = run;
    setGhostStreaming(true);
    setGhostActive(true);

    const flush = () => {
      run.raf = 0;
      const view = editorRef.current?.view;
      if (!view) return;
      if (run.started && !hasGhost(view.state)) {
        // The author edited while the model was writing: drop the suggestion
        // and stop spending tokens on it.
        if (ghostRunRef.current === run) ghostRunRef.current = null;
        setGhostActive(false);
        setGhostStreaming(false);
        void cancelChatStream(requestId);
        return;
      }
      run.started = true;
      setGhost(view, run.buf, pos);
    };
    const onChunk = (chunk: AiChunk) => {
      if (chunk.kind !== "delta") return;
      run.buf += chunk.text;
      if (!run.raf) run.raf = window.requestAnimationFrame(flush);
    };
    void continueWriting({
      root,
      profileId: useAiStore.getState().activeProfileId,
      preceding: safeTail(preceding, 2400),
      requestId,
      onChunk,
    })
      .then((text) => {
        if (run.raf) {
          window.cancelAnimationFrame(run.raf);
          run.raf = 0;
        }
        if (ghostRunRef.current !== run) return; // Superseded or cancelled.
        ghostRunRef.current = null;
        setGhostStreaming(false);
        const view = editorRef.current?.view;
        if (!view || !text.trim()) {
          setGhostActive(false);
          if (view) setGhost(view, "", null);
          return;
        }
        // The author edited between the last flush and this resolve: the
        // anchor is stale, so the suggestion is dropped instead.
        if (run.started && !hasGhost(view.state)) {
          setGhostActive(false);
          return;
        }
        setGhost(view, text, run.pos);
      })
      .catch((err) => {
        if (run.raf) {
          window.cancelAnimationFrame(run.raf);
          run.raf = 0;
        }
        if (ghostRunRef.current !== run) return;
        ghostRunRef.current = null;
        setGhostStreaming(false);
        setGhostActive(false);
        const view = editorRef.current?.view;
        if (view) setGhost(view, "", null);
        const message = formatTauriError(err);
        if (!/cancel/i.test(message)) useUI.getState().toast("error", message);
      });
  }, []);

  const acceptGhost = useCallback(() => {
    const live = editorRef.current;
    if (!live) return;
    const ghost = getGhost(live.view.state);
    if (!ghost || !ghost.text || ghost.pos === null) return;
    if (ghostRunRef.current) {
      void cancelChatStream(ghostRunRef.current.requestId);
      ghostRunRef.current = null;
      setGhostStreaming(false);
    }
    const paragraphs = ghost.text
      .split(/\n{2,}/)
      .map((p) => p.trim().replace(/\s*\n\s*/g, " "))
      .filter(Boolean);
    if (paragraphs.length === 0) {
      setGhost(live.view, "", null);
      setGhostActive(false);
      return;
    }
    const content = paragraphs.map((p) => ({
      type: "paragraph",
      content: [{ type: "text", text: p }],
    }));
    // The doc change from the insert clears the ghost plugin state itself.
    const added = paragraphs.reduce((acc, p) => acc + p.length + 2, 0);
    live.chain().focus().insertContentAt(ghost.pos, content).run();
    live
      .commands.setTextSelection(
        Math.min(ghost.pos + added, live.state.doc.content.size),
      );
    setGhostActive(false);
  }, []);

  const dismissGhost = useCallback(() => {
    const live = editorRef.current;
    if (!live) return;
    if (ghostRunRef.current) {
      void cancelChatStream(ghostRunRef.current.requestId);
      ghostRunRef.current = null;
    }
    setGhost(live.view, "", null);
    setGhostActive(false);
    setGhostStreaming(false);
  }, []);

  /** Tier 2 audit over the whole open page. */
  const runAudit = useCallback(() => {
    const live = editorRef.current;
    if (!live) return;
    const root = useProject.getState().current?.root;
    if (!root) return;
    const { text } = extractPlain(live.view.state.doc);
    void useAuditStore.getState().run(root, documentId, text);
  }, [documentId]);

  /** Convene the editorial board over the whole open page. */
  const runBoard = useCallback(() => {
    const live = editorRef.current;
    if (!live) return;
    const root = useProject.getState().current?.root;
    if (!root) return;
    const { text } = extractPlain(live.view.state.doc);
    void useBoardStore.getState().run(root, documentId, text);
  }, [documentId]);

  /** Continuity guardian: the open page against the Story Bible. */
  const runContinuity = useCallback(() => {
    const live = editorRef.current;
    if (!live) return;
    const root = useProject.getState().current?.root;
    if (!root) return;
    const { text } = extractPlain(live.view.state.doc);
    void useContinuityStore.getState().run(root, documentId, text);
  }, [documentId]);

  const flush = useCallback(
    (editor: Editor, id: string) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      markSaving();
      // Redlines live outside the markdown body: snapshot the sidecar
      // (block/offset anchors) alongside the accepted-view save.
      writeTrackSidecar(id, editor.state.doc);
      // Returns the save so stores can await a pending autosave before they
      // rewrite the file from behind the editor's back (branch switch, restore).
      return saveContent(id, htmlToMd(editor.getHTML()), { silent: true }).then(
        (ok) => (ok ? markSaved() : markIdle()),
      );
    },
    [saveContent, markSaving, markSaved, markIdle],
  );

  const editor = useEditor(
    {
      extensions: [
        StarterKit,
        Placeholder.configure({ placeholder: "Begin…" }),
        focusModePlugin,
        codexMentionsPlugin,
        prose.extension,
        // Spellcheck: the wavy underline + suggestions popover, bound to
        // this document (per-doc "ignore here" list + issue list).
        spellcheckPlugin(documentId),
        // Tracked changes: redline marks + the sidecar re-apply on open.
        TrackMark,
        trackPlugin(documentId),
        // Find & replace (item 97): query state + match decorations.
        findExtension,
        // Paragraph bookmark markers (item 102).
        bookmarkExtension,
        ghostExt,
      ],
      content: mdToHtml(body),
      editorProps: {
        attributes: { class: "manuscript", spellcheck: "true" },
      },
      onCreate: ({ editor: live }) => {
        // Seed the counters so a freshly opened page never shows the
        // previous document's numbers before the first keystroke. The
        // accepted view: tracked deletions are not (yet) text.
        const text = acceptedText(live.state.doc);
        setLiveCounts(countWords(text), countChars(text));
      },
      onUpdate: ({ editor: live }) => {
        markDirty();
        const text = acceptedText(live.state.doc);
        setLiveCounts(countWords(text), countChars(text));
        useTrackStore.getState().bump();
        // Tier 1 detector: debounced (300 ms) inside the store; the text is
        // pulled lazily so typing costs nothing but a timer reset.
        useDetectorStore
          .getState()
          .schedule(documentId, () => extractPlain(live.state.doc).text);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => flush(live, documentId), AUTOSAVE_MS);
      },
      onFocus: () => {
        setActiveDoc(documentId);
        useEditorStore.getState().setActiveDocId(documentId);
      },
      onSelectionUpdate: ({ editor: live }) => {
        if (!typewriterRef.current) return;
        const now = Date.now();
        if (now - lastCenterRef.current < CENTER_COOLDOWN_MS) return;
        lastCenterRef.current = now;
        centerLine(live.view, scrollParent);
      },
    },
    [documentId],
  );

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // A suggestions popover opened on the previous document must never
  // replace text in this one — its positions belong to another page.
  useEffect(() => {
    useSpellStore.getState().closePopover();
  }, [documentId]);

  // Load this project's spellcheck settings (enabled, language, ignores)
  // once per project; the store fetches the dictionary it names.
  const spellRoot = useProject((s) => s.current?.root ?? null);
  useEffect(() => {
    if (spellRoot) void useSpellStore.getState().load(spellRoot);
  }, [spellRoot]);
  // Track-changes recording flag (persisted setting, project-wide).
  useEffect(() => {
    if (spellRoot) void useTrackStore.getState().load(spellRoot);
  }, [spellRoot]);

  // Paragraph bookmarks (item 102): mirror this document's marks into the
  // decoration plugin, and carry out any jump the jump list requested.
  const bookmarks = useProject((s) => s.bookmarks);
  const bookmarkJump = useUI((s) => s.bookmarkJump);
  useEffect(() => {
    if (!editor) return;
    const marks = bookmarks
      .filter((b) => b.docId === documentId)
      .map((b) => ({ paraIndex: b.paraIndex, preview: b.preview }));
    editor.commands.setBookmarkMarks(marks);
  }, [editor, bookmarks, documentId]);

  useEffect(() => {
    if (!editor || !bookmarkJump || bookmarkJump.docId !== documentId) return;
    const blocks: string[] = [];
    editor.state.doc.forEach((node) => blocks.push(node.textContent));
    const index = resolveBookmark(blocks, bookmarkJump);
    if (index !== null) {
      let pos = 0;
      for (let i = 0; i < index; i++) pos += editor.state.doc.child(i).nodeSize;
      editor.view.dispatch(
        editor.state.tr
          .setSelection(TextSelection.near(editor.state.doc.resolve(pos + 1)))
          .scrollIntoView(),
      );
      editor.view.focus();
    }
    useUI.getState().setBookmarkJump(null);
  }, [bookmarkJump, editor, documentId]);

  // Register this editor for detector jumps, run the first analysis of the
  // page, and clean up when we leave (only our own findings and audit).
  useEffect(() => {
    if (!editor) return;
    const view = editor.view;
    registerView(documentId, view);
    useEditorStore.getState().setActiveDocId(documentId);
    useDetectorStore
      .getState()
      .schedule(documentId, () => extractPlain(view.state.doc).text);
    return () => {
      unregisterView(documentId, view);
      useDetectorStore.getState().clearFor(documentId);
      useAuditStore.getState().clearFor(documentId);
      useContinuityStore.getState().clearFor(documentId);
      useBoardStore.getState().clearFor(documentId);
    };
  }, [editor, documentId]);

  // Cancel any in-flight AI stream when the page is left mid-request.
  useEffect(() => {
    return () => {
      const t = transformRunRef.current;
      const g = ghostRunRef.current;
      if (t) void cancelChatStream(t.requestId);
      if (g) void cancelChatStream(g.requestId);
    };
  }, []);

  // Push detector findings and audit/board marks into this editor's decorations.
  useEffect(() => {
    if (!editor) return;
    prose.refresh(
      decorationsOn ? detectorFindings : NO_FINDINGS,
      decorationsOn ? [...auditMarks, ...boardMarks] : [],
    );
    editor.view.dispatch(editor.state.tr);
  }, [editor, prose, decorationsOn, detectorFindings, auditMarks, boardMarks]);

  // Keep the mention index in sync with the Story Bible, then nudge the
  // editor so decorations rebuild even without a document change.
  useEffect(() => {
    const items = (entries ?? [])
      .filter(() => highlight)
      .map((entry) => ({
        id: entry.id,
        terms: [entry.name, ...parseAliases(entry.aliasesJson)].map((term) =>
          term.toLowerCase(),
        ),
      }));
    refreshCodexIndex(items);
    if (editor) editor.view.dispatch(editor.state.tr);
  }, [entries, highlight, editor]);

  // Flush unsaved prose when leaving a page (or unmounting the editor).
  useEffect(() => {
    return () => {
      const live = editorRef.current;
      if (live && timerRef.current !== null) void flush(live, documentId);
    };
  }, [documentId, flush]);

  // Let stores that rewrite the file behind our back (branch switch, snapshot
  // restore) land the debounced autosave first, so the unmount flush below
  // can never write pre-switch text over the new content.
  useEffect(() => {
    setEditorFlusher(documentId, () => {
      const live = editorRef.current;
      if (live && timerRef.current !== null) return flush(live, documentId);
      return Promise.resolve();
    });
    return () => clearEditorFlusher(documentId);
  }, [documentId, flush]);

  // Ctrl/Cmd+S is dispatched by the global ShortcutListener (rebindable).
  // Cmd/Ctrl+K asks for a continuation; while a ghost is on the page, Tab
  // accepts it and Escape dismisses it — those stay editor-local.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "k") {
        event.preventDefault();
        startContinue();
        return;
      }
      if (event.key === "Escape" && (ghostActive || ghostStreaming)) {
        event.preventDefault();
        dismissGhost();
        return;
      }
      if (
        event.key === "Tab" &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        ghostActive &&
        !ghostStreaming
      ) {
        event.preventDefault();
        acceptGhost();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    documentId,
    startContinue,
    dismissGhost,
    acceptGhost,
    ghostActive,
    ghostStreaming,
  ]);

  if (!editor) {
    return <p className="text-sm text-faint">{t("editor.settingPage")}</p>;
  }

  const hoveredEntry = hover
    ? (entries ?? []).find((entry) => entry.id === hover.id) ?? null
    : null;

  const openEntry = (id: string) => {
    setHover(null);
    useCodex.getState().select(id);
    useUI.getState().setViewMode("codex");
  };

  return (
    <div
      className={"relative " + (focus ? "pm-focus" : "")}
      onMouseOver={(event) => {
        const target = (event.target as HTMLElement).closest?.(
          "[data-codex-id]",
        ) as HTMLElement | null;
        if (target?.dataset.codexId) {
          setHover({
            id: target.dataset.codexId,
            x: event.clientX + 14,
            y: event.clientY + 18,
          });
        } else {
          setHover(null);
        }
      }}
      onClick={(event) => {
        const target = (event.target as HTMLElement).closest?.(
          "[data-codex-id]",
        ) as HTMLElement | null;
        if (target?.dataset.codexId) {
          event.preventDefault();
          openEntry(target.dataset.codexId);
          return;
        }
        // Item 102 — alt+click toggles a bookmark on the top-level block
        // under the pointer. (Shift+click stays the range-selection
        // gesture ProseMirror gives every editor; the roadmap's
        // shift-click would have stolen it.)
        if (event.altKey && editor) {
          event.preventDefault();
          const hit = editor.view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });
          if (hit === null) return;
          const doc = editor.view.state.doc;
          let index = -1;
          let offset = 0;
          for (let i = 0; i < doc.childCount; i++) {
            const size = doc.child(i).nodeSize;
            if (hit.pos < offset + size) {
              index = i;
              break;
            }
            offset += size;
          }
          if (index < 0) return;
          const blocks: string[] = [];
          doc.forEach((node) => blocks.push(node.textContent));
          const existing = bookmarkAt(
            blocks,
            bookmarks,
            documentId,
            index,
          );
          const preview = existing?.preview ?? blockPreview(blocks[index]);
          const key = existing?.paraIndex ?? index;
          void useProject
            .getState()
            .toggleBookmark(documentId, key, preview);
        }
      }}
    >
      {!focus && (
        <div className="mb-2 flex items-center justify-end gap-0.5">
          <button
            type="button"
            className="btn-icon !h-6 !w-6 text-faint hover:text-accent disabled:opacity-50"
            onClick={() => startContinue()}
            disabled={ghostStreaming || transform !== null}
            title={
              ghostStreaming ? t("editor.writing") : t("editor.continueTip")
            }
            aria-label={t("editor.continueLabel")}
          >
            <Sparkles
              size={13}
              strokeWidth={1.75}
              className={ghostStreaming ? "animate-pulse" : ""}
              aria-hidden
            />
          </button>
          <button
            type="button"
            className="btn-icon relative !h-6 !w-6 text-faint hover:text-accent disabled:opacity-50"
            onClick={runAudit}
            disabled={auditRunning}
            title={auditRunning ? t("editor.auditing") : t("editor.auditTip")}
            aria-label={t("editor.audit")}
          >
            <ScanText
              size={13}
              strokeWidth={1.75}
              className={auditRunning ? "animate-pulse" : ""}
              aria-hidden
            />
            {!auditRunning && auditHits.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-accent text-[7px] font-bold text-accent-fg">
                {auditHits.length > 9 ? "9+" : auditHits.length}
              </span>
            )}
          </button>
          <button
            type="button"
            className="btn-icon relative !h-6 !w-6 text-faint hover:text-accent disabled:opacity-50"
            onClick={runBoard}
            disabled={boardRunning}
            title={boardRunning ? t("editor.boarding") : t("editor.boardTip")}
            aria-label={t("editor.board")}
          >
            <Users
              size={13}
              strokeWidth={1.75}
              className={boardRunning ? "animate-pulse" : ""}
              aria-hidden
            />
            {!boardRunning && boardHits.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-accent text-[7px] font-bold text-accent-fg">
                {boardHits.length > 9 ? "9+" : boardHits.length}
              </span>
            )}
          </button>
          <button
            type="button"
            className="btn-icon relative !h-6 !w-6 text-faint hover:text-accent disabled:opacity-50"
            onClick={runContinuity}
            disabled={continuityRunning}
            title={
              continuityRunning
                ? t("editor.guardianRunning")
                : t("editor.guardianTip")
            }
            aria-label={t("editor.guardian")}
          >
            <ShieldCheck
              size={13}
              strokeWidth={1.75}
              className={continuityRunning ? "animate-pulse" : ""}
              aria-hidden
            />
            {!continuityRunning && continuityCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-accent text-[7px] font-bold text-accent-fg">
                {continuityCount > 9 ? "9+" : continuityCount}
              </span>
            )}
          </button>
        </div>
      )}

      <EditorContent editor={editor} />

      <SpellPopover editor={editor} />

      {activeDocId === documentId && <FindBar editor={editor} />}

      <AiBubbleMenu
        editor={editor}
        busy={transform !== null || ghostStreaming}
        onAction={(action) => runTransform(action)}
      />

      {transform && (
        <TransformCard
          transform={transform}
          onAccept={acceptTransform}
          onReject={rejectTransform}
          onCancel={cancelTransform}
        />
      )}

      {hover && hoveredEntry && (
        <CodexHoverCard
          entry={hoveredEntry}
          x={hover.x}
          y={hover.y}
          onOpen={openEntry}
        />
      )}
    </div>
  );
}

function centerLine(
  view: EditorView,
  container: React.RefObject<HTMLDivElement>,
): void {
  const parent = container.current;
  if (!parent) return;
  const coords = view.coordsAtPos(view.state.selection.$from.pos);
  if (!coords) return;
  const parentRect = parent.getBoundingClientRect();
  const target =
    parent.scrollTop + (coords.top - parentRect.top) - parent.clientHeight / 2;
  parent.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
}

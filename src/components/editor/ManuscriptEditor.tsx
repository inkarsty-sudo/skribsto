import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import type { EditorView } from "@tiptap/pm/view";
import { htmlToMd, mdToHtml } from "../../lib/markdownIO";
import { useProject } from "../../stores/projectStore";
import { useEditorStore } from "../../stores/editorStore";
import { useCodex } from "../../stores/codexStore";
import { useUI } from "../../stores/uiStore";
import { focusModePlugin } from "./focusPlugin";
import { codexMentionsPlugin, refreshCodexIndex } from "./codexDecoration";
import {
  createProseExtension,
  extractPlain,
  type ProseDecorationHandle,
} from "./proseDecoration";
import { registerView, unregisterView } from "./viewRegistry";
import { useDetectorStore } from "../../stores/detectorStore";
import { CodexHoverCard } from "../codex/CodexHoverCard";

const NO_FINDINGS: never[] = [];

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
  const saveContent = useProject((s) => s.saveContent);
  const markDirty = useEditorStore((s) => s.markDirty);
  const markSaving = useEditorStore((s) => s.markSaving);
  const markSaved = useEditorStore((s) => s.markSaved);
  const markIdle = useEditorStore((s) => s.markIdle);
  const setLiveWords = useEditorStore((s) => s.setLiveWords);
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

  const timerRef = useRef<number | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const typewriterRef = useRef(typewriter);
  const lastCenterRef = useRef(0);
  const [hover, setHover] = useState<HoverState | null>(null);
  typewriterRef.current = typewriter;

  const flush = useCallback(
    (editor: Editor, id: string) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      markSaving();
      void saveContent(id, htmlToMd(editor.getHTML()), { silent: true }).then(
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
      ],
      content: mdToHtml(body),
      editorProps: {
        attributes: { class: "manuscript", spellcheck: "true" },
      },
      onUpdate: ({ editor: live }) => {
        markDirty();
        setLiveWords(
          countWords(live.state.doc.textBetween(0, live.state.doc.content.size, " ")),
        );
        // Tier 1 detector: debounced (300 ms) inside the store; the text is
        // pulled lazily so typing costs nothing but a timer reset.
        useDetectorStore
          .getState()
          .schedule(documentId, () => extractPlain(live.state.doc).text);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => flush(live, documentId), AUTOSAVE_MS);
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

  // Register this editor for detector jumps, run the first analysis of the
  // page, and clean up when we leave (only our own findings).
  useEffect(() => {
    if (!editor) return;
    const view = editor.view;
    registerView(documentId, view);
    useDetectorStore
      .getState()
      .schedule(documentId, () => extractPlain(view.state.doc).text);
    return () => {
      unregisterView(documentId, view);
      useDetectorStore.getState().clearFor(documentId);
    };
  }, [editor, documentId]);

  // Push detector findings into this editor's decorations.
  useEffect(() => {
    if (!editor) return;
    prose.refresh(decorationsOn ? detectorFindings : NO_FINDINGS);
    editor.view.dispatch(editor.state.tr);
  }, [editor, prose, decorationsOn, detectorFindings]);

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
      if (live && timerRef.current !== null) flush(live, documentId);
    };
  }, [documentId, flush]);

  // Ctrl/Cmd+S saves immediately.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        const live = editorRef.current;
        if (live) flush(live, documentId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [documentId, flush]);

  if (!editor) {
    return <p className="text-sm text-faint">Setting the page…</p>;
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
      className={focus ? "pm-focus" : undefined}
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
        }
      }}
    >
      <EditorContent editor={editor} />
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

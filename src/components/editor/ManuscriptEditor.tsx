import { useCallback, useEffect, useRef } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import type { EditorView } from "@tiptap/pm/view";
import { htmlToMd, mdToHtml } from "../../lib/markdownIO";
import { useProject } from "../../stores/projectStore";
import { useEditorStore } from "../../stores/editorStore";
import { useUI } from "../../stores/uiStore";
import { focusModePlugin } from "./focusPlugin";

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

/**
 * The manuscript surface: TipTap over the stored Markdown, autosaved to the
 * disk-first pipeline (file first, index second) with a 900 ms debounce.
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

  const timerRef = useRef<number | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const typewriterRef = useRef(typewriter);
  const lastCenterRef = useRef(0);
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
      extensions: [StarterKit, Placeholder.configure({ placeholder: "Begin…" }), focusModePlugin],
      content: mdToHtml(body),
      editorProps: {
        attributes: { class: "manuscript", spellcheck: "true" },
      },
      onUpdate: ({ editor: live }) => {
        markDirty();
        setLiveWords(
          countWords(live.state.doc.textBetween(0, live.state.doc.content.size, " ")),
        );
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

  return (
    <div className={focus ? "pm-focus" : undefined}>
      <EditorContent editor={editor} />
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

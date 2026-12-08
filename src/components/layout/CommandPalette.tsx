import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { comboFor, displayCombo } from "../../lib/shortcuts";
import { useI18n } from "../../lib/i18n";
import { getPluginCommands } from "../../lib/pluginHost";
import { usePluginStore } from "../../stores/pluginStore";
import { getActiveView } from "../editor/viewRegistry";
import { blockPreview, bookmarkAt } from "../../lib/bookmarks";

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: "do" | "pages";
  run: () => void;
}

/** Ctrl+K palette: acts, jumps to pages, and the quiet toggles. */
export function CommandPalette() {
  const { t } = useI18n();
  const open = useUI((s) => s.paletteOpen);
  const docsOnly = useUI((s) => s.paletteDocsOnly);
  const pluginsVersion = usePluginStore((s) => s.commandsVersion);
  const setOpen = useUI((s) => s.setPaletteOpen);
  const zen = useUI((s) => s.zen);
  const setZen = useUI((s) => s.setZen);
  const typewriter = useUI((s) => s.typewriter);
  const setTypewriter = useUI((s) => s.setTypewriter);
  const focusMode = useUI((s) => s.focus);
  const setFocus = useUI((s) => s.setFocus);
  const cycleTheme = useUI((s) => s.cycleTheme);
  const toggleRight = useUI((s) => s.toggleRight);

  const current = useProject((s) => s.current);
  const selectedId = useProject((s) => s.selectedId);
  const createDoc = useProject((s) => s.createDoc);
  const select = useProject((s) => s.select);
  const close = useProject((s) => s.close);
  const reindex = useProject((s) => s.reindex);
  const navPast = useProject((s) => s.navPast);
  const navFuture = useProject((s) => s.navFuture);
  const navBack = useProject((s) => s.navBack);
  const navForward = useProject((s) => s.navForward);

  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    if (!current) return [];
    const list: Command[] = [];
    const selected = current.nodes.find((n) => n.id === selectedId);
    const containerParent =
      selected && (selected.docType === "part" || selected.docType === "chapter")
        ? selected.id
        : (selected?.parentId ?? null);

    list.push(
      {
        id: "new-act",
        label: t("palette.newAct"),
        group: "do",
        run: () => void createDoc(containerParent, "part", t("palette.titleAct")),
      },
      {
        id: "new-chapter",
        label: t("palette.newChapter"),
        group: "do",
        run: () => void createDoc(containerParent, "chapter", t("palette.titleChapter")),
      },
      {
        id: "new-scene",
        label: t("palette.newScene"),
        group: "do",
        run: () => void createDoc(containerParent, "scene", t("palette.titleScene")),
      },
      {
        id: "new-note",
        label: t("palette.newNote"),
        group: "do",
        run: () => void createDoc(null, "research", t("palette.titleNote")),
      },
    );

    for (const node of current.nodes.filter((n) => !n.deletedAt)) {
      list.push({
        id: `jump-${node.id}`,
        label: node.title,
        hint: node.docType,
        group: "pages",
        run: () => void select(node.id),
      });
    }

    list.push(
      {
        id: "toggle-zen",
        label: zen ? t("palette.zenOff") : t("palette.zenOn"),
        hint: "F11",
        group: "do",
        run: () => setZen(!zen),
      },
      {
        id: "toggle-typewriter",
        label: typewriter ? t("palette.typewriterOff") : t("palette.typewriterOn"),
        group: "do",
        run: () => setTypewriter(!typewriter),
      },
      {
        id: "toggle-focus",
        label: focusMode ? t("palette.focusOff") : t("palette.focusOn"),
        group: "do",
        run: () => setFocus(!focusMode),
      },
      { id: "theme", label: t("palette.nextTheme"), group: "do", run: cycleTheme },
      // Item 101 — history steps only appear when they can act.
      ...(navPast.length > 0
        ? [
            {
              id: "nav-back",
              label: t("palette.navBack"),
              group: "do" as const,
              run: navBack,
            },
          ]
        : []),
      ...(navFuture.length > 0
        ? [
            {
              id: "nav-forward",
              label: t("palette.navForward"),
              group: "do" as const,
              run: navForward,
            },
          ]
        : []),
      {
        id: "inspector",
        label: t("palette.toggleInspector"),
        group: "do",
        run: toggleRight,
      },
      {
        id: "reindex",
        label: t("palette.reindex"),
        group: "do",
        run: () => void reindex(),
      },
      {
        id: "health",
        label: t("palette.health"),
        group: "do",
        run: () => useUI.getState().setHealthOpen(true),
      },
      { id: "shelf", label: t("palette.shelf"), group: "do", run: close },
      {
        id: "plugins",
        label: t("plugins.manage"),
        group: "do",
        run: () => useUI.getState().setPluginsOpen(true),
      },
      {
        id: "anthology",
        label: t("anthology.title"),
        group: "do",
        run: () => useUI.getState().setAnthologyOpen(true),
      },
      {
        id: "citations",
        label: t("citations.title"),
        group: "do",
        run: () => useUI.getState().setCitationsOpen(true),
      },
      {
        id: "inbox",
        label: t("inbox.title"),
        hint: displayCombo(comboFor("inbox")),
        group: "do",
        run: () => useUI.getState().setInboxOpen(true),
      },
      {
        id: "shortcuts",
        label: t("palette.shortcuts"),
        hint: displayCombo(comboFor("save")),
        group: "do",
        run: () => useUI.getState().setShortcutsOpen(true),
      },
      {
        id: "bookmarks",
        label: t("palette.bookmarks"),
        hint: displayCombo(comboFor("bookmarks")),
        group: "do",
        run: () => useUI.getState().setBookmarksOpen(true),
      },
      // Touch parity (Android): mod+F has no on-screen twin, so the
      // palette is how a phone reaches find & replace.
      {
        id: "find",
        label: t("palette.find"),
        hint: displayCombo(comboFor("find")),
        group: "do",
        run: () => useUI.getState().setFindOpen(true),
      },
      // Same story for alt+click bookmarks: toggle on the caret's block.
      {
        id: "toggle-bookmark",
        label: t("palette.toggleBookmark"),
        group: "do",
        run: () => {
          const view = getActiveView();
          const docId = useProject.getState().selectedId;
          if (!view || !docId) return;
          const doc = view.state.doc;
          const pos = view.state.selection.head;
          let index = -1;
          let offset = 0;
          for (let i = 0; i < doc.childCount; i++) {
            const size = doc.child(i).nodeSize;
            if (pos < offset + size) {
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
            useProject.getState().bookmarks,
            docId,
            index,
          );
          const preview = existing?.preview ?? blockPreview(blocks[index]);
          void useProject
            .getState()
            .toggleBookmark(docId, existing?.paraIndex ?? index, preview);
        },
      },
    );

    // Commands registered by enabled plugins (id'd by plugin so one
    // reload can't duplicate itself).
    for (const command of getPluginCommands()) {
      list.push({
        id: `plugin:${command.pluginId}:${command.id}`,
        label: command.label,
        hint: command.pluginId,
        group: "do",
        run: command.run,
      });
    }
    // Item 99 — go-to-document mode keeps only the page jumps.
    return docsOnly ? list.filter((command) => command.group === "pages") : list;
  }, [
    docsOnly,
    current,
    selectedId,
    zen,
    typewriter,
    focusMode,
    createDoc,
    select,
    setZen,
    setTypewriter,
    setFocus,
    cycleTheme,
    toggleRight,
    reindex,
    close,
    navPast,
    navFuture,
    navBack,
    navForward,
    t,
    pluginsVersion,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (command) =>
        command.label.toLowerCase().includes(q) ||
        (command.hint ?? "").toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  if (!open) return null;

  const runCommand = (command: Command) => {
    command.run();
    setOpen(false);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (index + 1) % Math.max(1, filtered.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(
        (index) => (index - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const command = filtered[active];
      if (command) runCommand(command);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  };

  let lastGroup: string | null = null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30"
      onMouseDown={() => setOpen(false)}
    >
      <div
        className="panel mx-auto mt-24 w-[min(560px,90vw)] overflow-hidden"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={
            docsOnly ? t("palette.gotoPlaceholder") : t("palette.placeholder")
          }
          aria-label={t("palette.aria")}
          className="w-full input-underline px-4 py-3 text-sm placeholder:text-faint focus:outline-none"
        />
        <ul className="max-h-80 overflow-y-auto p-1">
          {filtered.length === 0 && (
            <li className="px-3 py-4 font-serif text-sm italic text-faint">
              {t("palette.none")}
            </li>
          )}
          {filtered.map((command, index) => {
            const header =
              command.group !== lastGroup ? command.group : null;
            lastGroup = command.group;
            return (
              <li key={command.id}>
                {header && (
                  <p className="label-caps px-3 pb-1 pt-2">
                    {header === "do" ? t("palette.groupDo") : t("palette.groupPages")}
                  </p>
                )}
                <button
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => runCommand(command)}
                  className={`virt-row flex w-full items-baseline gap-2 rounded px-3 py-1.5 text-left text-sm ${
                    index === active ? "bg-layer-2 text-ink" : "text-muted"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{command.label}</span>
                  {command.hint && (
                    <span className="shrink-0 font-mono text-[10px] text-faint">
                      {command.hint}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

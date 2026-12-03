import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: "do" | "pages";
  run: () => void;
}

/** Ctrl+K palette: acts, jumps to pages, and the quiet toggles. */
export function CommandPalette() {
  const open = useUI((s) => s.paletteOpen);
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
        label: "New act / part",
        group: "do",
        run: () => void createDoc(containerParent, "part", "Act I"),
      },
      {
        id: "new-chapter",
        label: "New chapter",
        group: "do",
        run: () => void createDoc(containerParent, "chapter", "Chapter"),
      },
      {
        id: "new-scene",
        label: "New scene",
        group: "do",
        run: () => void createDoc(containerParent, "scene", "New scene"),
      },
      {
        id: "new-note",
        label: "New research note",
        group: "do",
        run: () => void createDoc(null, "research", "Research note"),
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
        label: zen ? "Leave zen mode" : "Enter zen mode",
        hint: "F11",
        group: "do",
        run: () => setZen(!zen),
      },
      {
        id: "toggle-typewriter",
        label: typewriter ? "Stop typewriter scrolling" : "Typewriter scrolling",
        group: "do",
        run: () => setTypewriter(!typewriter),
      },
      {
        id: "toggle-focus",
        label: focusMode ? "Leave focus mode" : "Focus mode",
        group: "do",
        run: () => setFocus(!focusMode),
      },
      { id: "theme", label: "Next theme", group: "do", run: cycleTheme },
      {
        id: "inspector",
        label: "Toggle inspector",
        group: "do",
        run: toggleRight,
      },
      {
        id: "reindex",
        label: "Re-index from disk",
        group: "do",
        run: () => void reindex(),
      },
      { id: "shelf", label: "Back to the shelf", group: "do", run: close },
    );
    return list;
  }, [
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
          placeholder="Do something, or jump to a page…"
          aria-label="Command palette"
          className="w-full border-b border-edge bg-transparent px-4 py-3 text-sm placeholder:text-faint focus:outline-none"
        />
        <ul className="max-h-80 overflow-y-auto p-1">
          {filtered.length === 0 && (
            <li className="px-3 py-4 font-serif text-sm italic text-faint">
              Nothing by that name.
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
                    {header === "do" ? "Do" : "Pages"}
                  </p>
                )}
                <button
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => runCommand(command)}
                  className={`flex w-full items-baseline gap-2 rounded px-3 py-1.5 text-left text-sm ${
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

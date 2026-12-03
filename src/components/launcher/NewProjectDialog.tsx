import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { isTauri } from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const FIELD =
  "w-full border-b border-edge bg-transparent py-1.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none";

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "my-novel"
  );
}

/** "Begin a new novel": a folder on disk and two lines of metadata. */
export function NewProjectDialog({ open, onOpenChange }: Props) {
  const createAndOpen = useProject((s) => s.createAndOpen);
  const busy = useProject((s) => s.busy);
  const toast = useUI((s) => s.toast);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [folder, setFolder] = useState("");

  const submit = async () => {
    if (!title.trim()) {
      toast("error", "Give the novel a title first.");
      return;
    }
    if (!folder.trim()) {
      toast("error", "Choose a folder for the novel.");
      return;
    }
    const ok = await createAndOpen(folder.trim(), title.trim(), author.trim());
    if (ok) {
      onOpenChange(false);
      setTitle("");
      setAuthor("");
      setFolder("");
    }
  };

  const browse = async () => {
    try {
      const picked = await openFolderDialog({
        directory: true,
        multiple: false,
        title: "Choose a folder for the novel",
      });
      if (typeof picked === "string" && picked) setFolder(picked);
    } catch (err) {
      toast("error", String(err));
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-panel border border-edge bg-layer p-6 shadow-panel focus:outline-none"
          onEscapeKeyDown={() => undefined}
        >
          <Dialog.Title className="font-serif text-xl">
            Begin a new novel
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            One folder on your disk: Markdown files, a rebuildable SQLite
            index, nothing else.
          </Dialog.Description>

          <div className="mt-6 space-y-4">
            <label className="block">
              <span className="label-caps">Title</span>
              <input
                className={FIELD}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="The Long Book"
                autoFocus
              />
            </label>
            <label className="block">
              <span className="label-caps">Author</span>
              <input
                className={FIELD}
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Your name"
              />
            </label>
            <div className="block">
              <span className="label-caps">Folder</span>
              <div className="flex items-center gap-2">
                <input
                  className={FIELD}
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder={
                    isTauri() ? "Browse… or paste a path" : "~/Documents/my-novel"
                  }
                />
                {isTauri() && (
                  <button
                    type="button"
                    className="btn-ghost shrink-0 !px-2.5 !py-1 text-xs"
                    onClick={() => void browse()}
                  >
                    Browse…
                  </button>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-faint">
                Suggested: ~/Documents/{slugify(title || "my-novel")}
              </p>
            </div>
          </div>

          <div className="mt-7 flex justify-end gap-2">
            <Dialog.Close asChild>
              <button type="button" className="btn-ghost">
                Not yet
              </button>
            </Dialog.Close>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy ? "Opening…" : "Open the studio"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

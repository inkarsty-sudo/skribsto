import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, FolderOpen, X } from "lucide-react";
import { pickFolder } from "../../lib/folderPick";
import { formatTauriError, isTauri, projectExists } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const FIELD =
  "w-full input-underline py-1.5 text-sm text-ink placeholder:text-faint";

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
  const { t } = useI18n();
  const createAndOpen = useProject((s) => s.createAndOpen);
  const openProject = useProject((s) => s.open);
  const busy = useProject((s) => s.busy);
  const toast = useUI((s) => s.toast);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [folder, setFolder] = useState("");

  const submit = async () => {
    if (!folder.trim()) {
      toast("error", t("np.errorFolder"));
      return;
    }
    // A folder the user browsed to may already be a novel (Android
    // import, or an existing book picked by hand): open it instead of
    // failing with "already holds a novel".
    if (await projectExists(folder.trim())) {
      toast("success", t("np.openedExisting"));
      await openProject(folder.trim());
      onOpenChange(false);
      setTitle("");
      setAuthor("");
      setFolder("");
      return;
    }
    if (!title.trim()) {
      toast("error", t("np.errorTitle"));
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
      const picked = await pickFolder(t("np.folderDialogTitle"));
      if (picked) setFolder(picked);
    } catch (err) {
      toast("error", formatTauriError(err));
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-edge bg-layer p-6 shadow-panel focus:outline-none"
          onEscapeKeyDown={() => undefined}
        >
          <Dialog.Title className="font-serif text-xl">
            {t("np.title")}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            {t("np.description")}
          </Dialog.Description>

          <div className="mt-6 space-y-4">
            <label className="block">
              <span className="label-caps">{t("np.nameLabel")}</span>
              <input
                className={FIELD}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("np.titlePlaceholder")}
                autoFocus
              />
            </label>
            <label className="block">
              <span className="label-caps">{t("np.authorLabel")}</span>
              <input
                className={FIELD}
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder={t("np.authorPlaceholder")}
              />
            </label>
            <div className="block">
              <span className="label-caps">{t("np.folderLabel")}</span>
              <div className="flex items-center gap-2">
                <input
                  className={FIELD}
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder={
                    isTauri() ? t("common.browse") : t("np.folderPlaceholder")
                  }
                />
                {isTauri() && (
                  <button
                    type="button"
                    className="btn-ghost shrink-0 !px-2.5 !py-1.5"
                    onClick={() => void browse()}
                    title={t("common.browse")}
                    aria-label={t("common.browse")}
                  >
                    <FolderOpen className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-faint">
                {t("np.suggested")} ~/Documents/{slugify(title || "my-novel")}
              </p>
            </div>
          </div>

          <div className="mt-7 flex items-center justify-end gap-2">
            <Dialog.Close asChild>
              <button
                type="button"
                className="btn-icon"
                title={t("np.notYet")}
                aria-label={t("np.notYet")}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </Dialog.Close>
            <button
              type="button"
              className="btn-primary !px-3"
              disabled={busy}
              title={busy ? t("np.opening") : t("np.openStudio")}
              aria-label={t("np.openStudio")}
              onClick={() => void submit()}
            >
              <ArrowRight
                className={`h-4 w-4 ${busy ? "animate-pulse" : ""}`}
                aria-hidden
              />
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

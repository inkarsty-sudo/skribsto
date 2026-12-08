/**
 * Folder picking with two faces:
 *
 * - **Desktop** keeps the native system dialog (`plugin-dialog`), which is
 *   the right tool where arbitrary paths are allowed.
 * - **Mobile (Android)** cannot use it: scoped storage hands out `content://`
 *   URIs that `std::fs` cannot open, so the picker is an in-app modal driven
 *   by the `list_storage_roots` / `list_directory` commands, confined to the
 *   app's own storage roots.
 *
 * `pickFolder` returns the chosen absolute path, or `null` when the user
 * cancels. Native-dialog rejections propagate so callers keep their toast.
 */
import { open } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { isTauri, stageFolder } from "./tauri";

/** True for phone/tablet webviews (Android, iOS). */
export function isMobilePlatform(): boolean {
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
}

interface FolderPickState {
  open: boolean;
  title: string;
  show: (title: string) => void;
  hide: () => void;
}

/** Modal state — read by <FolderPicker /> (mounted in App). */
export const useFolderPick = create<FolderPickState>((set) => ({
  open: false,
  title: "",
  show: (title) => set({ open: true, title }),
  hide: () => set({ open: false }),
}));

let resolvePick: ((path: string | null) => void) | null = null;

/** Ask for a folder: native dialog on desktop, in-app modal on mobile. */
export function pickFolder(title: string): Promise<string | null> {
  if (isTauri() && isMobilePlatform()) {
    return new Promise((resolve) => {
      // A previous promise that never resolved must not leak.
      resolvePick?.(null);
      resolvePick = resolve;
      useFolderPick.getState().show(title);
    });
  }
  return open({ directory: true, multiple: false, title }).then((picked) =>
    typeof picked === "string" && picked ? picked : null,
  );
}

const MAX_IMPORT_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_FILES = 2000;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result);
      resolve(data.slice(data.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Pick a REAL folder through the system file manager (the `<input
 * webkitdirectory>` chooser Android actually understands) and stage a
 * copy into app storage — scoped storage never gives Rust a readable
 * path, but the webview's bytes travel over IPC just fine (issue #87).
 * Resolves null when the chooser is dismissed.
 */
export async function pickFolderOnDevice(): Promise<{
  path: string;
  hasProject: boolean;
} | null> {
  const files = await new Promise<File[] | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    // Non-standard but universal in Chromium/WebView: directory chooser.
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory =
      true;
    let settled = false;
    const done = (result: File[] | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    input.addEventListener("change", () =>
      done(input.files ? Array.from(input.files) : null),
    );
    input.addEventListener("cancel", () => done(null));
    input.click();
  });
  if (!files || files.length === 0) return null;
  if (files.length > MAX_IMPORT_FILES) {
    throw new Error(`folders are capped at ${MAX_IMPORT_FILES} files`);
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_IMPORT_BYTES) {
    throw new Error(
      `the folder is larger than ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB`,
    );
  }
  const top = (files[0].webkitRelativePath || "import").split("/")[0];
  const entries = [];
  for (const file of files) {
    entries.push({
      relativePath: file.webkitRelativePath || file.name,
      dataBase64: await readBase64(file),
    });
  }
  const staged = await stageFolder(top, entries);
  return { path: staged.path, hasProject: staged.hasProject };
}

/** Called by the modal: hand the path (or null on cancel) back. */
export function resolveFolderPick(path: string | null): void {
  const resolve = resolvePick;
  resolvePick = null;
  useFolderPick.getState().hide();
  resolve?.(path);
}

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
import { isTauri } from "./tauri";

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

/** Called by the modal: hand the path (or null on cancel) back. */
export function resolveFolderPick(path: string | null): void {
  const resolve = resolvePick;
  resolvePick = null;
  useFolderPick.getState().hide();
  resolve?.(path);
}

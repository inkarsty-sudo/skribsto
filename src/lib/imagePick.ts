/**
 * Image picking with two faces, mirroring pickFolder:
 *
 * - **Desktop** keeps the native open dialog (an ordinary path Rust can
 *   read straight off disk).
 * - **Mobile (Android)** cannot: scoped storage hands out `content://`
 *   URIs that `std::fs` cannot open. Instead a hidden `<input type=file>`
 *   gives the webview real bytes, which IPC stages onto disk — and the
 *   path-based commands carry on unchanged.
 */
import { open as openImageDialog } from "@tauri-apps/plugin-dialog";
import { isMobilePlatform } from "./folderPick";
import { isTauri, stageImageBytes } from "./tauri";

const IMAGE_FILTERS = [
  { name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] },
];

function readAsBase64(file: File): Promise<string> {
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

/** One file from the system file picker (mobile). */
function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    let settled = false;
    const done = (file: File | null) => {
      if (settled) return;
      settled = true;
      resolve(file);
    };
    input.addEventListener("change", () => done(input.files?.[0] ?? null));
    // Chromium fires `cancel` when the picker is dismissed without a file.
    input.addEventListener("cancel", () => done(null));
    input.click();
  });
}

/**
 * A readable path for an image the user just chose — native dialog on
 * desktop, file input + staging on mobile. Null when cancelled.
 */
export async function pickImagePath(): Promise<string | null> {
  if (isTauri() && isMobilePlatform()) {
    const file = await pickImageFile();
    if (!file) return null;
    return stageImageBytes(await readAsBase64(file));
  }
  const picked = await openImageDialog({
    multiple: false,
    filters: IMAGE_FILTERS,
  });
  if (!picked || Array.isArray(picked)) return null;
  return picked;
}

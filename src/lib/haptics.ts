/**
 * Haptics for the micro-interactions that matter — a light tick on
 * feedback, a slightly stronger buzz on errors. Android-only by
 * nature (`navigator.vibrate`), feature-detected and wrapped: a device
 * that refuses must never break the UI flow it is decorating.
 */
import { isMobilePlatform } from "./folderPick";
import { isTauri } from "./tauri";

export type HapticKind = "light" | "error";

export function haptic(kind: HapticKind = "light"): void {
  if (!isTauri() || !isMobilePlatform()) return;
  if (typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(kind === "error" ? 18 : 8);
  } catch {
    /* some OEMs disable vibration per-app — feedback is optional */
  }
}

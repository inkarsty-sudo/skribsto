/**
 * Runtime bridge to the Android system bars.
 *
 * The app ships five themes spanning light (Light, Sepia, E-ink) and
 * dark (Night, Nord), while the system bars follow the *system* theme — a
 * light app on a dark system would get light icons on a light strip.
 * MainActivity injects `SkribstoAndroid` before any page JS runs; we
 * hand it the theme's surface colour and let the native side pick icon
 * polarity from its luminance. No-op on desktop and in the browser.
 */

declare global {
  interface Window {
    SkribstoAndroid?: {
      setStatusBarStyle(light: boolean, background: string): void;
    };
  }
}

/** WCAG relative luminance: light surfaces get dark bar icons. */
function isLightSurface(color: string): boolean {
  const hex = color.trim().replace(/^#/, "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return true;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140;
}

/** Push the current theme's surface to the native bars (idempotent). */
export function syncStatusBar(): void {
  const bridge = window.SkribstoAndroid;
  if (!bridge?.setStatusBarStyle) return; // desktop / plain browser
  const surface = getComputedStyle(document.documentElement)
    .getPropertyValue("--surface")
    .trim();
  if (!surface) return;
  bridge.setStatusBarStyle(isLightSurface(surface), surface);
}

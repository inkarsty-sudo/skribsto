import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Skribsto frontend (Vite + React + Tailwind).
//
// Port 1420 matches `build.devUrl` in src-tauri/tauri.conf.json.
// `host: "0.0.0.0"` + `allowedHosts` let the dev server also be reached from
// sandboxed browser previews; the Tauri webview always talks to localhost.
export default defineConfig({
  plugins: [react()],
  // Classic (IIFE) worker bundle: webkit2gtk — the Tauri webview on Linux —
  // has spotty support for `type: "module"` workers, and the detector is
  // self-contained, so there is no reason to risk it.
  worker: { format: "iife" },
  // Tauri expects a fixed port; fail loudly instead of drifting.
  server: {
    port: 1420,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    watch: {
      // Rust changes are handled by `tauri dev` itself.
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    // webkit2gtk-4.1 tracks a mid-2020s WebKit; ES2021 is safely supported.
    target: "es2021",
    sourcemap: true,
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
});

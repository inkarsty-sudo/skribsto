import { defineConfig } from "vitest/config";

// Frontend unit tests: pure libraries (prose detector, i18n, helpers).
// No DOM, no Tauri — everything tested here must work without a backend.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});

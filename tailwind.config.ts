import type { Config } from "tailwindcss";

/**
 * Skribsto design tokens are CSS custom properties (see src/styles/themes.css)
 * so all five themes (Obsidian, Warm Paper, Sepia, Nord, E-Ink) swap at runtime
 * via `document.documentElement.dataset.theme`. Tailwind colors below are
 * aliases for those variables — prefer semantic names over raw palettes.
 *
 * Note: because the colors are `var(...)` strings, opacity modifiers
 * (`bg-accent/50`) are NOT supported on them; use the dedicated soft tokens.
 */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        surface: "var(--surface)",
        layer: "var(--layer)",
        "layer-2": "var(--layer-2)",
        edge: "var(--edge)",
        ink: "var(--ink)",
        muted: "var(--ink-muted)",
        faint: "var(--ink-faint)",
        accent: {
          DEFAULT: "var(--accent)",
          fg: "var(--accent-fg)",
          soft: "var(--accent-soft)",
        },
        success: "var(--success)",
        warning: "var(--warning)",
        danger: "var(--danger)",
      },
      fontFamily: {
        serif: [
          "Literata",
          "Source Serif 4",
          "Charis SIL",
          "Georgia",
          "Cambria",
          "serif",
        ],
        sans: [
          "Inter",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "Cascadia Code",
          "Fira Code",
          "ui-monospace",
          "monospace",
        ],
      },
      fontSize: {
        manuscript: ["1.125rem", { lineHeight: "1.75" }],
      },
      borderRadius: {
        panel: "0.75rem",
      },
      boxShadow: {
        panel: "var(--shadow-1)",
      },
    },
  },
  plugins: [],
} satisfies Config;

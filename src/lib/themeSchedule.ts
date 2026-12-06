import type { ThemeName } from "../types";

/**
 * The day/night theme schedule: warm light paper from 07:00 to 18:59,
 * Obsidian dark outside those hours. Pure so the clock logic is testable
 * without a DOM; the store applies the result every minute while the
 * schedule is on.
 */
export function scheduledTheme(hour: number): ThemeName {
  return hour >= 7 && hour < 19 ? "light" : "dark";
}

/** The day/night theme schedule — pure clock logic. */
import { describe, expect, it } from "vitest";
import { scheduledTheme } from "./themeSchedule";

describe("scheduledTheme", () => {
  it("picks light during the day window (07:00–18:59)", () => {
    expect(scheduledTheme(7)).toBe("light");
    expect(scheduledTheme(12)).toBe("light");
    expect(scheduledTheme(18)).toBe("light");
  });

  it("picks dark at night and outside the window", () => {
    expect(scheduledTheme(19)).toBe("dark");
    expect(scheduledTheme(0)).toBe("dark");
    expect(scheduledTheme(6)).toBe("dark");
  });
});

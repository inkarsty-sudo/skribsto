/**
 * Tier-1 detector tests — the rules that run in the Web Worker.
 * analyze() is pure string work, so it tests exactly as it runs in the
 * worker: same input, same findings, same offsets.
 */
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";

describe("analyze", () => {
  it("returns empty stats for empty text", () => {
    const { findings, stats } = analyze("");
    expect(findings).toEqual([]);
    expect(stats.words).toBe(0);
    expect(stats.sentences).toBe(0);
    expect(stats.paragraphs).toBe(0);
  });

  it("counts words, sentences and paragraphs", () => {
    const { stats } = analyze("The cat sat. The dog ran!\n\nA second paragraph here.");
    expect(stats.words).toBe(10);
    expect(stats.sentences).toBe(3);
    expect(stats.paragraphs).toBe(2);
    expect(stats.lengthBuckets.short + stats.lengthBuckets.mid + stats.lengthBuckets.long).toBe(3);
  });

  it("flags AI-isms (slop) with exact spans", () => {
    const text = "She would delve into the realm before dawn.";
    const { findings, stats } = analyze(text);
    expect(stats.counts.slop).toBeGreaterThanOrEqual(2); // delve into + realm
    const slop = findings.filter((f) => f.rule === "slop");
    expect(slop.length).toBeGreaterThan(0);
    for (const finding of slop) {
      for (const span of finding.spans) {
        expect(text.slice(span.start, span.end)).toBe(span.text);
      }
    }
  });

  it("flags custom tired words only when provided", () => {
    const text = "The zephyr howled over the ridge.";
    expect(analyze(text).stats.counts.custom).toBe(0);
    expect(analyze(text, ["zephyr"]).stats.counts.custom).toBeGreaterThanOrEqual(1);
  });

  it("flags passive voice (be-verb + participle)", () => {
    const { stats } = analyze("The door was opened by the wind.");
    expect(stats.counts.passive).toBeGreaterThanOrEqual(1);
  });

  it("flags filter words (sensation at one remove)", () => {
    const { stats } = analyze("He felt the cold settle in his bones.");
    expect(stats.counts.filter).toBeGreaterThanOrEqual(1);
  });

  it("keeps readability metrics inside their bounds", () => {
    const text =
      "The road was empty. Rain tapped the roof. She counted the seconds. " +
      "Nothing moved on the hill. A dog barked once. Then silence again. " +
      "He opened the door slowly. The room smelled of dust. Someone had been here. " +
      "The chair still rocked. A candle burned low. Morning would come soon.";
    const { stats } = analyze(text);
    expect(stats.fleschKincaidGrade).toBeGreaterThanOrEqual(0);
    expect(stats.fleschKincaidGrade).toBeLessThanOrEqual(18);
    expect(stats.burstiness).toBeGreaterThanOrEqual(0);
    expect(stats.dialogueRatio).toBeGreaterThanOrEqual(0);
    expect(stats.dialogueRatio).toBeLessThanOrEqual(1);
  });

  it("is deterministic", () => {
    const text = "They delved into the tapestry of the realm. The door was left open.";
    expect(JSON.stringify(analyze(text))).toBe(JSON.stringify(analyze(text)));
  });
});

/** Profile export files: settings travel, keys never do. */
import { describe, expect, it } from "vitest";
import {
  PROFILE_EXPORT_FORMAT,
  parseProfileExport,
  profileFileSlug,
  profileToExport,
} from "./profileShare";

const draft = {
  name: "  Local Llama  ",
  kind: "ollama" as const,
  baseUrl: " http://localhost:11434 ",
  model: " llama3 ",
  temperature: 0.7,
  maxTokens: 2048,
};

describe("profileToExport", () => {
  it("trims settings and drops everything else (id, key, dates)", () => {
    const file = profileToExport(draft);
    expect(file.format).toBe(PROFILE_EXPORT_FORMAT);
    expect(file.profile).toEqual({
      name: "Local Llama",
      kind: "ollama",
      baseUrl: "http://localhost:11434",
      model: "llama3",
      temperature: 0.7,
      maxTokens: 2048,
    });
    expect(JSON.stringify(file)).not.toContain("key");
    expect(JSON.stringify(file)).not.toContain("id");
  });

  it("falls back on bogus numbers", () => {
    const file = profileToExport({
      ...draft,
      temperature: Number.NaN,
      maxTokens: 0,
    });
    expect(file.profile.temperature).toBe(0.8);
    expect(file.profile.maxTokens).toBe(1024);
  });
});

describe("parseProfileExport", () => {
  it("round-trips an exported file", () => {
    const text = JSON.stringify(profileToExport(draft));
    expect(parseProfileExport(text)).toEqual({
      name: "Local Llama",
      kind: "ollama",
      baseUrl: "http://localhost:11434",
      model: "llama3",
      temperature: 0.7,
      maxTokens: 2048,
    });
  });

  it("rejects garbage, wrong formats and future versions", () => {
    expect(parseProfileExport("not json")).toBeNull();
    expect(parseProfileExport("{}")).toBeNull();
    expect(parseProfileExport('{"format":"other","version":1}')).toBeNull();
    expect(
      parseProfileExport(
        JSON.stringify({ format: PROFILE_EXPORT_FORMAT, version: 99, profile: {} }),
      ),
    ).toBeNull();
  });

  it("rejects missing names and unknown providers", () => {
    expect(
      parseProfileExport(
        JSON.stringify({
          format: PROFILE_EXPORT_FORMAT,
          version: 1,
          profile: { name: "  ", kind: "ollama" },
        }),
      ),
    ).toBeNull();
    expect(
      parseProfileExport(
        JSON.stringify({
          format: PROFILE_EXPORT_FORMAT,
          version: 1,
          profile: { name: "x", kind: "skynet" },
        }),
      ),
    ).toBeNull();
  });

  it("coerces missing optional fields", () => {
    const parsed = parseProfileExport(
      JSON.stringify({
        format: PROFILE_EXPORT_FORMAT,
        version: 1,
        profile: { name: "x", kind: "custom" },
      }),
    );
    expect(parsed).toEqual({
      name: "x",
      kind: "custom",
      baseUrl: "",
      model: "",
      temperature: 0.8,
      maxTokens: 1024,
    });
  });
});

describe("profileFileSlug", () => {
  it("slugs names for the download", () => {
    expect(profileFileSlug("My Local Llama!")).toBe("my-local-llama");
    expect(profileFileSlug("***")).toBe("profile");
  });
});

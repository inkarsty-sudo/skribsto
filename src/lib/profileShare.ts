/**
 * AI profile export/import: a profile travels as a small JSON file with
 * its settings only — NEVER the API key (keys live in the OS keyring and
 * must leave neither the machine nor this function's output).
 */
import type { ProfileInput } from "../stores/aiStore";
import type { ProfileKind } from "../types";

export const PROFILE_EXPORT_FORMAT = "skribsto-profile";
export const PROFILE_EXPORT_VERSION = 1;

const KINDS: ProfileKind[] = [
  "openai",
  "anthropic",
  "gemini",
  "ollama",
  "custom",
];

export interface ProfileExportFile {
  format: typeof PROFILE_EXPORT_FORMAT;
  version: number;
  profile: {
    name: string;
    kind: ProfileKind;
    baseUrl: string;
    model: string;
    temperature: number;
    maxTokens: number;
  };
}

/** Settings-only snapshot of a draft or saved profile (no id, no key). */
export function profileToExport(draft: {
  name: string;
  kind: ProfileKind;
  baseUrl: string;
  model: string;
  /** Form state may hold these as strings — coerced below. */
  temperature: number | string;
  maxTokens: number | string;
}): ProfileExportFile {
  return {
    format: PROFILE_EXPORT_FORMAT,
    version: PROFILE_EXPORT_VERSION,
    profile: {
      name: draft.name.trim(),
      kind: draft.kind,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      temperature: Number(draft.temperature) || 0.8,
      maxTokens: Number(draft.maxTokens) || 1024,
    },
  };
}

/**
 * Parse an imported file: returns a create-ready ProfileInput (without
 * an id) or null when the text is not a Skribsto profile export.
 */
export function parseProfileExport(text: string): Omit<ProfileInput, "id"> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const file = raw as Partial<ProfileExportFile>;
  if (file.format !== PROFILE_EXPORT_FORMAT) return null;
  if (typeof file.version !== "number" || file.version > PROFILE_EXPORT_VERSION) {
    return null;
  }
  const profile = file.profile;
  if (typeof profile !== "object" || profile === null) return null;
  const { name, kind, baseUrl, model, temperature, maxTokens } = profile;
  if (typeof name !== "string" || !name.trim()) return null;
  if (typeof kind !== "string" || !KINDS.includes(kind as ProfileKind)) {
    return null;
  }
  return {
    name: name.trim(),
    kind: kind as ProfileKind,
    baseUrl: typeof baseUrl === "string" ? baseUrl.trim() : "",
    model: typeof model === "string" ? model.trim() : "",
    temperature:
      typeof temperature === "number" && Number.isFinite(temperature)
        ? temperature
        : 0.8,
    maxTokens:
      typeof maxTokens === "number" && Number.isFinite(maxTokens)
        ? maxTokens
        : 1024,
  };
}

/** A filesystem-friendly slug for the downloaded file name. */
export function profileFileSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "profile";
}

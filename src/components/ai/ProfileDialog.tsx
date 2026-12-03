/**
 * Provider profile manager: create/edit/delete profiles, store API keys
 * (write-only — the keyring keeps them), probe a profile, and auto-detect a
 * local Ollama. This is the "insert your own provider" surface: any
 * OpenAI-compatible base URL works.
 */
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useAiStore, type ProfileInput } from "../../stores/aiStore";
import type { AiProfile, ProfileKind } from "../../types";

const FIELD =
  "w-full border-b border-edge bg-transparent py-1.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none";

const KINDS: { value: ProfileKind; label: string; hint: string }[] = [
  { value: "ollama", label: "Ollama (local)", hint: "http://localhost:11434 — no key needed" },
  { value: "openai", label: "OpenAI", hint: "https://api.openai.com/v1" },
  { value: "anthropic", label: "Anthropic", hint: "https://api.anthropic.com" },
  { value: "gemini", label: "Google Gemini", hint: "https://generativelanguage.googleapis.com/v1beta" },
  { value: "custom", label: "OpenAI-compatible", hint: "any base URL — LM Studio, llama.cpp, Groq, Together…" },
];

function defaultBaseFor(kind: ProfileKind): string {
  return KINDS.find((entry) => entry.value === kind)?.hint ?? "";
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Draft {
  id: string | null;
  name: string;
  kind: ProfileKind;
  baseUrl: string;
  model: string;
  temperature: string;
  maxTokens: string;
  key: string;
}

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  kind: "ollama",
  baseUrl: "",
  model: "",
  temperature: "0.8",
  maxTokens: "1024",
  key: "",
};

function draftFrom(profile: AiProfile): Draft {
  return {
    id: profile.id,
    name: profile.name,
    kind: profile.kind,
    baseUrl: profile.baseUrl,
    model: profile.model,
    temperature: String(profile.temperature),
    maxTokens: String(profile.maxTokens),
    key: "",
  };
}

export function ProfileDialog({ open, onOpenChange }: Props) {
  const profiles = useAiStore((s) => s.profiles);
  const loadProfiles = useAiStore((s) => s.loadProfiles);
  const saveProfile = useAiStore((s) => s.saveProfile);
  const removeProfile = useAiStore((s) => s.removeProfile);
  const makeDefault = useAiStore((s) => s.makeDefault);
  const setKey = useAiStore((s) => s.setKey);
  const clearKey = useAiStore((s) => s.clearKey);
  const keysPresent = useAiStore((s) => s.keysPresent);
  const backends = useAiStore((s) => s.backends);
  const testProfile = useAiStore((s) => s.testProfile);
  const ollama = useAiStore((s) => s.ollama);
  const detectOllama = useAiStore((s) => s.detectOllama);

  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [detecting, setDetecting] = useState(false);

  useEffect(() => {
    if (open) {
      void loadProfiles();
      void detectOllama();
      setDraft(EMPTY_DRAFT);
      setTestResult(null);
      setConfirmDelete(false);
    }
  }, [open, loadProfiles, detectOllama]);

  const patch = (changes: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...changes }));

  const pick = (profile: AiProfile) => {
    setDraft(draftFrom(profile));
    setTestResult(null);
    setConfirmDelete(false);
  };

  const save = async () => {
    const input: ProfileInput = {
      id: draft.id,
      name: draft.name,
      kind: draft.kind,
      baseUrl: draft.baseUrl,
      model: draft.model,
      temperature: Number(draft.temperature) || 0.8,
      maxTokens: Number(draft.maxTokens) || 1024,
    };
    const saved = await saveProfile(input);
    if (!saved) return;
    if (draft.key.trim()) {
      await setKey(saved.id, draft.key.trim());
    }
    setDraft(draftFrom(saved));
    setTestResult(null);
  };

  const runTest = async () => {
    if (!draft.id) return;
    setTesting(true);
    setTestResult(null);
    const result = await testProfile(draft.id);
    setTesting(false);
    if (result) {
      setTestResult(
        `${result.ok ? "ok" : "failed"} · ${result.detail} · ${result.latencyMs} ms`,
      );
    }
  };

  const runDetect = async () => {
    setDetecting(true);
    await detectOllama();
    setDetecting(false);
  };

  const doDelete = async () => {
    if (!draft.id) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    await removeProfile(draft.id);
    setDraft(EMPTY_DRAFT);
    setConfirmDelete(false);
    setTestResult(null);
  };

  const keyState = draft.id ? keysPresent[draft.id] : false;
  const backend = draft.id ? backends[draft.id] : undefined;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-full max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col rounded-panel border border-edge bg-layer p-6 shadow-panel focus:outline-none"
          onEscapeKeyDown={() => undefined}
        >
          <Dialog.Title className="font-serif text-xl">
            Provider profiles
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            Point Skribsto at any model — local or remote. Keys live in the
            Linux keyring, never in the project folder.
          </Dialog.Description>

          <div className="mt-5 grid min-h-0 flex-1 grid-cols-[200px_1fr] gap-5">
            {/* Profile list */}
            <div className="flex min-h-0 flex-col border-r border-edge pr-4">
              <button
                type="button"
                className="btn-text !px-0 text-left text-xs"
                onClick={() => {
                  setDraft(EMPTY_DRAFT);
                  setTestResult(null);
                  setConfirmDelete(false);
                }}
              >
                + New profile
              </button>
              <ul className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto">
                {profiles.map((profile) => (
                  <li key={profile.id}>
                    <button
                      type="button"
                      className={
                        "w-full truncate border-b border-transparent px-1 py-1 text-left text-xs transition-colors " +
                        (draft.id === profile.id
                          ? "border-accent text-ink"
                          : "text-muted hover:text-ink")
                      }
                      onClick={() => pick(profile)}
                    >
                      {profile.name}
                      {profile.isDefault ? (
                        <span className="ml-1 text-[10px] text-accent">default</span>
                      ) : null}
                      <span className="ml-1 text-[10px] text-faint">
                        {profile.kind}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn-text mt-2 !px-0 text-[11px]"
                onClick={() => void runDetect()}
                disabled={detecting}
              >
                {detecting ? "looking…" : "Detect Ollama"}
              </button>
              {ollama?.running ? (
                <p className="mt-1 text-[10px] leading-4 text-faint">
                  Ollama is up — {ollama.models.length
                    ? ollama.models.join(", ")
                    : "no models listed"}
                </p>
              ) : ollama ? (
                <p className="mt-1 text-[10px] text-faint">
                  no Ollama at localhost:11434
                </p>
              ) : null}
            </div>

            {/* Form */}
            <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
              <label className="block">
                <span className="label-caps">Name</span>
                <input
                  className={FIELD}
                  value={draft.name}
                  placeholder="Local Llama"
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>

              <div className="grid grid-cols-2 gap-4">
                <label className="block">
                  <span className="label-caps">Provider</span>
                  <select
                    className={FIELD}
                    value={draft.kind}
                    onChange={(e) =>
                      patch({ kind: e.target.value as ProfileKind })
                    }
                  >
                    {KINDS.map((kind) => (
                      <option key={kind.value} value={kind.value}>
                        {kind.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="label-caps">Model</span>
                  <input
                    className={FIELD}
                    value={draft.model}
                    list="skribsto-ollama-models"
                    placeholder={
                      draft.kind === "ollama" ? "llama3.1" : "gpt-4o-mini"
                    }
                    onChange={(e) => patch({ model: e.target.value })}
                  />
                  <datalist id="skribsto-ollama-models">
                    {(ollama?.models ?? []).map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                </label>
              </div>

              <label className="block">
                <span className="label-caps">Base URL</span>
                <input
                  className={FIELD}
                  value={draft.baseUrl}
                  placeholder={
                    draft.kind === "custom"
                      ? "http://localhost:1234/v1"
                      : defaultBaseFor(draft.kind)
                  }
                  onChange={(e) => patch({ baseUrl: e.target.value })}
                />
                <span className="mt-0.5 block text-[10px] text-faint">
                  {KINDS.find((kind) => kind.value === draft.kind)?.hint}
                </span>
              </label>

              <div className="grid grid-cols-2 gap-4">
                <label className="block">
                  <span className="label-caps">Temperature</span>
                  <input
                    className={FIELD}
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={draft.temperature}
                    onChange={(e) => patch({ temperature: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="label-caps">Max tokens</span>
                  <input
                    className={FIELD}
                    type="number"
                    min={1}
                    max={8192}
                    step={128}
                    value={draft.maxTokens}
                    onChange={(e) => patch({ maxTokens: e.target.value })}
                  />
                </label>
              </div>

              <label className="block">
                <span className="label-caps">API key</span>
                <div className="flex items-center gap-2">
                  <input
                    className={FIELD}
                    type="password"
                    value={draft.key}
                    placeholder={
                      keyState
                        ? `stored ${backend ? `in the ${backend}` : ""} — leave blank to keep`
                        : draft.kind === "ollama"
                          ? "not needed for Ollama"
                          : "paste to store in the keyring"
                    }
                    onChange={(e) => patch({ key: e.target.value })}
                  />
                  {keyState && draft.id ? (
                    <button
                      type="button"
                      className="btn-text shrink-0 !px-1 text-[11px]"
                      onClick={() => void clearKey(draft.id!)}
                    >
                      remove key
                    </button>
                  ) : null}
                </div>
              </label>

              {testResult ? (
                <p
                  className={
                    "text-xs " +
                    (testResult.startsWith("ok") ? "text-success" : "text-danger")
                  }
                >
                  {testResult}
                </p>
              ) : null}

              <div className="flex items-center justify-between border-t border-edge pt-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    className="btn-text !px-0 text-xs"
                    onClick={() => void save()}
                  >
                    {draft.id ? "Save changes" : "Create profile"}
                  </button>
                  {draft.id ? (
                    <button
                      type="button"
                      className="btn-text !px-0 text-xs"
                      onClick={() => void runTest()}
                      disabled={testing}
                    >
                      {testing ? "testing…" : "Test connection"}
                    </button>
                  ) : null}
                  {draft.id ? (
                    <button
                      type="button"
                      className="btn-text !px-0 text-xs"
                      onClick={() => void makeDefault(draft.id!)}
                    >
                      Make default
                    </button>
                  ) : null}
                </div>
                {draft.id ? (
                  <button
                    type="button"
                    className={
                      "btn-text !px-0 text-xs " +
                      (confirmDelete ? "!text-danger" : "")
                    }
                    onClick={() => void doDelete()}
                  >
                    {confirmDelete ? "sure? click again" : "Delete"}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
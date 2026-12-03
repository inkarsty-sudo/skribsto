/**
 * AI engine state: provider profiles, the book-aware chat transcript,
 * streaming, Ollama detection, and the book's Style DNA.
 *
 * API keys are write-only here — the store tracks *whether* a key exists
 * per profile, never the key itself.
 */
import { create } from "zustand";
import {
  cancelChatStream,
  chatStream,
  clearAiKey,
  clearChat,
  deleteAiProfile,
  detectOllama as detectOllamaRpc,
  formatTauriError,
  getStyleDna,
  hasAiKey,
  keyBackend,
  listAiProfiles,
  listChatMessages,
  previewContext,
  saveAiProfile,
  setAiKey,
  setDefaultAiProfile,
  setStyleDna,
  testAiProfile,
} from "../lib/tauri";
import type {
  AiMessage,
  AiProfile,
  ContextPreview,
  OllamaStatus,
  ProfileKind,
  ProfileTest,
} from "../types";
import { useUI } from "./uiStore";

const fail = (err: unknown) =>
  useUI.getState().toast("error", formatTauriError(err));

export interface ProfileInput {
  id?: string | null;
  name: string;
  kind: ProfileKind;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
}

interface AiState {
  profiles: AiProfile[];
  profilesLoaded: boolean;
  /** null = "use the default profile". */
  activeProfileId: string | null;
  keysPresent: Record<string, boolean>;
  backends: Record<string, string>;

  messages: AiMessage[];
  chatLoaded: boolean;
  streaming: boolean;
  streamText: string;
  streamError: string | null;
  currentRequestId: string | null;

  ollama: OllamaStatus | null;
  styleDna: string;
  styleDnaLoaded: boolean;
  /** Which project the loaded Style DNA belongs to. */
  styleDnaRoot: string | null;
  lastContext: ContextPreview | null;

  loadProfiles: () => Promise<void>;
  setActiveProfile: (id: string | null) => void;
  saveProfile: (input: ProfileInput) => Promise<AiProfile | null>;
  removeProfile: (id: string) => Promise<void>;
  makeDefault: (id: string) => Promise<void>;
  setKey: (profileId: string, key: string) => Promise<void>;
  clearKey: (profileId: string) => Promise<void>;
  refreshKeyInfo: (profileId: string) => Promise<void>;
  testProfile: (id: string) => Promise<ProfileTest | null>;
  detectOllama: () => Promise<void>;

  loadChat: (root: string) => Promise<void>;
  clearTranscript: (root: string) => Promise<void>;
  send: (root: string, content: string) => Promise<void>;
  cancel: () => void;
  inspect: (root: string, question: string) => Promise<void>;

  loadStyleDna: (root: string) => Promise<void>;
  saveStyleDna: (root: string, dna: string) => Promise<void>;
}

export const useAiStore = create<AiState>((set, get) => ({
  profiles: [],
  profilesLoaded: false,
  activeProfileId: null,
  keysPresent: {},
  backends: {},

  messages: [],
  chatLoaded: false,
  streaming: false,
  streamText: "",
  streamError: null,
  currentRequestId: null,

  ollama: null,
  styleDna: "",
  styleDnaLoaded: false,
  styleDnaRoot: null,
  lastContext: null,

  loadProfiles: async () => {
    try {
      const profiles = await listAiProfiles();
      set({ profiles, profilesLoaded: true });
      // Know which profiles already carry a key (for the UI, not the keys).
      for (const profile of profiles) {
        void get().refreshKeyInfo(profile.id);
      }
    } catch (err) {
      fail(err);
    }
  },

  setActiveProfile: (id) => set({ activeProfileId: id }),

  saveProfile: async (input) => {
    try {
      const profile = await saveAiProfile(input);
      await get().loadProfiles();
      return profile;
    } catch (err) {
      fail(err);
      return null;
    }
  },

  removeProfile: async (id) => {
    try {
      await deleteAiProfile(id);
      if (get().activeProfileId === id) set({ activeProfileId: null });
      await get().loadProfiles();
    } catch (err) {
      fail(err);
    }
  },

  makeDefault: async (id) => {
    try {
      await setDefaultAiProfile(id);
      await get().loadProfiles();
    } catch (err) {
      fail(err);
    }
  },

  setKey: async (profileId, key) => {
    try {
      await setAiKey(profileId, key);
      await get().refreshKeyInfo(profileId);
      useUI.getState().toast("success", "Key stored — never in the project.");
    } catch (err) {
      fail(err);
    }
  },

  clearKey: async (profileId) => {
    try {
      await clearAiKey(profileId);
      await get().refreshKeyInfo(profileId);
    } catch (err) {
      fail(err);
    }
  },

  refreshKeyInfo: async (profileId) => {
    try {
      const [present, backend] = await Promise.all([
        hasAiKey(profileId),
        keyBackend(profileId),
      ]);
      set((state) => ({
        keysPresent: { ...state.keysPresent, [profileId]: present },
        backends: { ...state.backends, [profileId]: backend },
      }));
    } catch {
      /* key info is cosmetic; a failure here must not block anything */
    }
  },

  testProfile: async (id) => {
    try {
      return await testAiProfile(id);
    } catch (err) {
      fail(err);
      return null;
    }
  },

  detectOllama: async () => {
    try {
      const status = await detectOllamaRpc();
      set({ ollama: status });
    } catch {
      set({ ollama: { running: false, models: [] } });
    }
  },

  loadChat: async (root) => {
    try {
      const messages = await listChatMessages(root);
      set({ messages, chatLoaded: true });
    } catch (err) {
      fail(err);
    }
  },

  clearTranscript: async (root) => {
    try {
      await clearChat(root);
      set({ messages: [], lastContext: null });
    } catch (err) {
      fail(err);
    }
  },

  send: async (root, content) => {
    const text = content.trim();
    if (!text || get().streaming) return;
    const optimistic: AiMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content: text,
      contextTokens: 0,
      createdAt: new Date().toISOString(),
    };
    set((state) => ({
      messages: [...state.messages, optimistic],
      streaming: true,
      streamText: "",
      streamError: null,
    }));
    const requestId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `req-${Date.now()}`;
    set({ currentRequestId: requestId });
    try {
      await chatStream({
        root,
        profileId: get().activeProfileId,
        requestId,
        content: text,
        onChunk: (chunk) => {
          if (chunk.kind === "delta") {
            set((state) => ({ streamText: state.streamText + chunk.text }));
          } else if (chunk.kind === "error") {
            set({ streamError: chunk.message });
          }
        },
      });
      // The transcript on disk is canonical (it may hold a partial reply
      // after an abort) — reload rather than trusting local state.
      await get().loadChat(root);
    } catch (err) {
      set({ streamError: formatTauriError(err) });
      // Partial text is persisted server-side; show it.
      await get().loadChat(root);
    } finally {
      set({ streaming: false, streamText: "", currentRequestId: null });
    }
  },

  cancel: () => {
    const requestId = get().currentRequestId;
    if (requestId) void cancelChatStream(requestId);
  },

  inspect: async (root, question) => {
    try {
      const context = await previewContext(root, question);
      set({ lastContext: context });
    } catch (err) {
      fail(err);
    }
  },

  loadStyleDna: async (root) => {
    if (get().styleDnaRoot === root && get().styleDnaLoaded) return;
    try {
      const dna = await getStyleDna(root);
      set({ styleDna: dna, styleDnaLoaded: true, styleDnaRoot: root });
    } catch (err) {
      fail(err);
    }
  },

  saveStyleDna: async (root, dna) => {
    try {
      await setStyleDna(root, dna);
      set({ styleDna: dna.trim(), styleDnaRoot: root });
      useUI.getState().toast("success", "Style DNA saved to the book.");
    } catch (err) {
      fail(err);
    }
  },
}));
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
  createConversation as createConversationRpc,
  deleteAiProfile,
  deleteChatMessage,
  deleteConversation as deleteConversationRpc,
  detectOllama as detectOllamaRpc,
  formatTauriError,
  getStyleDna,
  hasAiKey,
  keyBackend,
  listAiProfiles,
  listChatMessages,
  listConversations,
  previewContext,
  renameConversation as renameConversationRpc,
  saveAiProfile,
  setAiKey,
  setDefaultAiProfile,
  setStyleDna,
  testAiProfile,
  updateChatMessage,
} from "../lib/tauri";
import type {
  AiConversation,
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

// Race guard for the chat actions, mirroring projectStore: an action
// captures the counter and only commits when it is unchanged, so switching
// projects or conversations mid-flight can never be clobbered by a late
// response from the previous one.
let chatEpoch = 0;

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
  /** All conversations of the open book, newest activity first. */
  conversations: AiConversation[];
  /** null = no conversation yet; the first send creates one. */
  activeConversationId: string | null;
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
  reloadConversations: (root: string) => Promise<void>;
  reloadMessages: (root: string) => Promise<void>;
  newConversation: (root: string) => Promise<void>;
  selectConversation: (root: string, id: string) => Promise<void>;
  renameConversation: (root: string, id: string, title: string) => Promise<void>;
  deleteConversation: (root: string, id: string) => Promise<void>;
  editMessage: (root: string, id: string, content: string) => Promise<void>;
  deleteMessage: (root: string, id: string) => Promise<void>;
  clearTranscript: (root: string, conversationId: string) => Promise<void>;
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
  conversations: [],
  activeConversationId: null,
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

  /**
   * Bootstrap the chat for a freshly opened book: load the conversation
   * list and open the most recent one. Called on project (re)open.
   */
  loadChat: async (root) => {
    const epoch = ++chatEpoch;
    set({ messages: [], conversations: [], activeConversationId: null, chatLoaded: false });
    try {
      const conversations = await listConversations(root);
      if (epoch !== chatEpoch) return;
      const active = conversations[0] ?? null;
      set({ conversations, activeConversationId: active?.id ?? null, chatLoaded: true });
      if (active) {
        const messages = await listChatMessages(root, active.id);
        if (epoch !== chatEpoch) return;
        set({ messages });
      }
    } catch (err) {
      if (epoch === chatEpoch) fail(err);
    }
  },

  /** Refresh the conversation list without moving the user's selection. */
  reloadConversations: async (root) => {
    const epoch = chatEpoch;
    try {
      const conversations = await listConversations(root);
      if (epoch !== chatEpoch) return;
      const activeId = get().activeConversationId;
      const stillThere =
        activeId !== null && conversations.some((c) => c.id === activeId);
      set({
        conversations,
        // Adopt the newest conversation if the active one vanished (e.g.
        // a first send just created it server-side).
        activeConversationId: stillThere ? activeId : (conversations[0]?.id ?? null),
      });
    } catch {
      /* the list is decorative; never toast over a real error */
    }
  },

  reloadMessages: async (root) => {
    const epoch = chatEpoch;
    const id = get().activeConversationId;
    if (!id) {
      set({ messages: [] });
      return;
    }
    try {
      const messages = await listChatMessages(root, id);
      if (epoch !== chatEpoch) return;
      set({ messages });
    } catch (err) {
      if (epoch === chatEpoch) fail(err);
    }
  },

  newConversation: async (root) => {
    const epoch = ++chatEpoch;
    try {
      const conversation = await createConversationRpc(root);
      if (epoch !== chatEpoch) return;
      set((state) => ({
        conversations: [conversation, ...state.conversations],
        activeConversationId: conversation.id,
        messages: [],
        chatLoaded: true,
      }));
    } catch (err) {
      if (epoch === chatEpoch) fail(err);
    }
  },

  selectConversation: async (root, id) => {
    if (get().activeConversationId === id) return;
    const epoch = ++chatEpoch;
    set({ activeConversationId: id, messages: [], streamError: null });
    try {
      const messages = await listChatMessages(root, id);
      if (epoch !== chatEpoch) return;
      set({ messages });
    } catch (err) {
      if (epoch === chatEpoch) fail(err);
    }
  },

  renameConversation: async (root, id, title) => {
    const trimmed = title.trim();
    try {
      await renameConversationRpc(root, id, trimmed);
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === id ? { ...c, title: trimmed } : c,
        ),
      }));
    } catch (err) {
      fail(err);
    }
  },

  deleteConversation: async (root, id) => {
    const epoch = ++chatEpoch;
    try {
      await deleteConversationRpc(root, id);
      if (epoch !== chatEpoch) return;
      const conversations = get().conversations.filter((c) => c.id !== id);
      const wasActive = get().activeConversationId === id;
      const next = conversations[0] ?? null;
      set({
        conversations,
        activeConversationId: wasActive ? (next?.id ?? null) : get().activeConversationId,
        ...(wasActive ? { messages: [] } : {}),
      });
      if (wasActive && next) {
        const messages = await listChatMessages(root, next.id);
        if (epoch !== chatEpoch) return;
        set({ messages });
      }
    } catch (err) {
      if (epoch === chatEpoch) fail(err);
    }
  },

  editMessage: async (root, id, content) => {
    try {
      await updateChatMessage(root, id, content);
      set((state) => ({
        messages: state.messages.map((m) =>
          m.id === id ? { ...m, content } : m,
        ),
      }));
    } catch (err) {
      fail(err);
      // Resync so the UI never drifts from the transcript on disk.
      await get().reloadMessages(root);
    }
  },

  deleteMessage: async (root, id) => {
    try {
      await deleteChatMessage(root, id);
      set((state) => ({
        messages: state.messages.filter((m) => m.id !== id),
      }));
    } catch (err) {
      fail(err);
      await get().reloadMessages(root);
    }
  },

  clearTranscript: async (root, conversationId) => {
    try {
      await clearChat(root, conversationId);
      set((state) => ({
        messages:
          state.activeConversationId === conversationId ? [] : state.messages,
        conversations: state.conversations.map((c) =>
          c.id === conversationId ? { ...c, messageCount: 0 } : c,
        ),
        lastContext: null,
      }));
    } catch (err) {
      fail(err);
    }
  },

  send: async (root, content) => {
    const text = content.trim();
    if (!text || get().streaming) return;
    const conversationId = get().activeConversationId;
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
      const turn = await chatStream({
        root,
        profileId: get().activeProfileId,
        requestId,
        content: text,
        conversationId,
        onChunk: (chunk) => {
          if (chunk.kind === "delta") {
            set((state) => ({ streamText: state.streamText + chunk.text }));
          } else if (chunk.kind === "error") {
            set({ streamError: chunk.message });
          }
        },
      });
      // A first send may have created (and titled) the conversation.
      if (!get().activeConversationId) {
        set({ activeConversationId: turn.conversationId });
      }
      // The transcript on disk is canonical (it may hold a partial reply
      // after an abort) — reload rather than trusting local state.
      await Promise.all([
        get().reloadConversations(root),
        get().reloadMessages(root),
      ]);
    } catch (err) {
      set({ streamError: formatTauriError(err) });
      // The turn may still have persisted (partial reply, or a freshly
      // created conversation). Resync without moving the selection.
      await get().reloadConversations(root);
      await get().reloadMessages(root);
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
      const context = await previewContext(
        root,
        question,
        get().activeConversationId,
      );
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
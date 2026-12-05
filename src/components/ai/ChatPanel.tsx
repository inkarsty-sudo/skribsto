/**
 * The book-aware chat: ask about the manuscript and the reply sees the
 * Story Bible, your Style DNA, and the passages FTS finds for the question —
 * all inside a token budget you can inspect before sending.
 */
import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  FileSearch,
  MessageSquarePlus,
  Pencil,
  Plus,
  Settings2,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useProject } from "../../stores/projectStore";
import { useAiStore } from "../../stores/aiStore";
import { useI18n } from "../../lib/i18n";
import { ProfileDialog } from "./ProfileDialog";

/**
 * One-click prompt sparks: the chat backend already injects the book's
 * context (Story Bible, Style DNA, matching passages), so a spark is just a
 * well-shaped question the author would otherwise have to type.
 */
const SPARKS: { labelKey: string; promptKey: string }[] = [
  { labelKey: "chat.sparkTwistLabel", promptKey: "chat.sparkTwist" },
  { labelKey: "chat.sparkSceneLabel", promptKey: "chat.sparkScene" },
  { labelKey: "chat.sparkDialogueLabel", promptKey: "chat.sparkDialogue" },
  { labelKey: "chat.sparkCharacterLabel", promptKey: "chat.sparkCharacter" },
  { labelKey: "chat.sparkTitleLabel", promptKey: "chat.sparkTitle" },
  { labelKey: "chat.sparkBlurbLabel", promptKey: "chat.sparkBlurb" },
  { labelKey: "chat.sparkOutlineLabel", promptKey: "chat.sparkOutline" },
  { labelKey: "chat.sparkContinuityLabel", promptKey: "chat.sparkContinuity" },
];

export function ChatPanel() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const profiles = useAiStore((s) => s.profiles);
  const profilesLoaded = useAiStore((s) => s.profilesLoaded);
  const activeProfileId = useAiStore((s) => s.activeProfileId);
  const setActiveProfile = useAiStore((s) => s.setActiveProfile);
  const loadProfiles = useAiStore((s) => s.loadProfiles);
  const messages = useAiStore((s) => s.messages);
  const conversations = useAiStore((s) => s.conversations);
  const activeConversationId = useAiStore((s) => s.activeConversationId);
  const selectConversation = useAiStore((s) => s.selectConversation);
  const newConversation = useAiStore((s) => s.newConversation);
  const renameConversation = useAiStore((s) => s.renameConversation);
  const deleteConversation = useAiStore((s) => s.deleteConversation);
  const editMessage = useAiStore((s) => s.editMessage);
  const deleteMessage = useAiStore((s) => s.deleteMessage);
  const streaming = useAiStore((s) => s.streaming);
  const streamText = useAiStore((s) => s.streamText);
  const streamError = useAiStore((s) => s.streamError);
  const send = useAiStore((s) => s.send);
  const cancel = useAiStore((s) => s.cancel);
  const clearTranscript = useAiStore((s) => s.clearTranscript);
  const ollama = useAiStore((s) => s.ollama);
  const detectOllama = useAiStore((s) => s.detectOllama);

  const styleDna = useAiStore((s) => s.styleDna);
  const styleDnaLoaded = useAiStore((s) => s.styleDnaLoaded);
  const loadStyleDna = useAiStore((s) => s.loadStyleDna);
  const saveStyleDna = useAiStore((s) => s.saveStyleDna);

  const [draft, setDraft] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteChat, setConfirmDeleteChat] = useState(false);
  const [renamingChat, setRenamingChat] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [inspectOpen, setInspectOpen] = useState(false);
  const lastContext = useAiStore((s) => s.lastContext);
  const inspect = useAiStore((s) => s.inspect);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadProfiles();
    void detectOllama();
    void loadStyleDna(current.root);
  }, [current.root, loadProfiles, detectOllama, loadStyleDna]);

  useEffect(() => {
    void useAiStore.getState().loadChat(current.root);
  }, [current.root]);

  // Keep the transcript pinned to the newest line — including right after
  // switching to another conversation.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamText, activeConversationId]);

  // A conversation switch or project change must not leave a stale edit or
  // rename form hanging over the wrong transcript.
  useEffect(() => {
    setEditingId(null);
    setRenamingChat(false);
    setConfirmDeleteChat(false);
  }, [activeConversationId, current.root]);

  const activeProfile =
    profiles.find((profile) => profile.id === activeProfileId) ?? null;
  const noProfiles = profilesLoaded && profiles.length === 0;

  const submit = () => {
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft("");
    void send(current.root, text);
  };

  /** Drop a spark prompt into the draft (appending, never clobbering). */
  const addSpark = (promptKey: string) => {
    const prompt = t(promptKey);
    setDraft((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${prompt}` : prompt));
  };

  const openInspect = () => {
    setInspectOpen(true);
    const question = draft.trim() || "the book so far";
    void inspect(current.root, question);
  };

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? null;

  const startRename = () => {
    if (!activeConversation) return;
    setRenameDraft(activeConversation.title);
    setRenamingChat(true);
  };

  const commitRename = () => {
    setRenamingChat(false);
    if (!activeConversationId) return;
    const title = renameDraft.trim();
    if (!title || title === activeConversation?.title) return;
    void renameConversation(current.root, activeConversationId, title);
  };

  const saveEdit = (id: string) => {
    const content = editDraft;
    setEditingId(null);
    void editMessage(current.root, id, content);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Conversation row: pick, create, rename, or delete chats */}
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
        {renamingChat ? (
          <>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === "Escape") {
                  setRenamingChat(false);
                }
              }}
              onBlur={commitRename}
              maxLength={80}
              className="min-w-0 flex-1 border-b border-edge bg-transparent py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
              placeholder={t("chat.renamePlaceholder")}
              aria-label={t("chat.renameChat")}
            />
            <button
              type="button"
              className="btn-icon !h-6 !w-6 shrink-0"
              onMouseDown={(e) => e.preventDefault()}
              onClick={commitRename}
              title={t("common.save")}
              aria-label={t("common.save")}
            >
              <Check className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button
              type="button"
              className="btn-icon !h-6 !w-6 shrink-0"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setRenamingChat(false)}
              title={t("common.cancel")}
              aria-label={t("common.cancel")}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </>
        ) : (
          <>
            <select
              className="min-w-0 flex-1 border-b border-edge bg-transparent py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
              value={activeConversationId ?? ""}
              onChange={(e) =>
                void selectConversation(current.root, e.target.value)
              }
              disabled={streaming || conversations.length === 0}
              title={t("chat.conversations")}
              aria-label={t("chat.conversations")}
            >
              {conversations.length === 0 ? (
                <option value="">{t("chat.noConversations")}</option>
              ) : (
                conversations.map((conversation) => (
                  <option key={conversation.id} value={conversation.id}>
                    {(conversation.title || t("chat.untitled")) +
                      (conversation.messageCount > 0
                        ? ` (${conversation.messageCount})`
                        : "")}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              className="btn-icon !h-6 !w-6 shrink-0 disabled:opacity-40"
              onClick={() => void newConversation(current.root)}
              disabled={streaming}
              title={t("chat.newChat")}
              aria-label={t("chat.newChat")}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button
              type="button"
              className="btn-icon !h-6 !w-6 shrink-0 disabled:opacity-40"
              onClick={startRename}
              disabled={!activeConversation || streaming}
              title={t("chat.renameChat")}
              aria-label={t("chat.renameChat")}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button
              type="button"
              className={
                "btn-icon !h-6 !w-6 shrink-0 disabled:opacity-40 " +
                (confirmDeleteChat ? "!text-danger" : "")
              }
              disabled={!activeConversation || streaming}
              title={
                confirmDeleteChat
                  ? t("chat.deleteChatConfirm")
                  : t("chat.deleteChat")
              }
              aria-label={t("chat.deleteChat")}
              onClick={() => {
                if (!confirmDeleteChat) {
                  setConfirmDeleteChat(true);
                  return;
                }
                if (activeConversationId) {
                  void deleteConversation(current.root, activeConversationId);
                }
                setConfirmDeleteChat(false);
              }}
              onBlur={() => setConfirmDeleteChat(false)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          </>
        )}
      </div>

      {/* Profile row */}
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
        <select
          className="min-w-0 flex-1 border-b border-edge bg-transparent py-0.5 text-xs text-muted focus:border-accent focus:outline-none"
          value={activeProfileId ?? ""}
          onChange={(e) => setActiveProfile(e.target.value || null)}
          title={t("chat.profileTip")}
          aria-label={t("chat.profileTip")}
        >
          <option value="">
            {noProfiles ? t("chat.noProfile") : t("chat.defaultProfile")}
          </option>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
              {profile.isDefault ? ` (${t("chat.default")})` : ""}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-icon !h-6 !w-6 shrink-0"
          onClick={() => setManageOpen(true)}
          title={t("chat.profiles")}
          aria-label={t("chat.profiles")}
        >
          <Settings2 className="h-3.5 w-3.5" aria-hidden />
        </button>
        {messages.length > 0 ? (
          <button
            type="button"
            className={
              "btn-icon !h-6 !w-6 shrink-0 " +
              (confirmClear ? "!text-danger" : "")
            }
            title={confirmClear ? t("chat.clearConfirm") : t("chat.clear")}
            aria-label={t("chat.clear")}
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              if (activeConversationId) {
                void clearTranscript(current.root, activeConversationId);
              }
              setConfirmClear(false);
            }}
            onBlur={() => setConfirmClear(false)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      {/* First-run hint */}
      {noProfiles ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2 text-[11px] leading-5 text-faint">
          <span>{t("chat.noProfileHint")}</span>
          <button
            type="button"
            className="btn-icon !h-6 !w-6 shrink-0"
            onClick={() => setManageOpen(true)}
            title={t("profiles.add")}
            aria-label={t("profiles.add")}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
          </button>
          {ollama?.running ? (
            <span className="italic">
              {t("chat.ollamaRunning").replace(
                "{n}",
                String(ollama.models.length || "some"),
              )}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Transcript */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {messages.length === 0 && !streaming ? (
          <p className="font-serif text-sm italic leading-6 text-faint">
            {t("chat.emptyHint")}
          </p>
        ) : null}

        {messages.map((message) => {
          const label =
            message.role === "user"
              ? t("chat.you")
              : (activeProfile?.name ?? t("chat.assistant"));
          const editing = editingId === message.id;
          return (
            <div key={message.id} className="group">
              <div className="flex items-center justify-between gap-2">
                <p className="label-caps min-w-0 flex-1 truncate text-faint">
                  {label}
                </p>
                {!editing ? (
                  <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                    {/* Only the author's own turns are editable: an edited
                        assistant message would be re-sent as model output
                        (backend enforces this too). */}
                    {message.role === "user" ? (
                      <button
                        type="button"
                        className="btn-icon !h-5 !w-5"
                        onClick={() => {
                          setEditingId(message.id);
                          setEditDraft(message.content);
                        }}
                        title={t("chat.editMessage")}
                        aria-label={t("chat.editMessage")}
                      >
                        <Pencil className="h-3 w-3" aria-hidden />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn-icon !h-5 !w-5"
                      onClick={() => void deleteMessage(current.root, message.id)}
                      title={t("chat.deleteMessage")}
                      aria-label={t("chat.deleteMessage")}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden />
                    </button>
                  </span>
                ) : null}
              </div>

              {editing ? (
                <div className="mt-0.5">
                  <textarea
                    autoFocus
                    rows={Math.min(16, Math.max(3, editDraft.split("\n").length + 1))}
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        saveEdit(message.id);
                      } else if (e.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                    aria-label={t("chat.editMessage")}
                    className="w-full resize-none border-b border-edge bg-transparent text-sm leading-6 text-ink focus:border-accent focus:outline-none"
                  />
                  <div className="mt-1 flex justify-end gap-1">
                    <button
                      type="button"
                      className="btn-icon !h-6 !w-6"
                      onClick={() => setEditingId(null)}
                      title={t("common.cancel")}
                      aria-label={t("common.cancel")}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn-icon !h-6 !w-6"
                      onClick={() => saveEdit(message.id)}
                      title={t("common.save")}
                      aria-label={t("common.save")}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                </div>
              ) : (
                <p
                  className={
                    "mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 " +
                    (message.role === "user" ? "text-ink" : "text-muted")
                  }
                >
                  {message.content}
                </p>
              )}

              {!editing && message.role !== "user" && message.contextTokens > 0 ? (
                <p className="mt-0.5 font-mono text-[10px] text-faint">
                  {t("chat.tokensInContext").replace(
                    "{n}",
                    message.contextTokens.toLocaleString("en-US"),
                  )}
                </p>
              ) : null}
            </div>
          );
        })}

        {streaming ? (
          <div>
            <p className="label-caps text-faint">
              {activeProfile?.name ?? t("chat.assistant")}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-muted">
              {streamText}
              <span className="ai-caret ml-0.5 inline-block">▍</span>
            </p>
          </div>
        ) : null}

        {streamError ? (
          <p className="text-xs leading-5 text-danger">{streamError}</p>
        ) : null}
      </div>

      {/* Inspect prompt drawer */}
      {inspectOpen ? (
        <div className="shrink-0 border-t border-edge px-3 py-2">
          <div className="flex items-center justify-between">
            <p className="label-caps">{t("chat.promptAsSent")}</p>
            <button
              type="button"
              className="btn-icon !h-6 !w-6"
              onClick={() => setInspectOpen(false)}
              title={t("chat.close")}
              aria-label={t("chat.close")}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          {lastContext ? (
            <>
              <ul className="mt-1.5 space-y-0.5">
                {lastContext.parts.map((part, index) => (
                  <li
                    key={`${part.kind}-${index}`}
                    className="flex items-baseline justify-between text-[11px]"
                  >
                    <span className="text-muted">{part.label}</span>
                    <span className="font-mono text-faint">
                      ≈ {part.tokens.toLocaleString("en-US")} tok
                    </span>
                  </li>
                ))}
                <li className="flex items-baseline justify-between border-t border-edge pt-0.5 text-[11px]">
                  <span className="text-muted">{t("chat.total")}</span>
                  <span className="font-mono text-faint">
                    ≈ {lastContext.estimatedTokens.toLocaleString("en-US")} tok
                  </span>
                </li>
              </ul>
              {lastContext.system ? (
                <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap border-t border-edge pt-1.5 font-mono text-[10px] leading-4 text-faint">
                  {lastContext.system}
                </pre>
              ) : null}
            </>
          ) : (
            <p className="mt-1 text-[11px] text-faint">{t("chat.assembling")}</p>
          )}
        </div>
      ) : null}

      {/* Style DNA */}
      <details className="shrink-0 border-t border-edge px-3 py-1.5">
        <summary className="label-caps cursor-pointer select-none text-faint">
          {t("chat.styleDna")}
        </summary>
        <StyleDnaEditor
          value={styleDna}
          loaded={styleDnaLoaded}
          onSave={(dna) => void saveStyleDna(current.root, dna)}
        />
      </details>

      {/* Composer */}
      <div className="shrink-0 border-t border-edge px-3 py-2">
        {/* One-click prompt sparks — horizontally scrollable, never
            pushing the composer out of the pane. */}
        <div
          className="mb-1.5 flex gap-1 overflow-x-auto pb-1"
          role="group"
          aria-label={t("chat.sparks")}
        >
          {SPARKS.map((spark) => (
            <button
              key={spark.promptKey}
              type="button"
              className="shrink-0 rounded-full border border-edge px-2 py-0.5 text-[10px] text-muted transition-colors hover:border-accent hover:text-ink"
              title={t(spark.promptKey)}
              onClick={() => addSpark(spark.promptKey)}
            >
              {t(spark.labelKey)}
            </button>
          ))}
        </div>
        <textarea
          rows={3}
          value={draft}
          placeholder={
            noProfiles
              ? t("chat.placeholderNoProfile")
              : t("chat.placeholder")
          }
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          className="w-full resize-none bg-transparent text-sm leading-6 text-ink placeholder:text-faint focus:outline-none"
        />
        <div className="mt-1 flex items-center justify-between">
          <button
            type="button"
            className="btn-icon !h-6 !w-6"
            onClick={openInspect}
            title={t("chat.inspectPrompt")}
            aria-label={t("chat.inspectPrompt")}
          >
            <FileSearch className="h-3.5 w-3.5" aria-hidden />
          </button>
          <div className="flex items-center gap-1">
            {streaming ? (
              <button
                type="button"
                className="btn-icon !h-6 !w-6 !text-danger"
                onClick={cancel}
                title={t("chat.stop")}
                aria-label={t("chat.stop")}
              >
                <Square className="h-3 w-3" aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                className="btn-icon !h-6 !w-6"
                onClick={submit}
                disabled={!draft.trim()}
                title={t("chat.send")}
                aria-label={t("chat.send")}
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>

      <ProfileDialog open={manageOpen} onOpenChange={setManageOpen} />
    </div>
  );
}

function StyleDnaEditor({
  value,
  loaded,
  onSave,
}: {
  value: string;
  loaded: boolean;
  onSave: (dna: string) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(value);
  const [wasLoaded, setWasLoaded] = useState(loaded);
  if (loaded && !wasLoaded) {
    setWasLoaded(true);
    setDraft(value);
  }
  return (
    <div className="mt-1.5">
      <textarea
        rows={3}
        value={draft}
        placeholder={t("chat.dnaPlaceholder")}
        onChange={(e) => setDraft(e.target.value)}
        className="w-full resize-none border-b border-edge bg-transparent py-1 text-xs leading-5 text-muted placeholder:text-faint focus:border-accent focus:outline-none"
      />
      <div className="mt-1 flex justify-end">
        <button
          type="button"
          className="btn-icon !h-6 !w-6"
          disabled={draft.trim() === value}
          onClick={() => onSave(draft)}
          title={t("chat.saveDna")}
          aria-label={t("chat.saveDna")}
        >
          <Check className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
}
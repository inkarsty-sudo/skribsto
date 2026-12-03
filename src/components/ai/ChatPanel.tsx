/**
 * The book-aware chat: ask about the manuscript and the reply sees the
 * Story Bible, your Style DNA, and the passages FTS finds for the question —
 * all inside a token budget you can inspect before sending.
 */
import { useEffect, useRef, useState } from "react";
import { useProject } from "../../stores/projectStore";
import { useAiStore } from "../../stores/aiStore";
import { ProfileDialog } from "./ProfileDialog";

export function ChatPanel() {
  const current = useProject((s) => s.current)!;
  const profiles = useAiStore((s) => s.profiles);
  const profilesLoaded = useAiStore((s) => s.profilesLoaded);
  const activeProfileId = useAiStore((s) => s.activeProfileId);
  const setActiveProfile = useAiStore((s) => s.setActiveProfile);
  const loadProfiles = useAiStore((s) => s.loadProfiles);
  const messages = useAiStore((s) => s.messages);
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

  // Keep the transcript pinned to the newest line.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamText]);

  const activeProfile =
    profiles.find((profile) => profile.id === activeProfileId) ?? null;
  const noProfiles = profilesLoaded && profiles.length === 0;

  const submit = () => {
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft("");
    void send(current.root, text);
  };

  const openInspect = () => {
    setInspectOpen(true);
    const question = draft.trim() || "the book so far";
    void inspect(current.root, question);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Profile row */}
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
        <select
          className="min-w-0 flex-1 border-b border-edge bg-transparent py-0.5 text-xs text-muted focus:border-accent focus:outline-none"
          value={activeProfileId ?? ""}
          onChange={(e) => setActiveProfile(e.target.value || null)}
          title="Profile used for the next message"
        >
          <option value="">
            {noProfiles ? "no profile yet" : "default profile"}
          </option>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
              {profile.isDefault ? " (default)" : ""}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-text shrink-0 !px-1 !py-0 text-[11px]"
          onClick={() => setManageOpen(true)}
        >
          manage
        </button>
        {messages.length > 0 ? (
          <button
            type="button"
            className={
              "btn-text shrink-0 !px-1 !py-0 text-[11px] " +
              (confirmClear ? "!text-danger" : "")
            }
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              void clearTranscript(current.root);
              setConfirmClear(false);
            }}
            onBlur={() => setConfirmClear(false)}
          >
            {confirmClear ? "clear all?" : "clear"}
          </button>
        ) : null}
      </div>

      {/* First-run hint */}
      {noProfiles ? (
        <div className="shrink-0 border-b border-edge px-3 py-2 text-[11px] leading-5 text-faint">
          No provider yet.{" "}
          <button
            type="button"
            className="btn-text !px-0 text-[11px]"
            onClick={() => setManageOpen(true)}
          >
            Add one
          </button>
          {ollama?.running ? (
            <span>
              {" "}
              — Ollama is running locally with {ollama.models.length || "some"}{" "}
              model{ollama.models.length === 1 ? "" : "s"}; it needs no key.
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Transcript */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {messages.length === 0 && !streaming ? (
          <p className="font-serif text-sm italic leading-6 text-faint">
            Ask about the book. Replies see the Story Bible, your Style DNA,
            and the passages that match — within a token budget you can
            inspect.
          </p>
        ) : null}

        {messages.map((message) =>
          message.role === "user" ? (
            <div key={message.id}>
              <p className="label-caps text-faint">You</p>
              <p className="mt-0.5 whitespace-pre-wrap text-sm leading-6 text-ink">
                {message.content}
              </p>
            </div>
          ) : (
            <div key={message.id}>
              <p className="label-caps text-faint">
                {activeProfile?.name ?? "assistant"}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap text-sm leading-6 text-muted">
                {message.content}
              </p>
              {message.contextTokens > 0 ? (
                <p className="mt-0.5 font-mono text-[10px] text-faint">
                  ≈ {message.contextTokens.toLocaleString("en-US")} tokens in
                  context
                </p>
              ) : null}
            </div>
          ),
        )}

        {streaming ? (
          <div>
            <p className="label-caps text-faint">
              {activeProfile?.name ?? "assistant"}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm leading-6 text-muted">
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
            <p className="label-caps">The prompt, as sent</p>
            <button
              type="button"
              className="btn-text !px-1 !py-0 text-[11px]"
              onClick={() => setInspectOpen(false)}
            >
              close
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
                  <span className="text-muted">Total</span>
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
            <p className="mt-1 text-[11px] text-faint">assembling…</p>
          )}
        </div>
      ) : null}

      {/* Style DNA */}
      <details className="shrink-0 border-t border-edge px-3 py-1.5">
        <summary className="label-caps cursor-pointer select-none text-faint">
          Style DNA
        </summary>
        <StyleDnaEditor
          value={styleDna}
          loaded={styleDnaLoaded}
          onSave={(dna) => void saveStyleDna(current.root, dna)}
        />
      </details>

      {/* Composer */}
      <div className="shrink-0 border-t border-edge px-3 py-2">
        <textarea
          rows={3}
          value={draft}
          placeholder={
            noProfiles
              ? "add a provider first — then ask anything about the book"
              : "Ask about the book… (Enter sends, Shift+Enter newline)"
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
            className="btn-text !px-0 text-[11px]"
            onClick={openInspect}
          >
            inspect prompt
          </button>
          {streaming ? (
            <button
              type="button"
              className="btn-text !px-0 text-[11px] !text-danger"
              onClick={cancel}
            >
              stop
            </button>
          ) : (
            <button
              type="button"
              className="btn-text !px-0 text-[11px]"
              onClick={submit}
              disabled={!draft.trim()}
            >
              send
            </button>
          )}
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
        placeholder={
          "The book's voice in a few lines — POV, tense, rhythm, taboos.\nInjected into every prompt."
        }
        onChange={(e) => setDraft(e.target.value)}
        className="w-full resize-none border-b border-edge bg-transparent py-1 text-xs leading-5 text-muted placeholder:text-faint focus:border-accent focus:outline-none"
      />
      <div className="mt-1 flex justify-end">
        <button
          type="button"
          className="btn-text !px-0 text-[11px]"
          disabled={draft.trim() === value}
          onClick={() => onSave(draft)}
        >
          Save DNA
        </button>
      </div>
    </div>
  );
}
/**
 * Read-aloud: speaks the open scene — or just the selection — with the
 * system's speech synthesis, so you can proofread by ear. Offline and
 * dependency-free (Web Speech API); stops on a second press, on document
 * switch and on unmount. Gracefully reports when the platform has no
 * speech synthesis (some minimal Linux setups).
 */
import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { extractPlain } from "./proseDecoration";
import { getView } from "./viewRegistry";

const LOCAUSES: Record<string, string> = { en: "en-US", fr: "fr-FR" };

export function ReadAloudButton() {
  const { t, lang } = useI18n();
  const selectedId = useProject((s) => s.selectedId);
  const [speaking, setSpeaking] = useState(false);
  const utterRef = useRef<SpeechSynthesisUtterance | null>(null);
  const synthRef = useRef<SpeechSynthesis | null>(null);
  if (typeof window !== "undefined" && window.speechSynthesis) {
    synthRef.current = window.speechSynthesis;
  }

  // Leaving the document silences it — the text we were reading is gone.
  useEffect(() => {
    setSpeaking(false);
    utterRef.current = null;
    synthRef.current?.cancel();
  }, [selectedId]);

  useEffect(
    () => () => {
      utterRef.current = null;
      synthRef.current?.cancel();
    },
    [],
  );

  const toggle = () => {
    const synth = synthRef.current;
    if (!synth) {
      useUI.getState().toast("error", t("tts.unavailable"));
      return;
    }
    if (speaking) {
      utterRef.current = null;
      synth.cancel();
      setSpeaking(false);
      return;
    }
    const view = selectedId ? getView(selectedId) : undefined;
    if (!view) return;
    const { from, to } = view.state.selection;
    const text =
      from !== to
        ? view.state.doc.textBetween(from, to, " ")
        : extractPlain(view.state.doc).text;
    if (!text.trim()) return;

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = LOCAUSES[lang] ?? "en-US";
    utter.onend = () => {
      if (utterRef.current === utter) {
        utterRef.current = null;
        setSpeaking(false);
      }
    };
    utter.onerror = () => {
      if (utterRef.current === utter) {
        utterRef.current = null;
        setSpeaking(false);
      }
    };
    synth.cancel();
    utterRef.current = utter;
    setSpeaking(true);
    // Some engines drop an utterance queued in the same tick as cancel().
    window.setTimeout(() => {
      if (utterRef.current === utter) synth.speak(utter);
    }, 60);
  };

  const label = speaking ? t("tts.stop") : t("tts.read");
  return (
    <button
      type="button"
      className="btn-icon !h-6 !w-6"
      aria-label={label}
      title={label}
      onClick={toggle}
    >
      {speaking ? (
        <Square className="h-3.5 w-3.5" aria-hidden />
      ) : (
        <Play className="h-3.5 w-3.5" aria-hidden />
      )}
    </button>
  );
}

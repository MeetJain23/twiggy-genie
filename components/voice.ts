"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GenieMessage } from "@/lib/agent/types";

/** The parts of the browser's speech recognition that we use. TypeScript has no types for it. */
type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: (event: {
    results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export type VoiceLanguage = "en-IN" | "hi-IN";

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it in the browser's site settings.",
  "service-not-allowed": "Speech input is not available in this browser.",
  "audio-capture": "No microphone was found.",
  network: "Speech input needs an internet connection.",
};

/** Listens for one sentence at a time and hands over the final text. */
export function useVoice(onHeard: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState("");
  const [problem, setProblem] = useState("");
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const active = useRef<Recognition | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;

  useEffect(() => {
    const w = window as SpeechWindow;
    setSupported(Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition));
    return () => {
      active.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const toggle = useCallback(() => {
    if (active.current) return active.current.stop();
    const w = window as SpeechWindow;
    const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Speech) return;
    // Genie must not hear its own voice.
    window.speechSynthesis?.cancel();
    const recognition = new Speech();
    let final = "";
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      const all = Array.from(results);
      setPartial(all.map((r) => r[0]?.transcript ?? "").join(" "));
      final = all
        .filter((r) => r.isFinal)
        .map((r) => r[0]?.transcript ?? "")
        .join(" ");
    };
    recognition.onerror = ({ error }) => setProblem(PROBLEMS[error] ?? "");
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      setPartial("");
      if (final.trim()) heard.current(final.trim());
    };
    active.current = recognition;
    setProblem("");
    setListening(true);
    recognition.start();
  }, [language]);

  const clearProblem = useCallback(() => setProblem(""), []);

  return { supported, listening, partial, problem, clearProblem, language, setLanguage, toggle };
}

/** What Genie says aloud. A summary is always read with its total, before asking for a yes. */
export function spokenReply(message: GenieMessage) {
  const lines: string[] = [];
  for (const part of message.parts) {
    if (part.type === "text") lines.push(part.text);
    if (part.type === "data-question") lines.push(part.data.options.join(", "));
    if (part.type === "data-preview") {
      const { items, restaurant, total_inr } = part.data;
      const list = items.map((i) => `${i.quantity} ${i.name}`).join(", ");
      lines.push(
        `${list}, from ${restaurant?.name}. Total ${total_inr} rupees. Say yes to order, or no.`,
      );
    }
  }
  return lines.join(" ").replaceAll("₹", "rupees ");
}

export function speak(text: string) {
  const synth = window.speechSynthesis;
  if (!synth || !text) return;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = /\p{Script=Devanagari}/u.test(text) ? "hi-IN" : "en-IN";
  synth.speak(utterance);
}

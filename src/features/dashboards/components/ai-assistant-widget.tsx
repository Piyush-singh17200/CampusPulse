"use client";

import { Bot, LoaderCircle, Mic, MicOff, Send, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

type ChatMessage = {
  id: string;
  sender: "user" | "assistant";
  text: string;
  links?: Array<{ label: string; href: string }>;
};

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AiAssistantWidget() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "assistant",
      text: "Hi! I am the CampusPulse Assistant. Ask about upcoming events, registrations, deadlines, attendance, or messages — by text or voice.",
    },
  ]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [transcribing, setTranscribing] = useState(false);
  const idCounterRef = useRef(0);

  useEffect(() => {
    return () => {
      mediaRecorderRef.current?.stop();
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function speakText(text: string) {
    if (!speakReplies || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  }

  async function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || loading) return;

    idCounterRef.current += 1;
    const userMsg: ChatMessage = {
      id: `u-${idCounterRef.current}`,
      sender: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);
    setVoiceNote(null);

    try {
      const history = messages
        .filter((m) => m.id !== "welcome")
        .slice(-10)
        .map((m) => ({
          role: m.sender === "user" ? ("user" as const) : ("assistant" as const),
          content: m.text.slice(0, 1800),
        }));
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, history }),
      });
      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        links?: Array<{ label: string; href: string }>;
      };
      const replyText = data.reply ?? data.error ?? "I could not process that request.";
      idCounterRef.current += 1;
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${idCounterRef.current}`,
          sender: "assistant",
          text: replyText,
          links: data.links,
        },
      ]);
      speakText(replyText);
    } catch {
      idCounterRef.current += 1;
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${idCounterRef.current}`,
          sender: "assistant",
          text: "Network error while contacting the assistant. Please try again.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function transcribeAndSend(blob: Blob, mimeType: string) {
    setTranscribing(true);
    setVoiceNote("Transcribing voice…");
    try {
      const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm";
      const form = new FormData();
      form.append("audio", new File([blob], `voice.${ext}`, { type: mimeType || "audio/webm" }));
      const res = await fetch("/api/assistant/transcribe", { method: "POST", body: form });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) {
        setVoiceNote(
          data.error ?? "Could not hear clearly. Please try again or type your question.",
        );
        return;
      }
      setVoiceNote(null);
      setInput(data.text);
      await sendMessage(data.text);
    } catch {
      setVoiceNote("Network error while transcribing voice. Please try again.");
    } finally {
      setTranscribing(false);
    }
  }

  async function toggleVoiceInput() {
    if (listening) {
      mediaRecorderRef.current?.stop();
      setListening(false);
      return;
    }

    if (transcribing || loading) return;

    if (typeof window !== "undefined" && !window.isSecureContext) {
      setVoiceNote("Microphone requires HTTPS or localhost.");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setVoiceNote("Voice input is not supported in this browser. Please type your question.");
        return;
      }
      setVoiceNote(null);
      const recognition = new Ctor();
      recognition.lang = "en-US";
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        const transcript = last?.[0]?.transcript ?? "";
        if (transcript) setInput(transcript);
      };
      recognition.onerror = () => {
        setListening(false);
        setVoiceNote("Could not capture microphone audio. Check microphone permissions.");
      };
      recognition.onend = () => setListening(false);
      setListening(true);
      recognition.start();
      return;
    }

    setVoiceNote(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        if (chunks.length > 0) {
          const mime = recorder.mimeType || "audio/webm";
          void transcribeAndSend(new Blob(chunks, { type: mime }), mime);
        }
      };

      recorder.start();
      setListening(true);
      setVoiceNote("Listening… click the mic again to send.");
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setVoiceNote(
          "Microphone access was denied. Allow mic permission in your browser address bar.",
        );
      } else if (name === "NotFoundError") {
        setVoiceNote("No microphone was found on this device.");
      } else {
        setVoiceNote("Could not start microphone recording. Check mic permissions and retry.");
      }
      setListening(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-40">
      {open ? (
        <div
          role="dialog"
          aria-label="CampusPulse AI Assistant"
          className="flex h-[460px] w-[min(92vw,380px)] flex-col overflow-hidden rounded-2xl border border-line-strong bg-paper shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-line bg-ink px-4 py-3 text-paper">
            <div className="flex items-center gap-2">
              <Bot className="size-4 text-signal" />
              <span className="text-xs font-bold tracking-wide">CampusPulse AI Assistant</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !speakReplies;
                  setSpeakReplies(next);
                  if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
                    window.speechSynthesis.cancel();
                  }
                }}
                title={speakReplies ? "Mute voice replies" : "Speak replies aloud"}
                aria-label={speakReplies ? "Mute voice replies" : "Speak replies aloud"}
                className="cursor-pointer rounded p-1.5 text-paper/80 hover:bg-paper/10 hover:text-paper"
              >
                {speakReplies ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close assistant"
                className="cursor-pointer rounded p-1.5 text-paper/80 hover:bg-paper/10 hover:text-paper"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto bg-canvas/50 p-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={cn(
                  "max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-5",
                  msg.sender === "user"
                    ? "ml-auto bg-forest text-paper"
                    : "border border-line bg-paper text-ink",
                )}
              >
                <p>{msg.text}</p>
                {msg.links?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {msg.links.map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setOpen(false)}
                        className="rounded border border-forest/30 bg-forest-soft/50 px-2 py-0.5 text-[11px] font-semibold text-forest hover:bg-forest-soft"
                      >
                        {link.label}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            {loading ? (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-paper px-3 py-2 text-xs text-muted">
                <LoaderCircle className="size-3.5 animate-spin" />
                Checking CampusPulse...
              </div>
            ) : null}
          </div>

          <div className="border-t border-line bg-paper p-3">
            {voiceNote ? <p className="mb-2 text-[11px] text-signal">{voiceNote}</p> : null}
            <div className="mb-2 flex flex-wrap gap-1">
              {["Upcoming events", "Unread messages", "Mark attendance"].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => void sendMessage(chip)}
                  className="cursor-pointer rounded-full border border-line bg-canvas px-2.5 py-1 text-[10px] font-semibold text-ink-soft hover:border-forest"
                >
                  {chip}
                </button>
              ))}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage(input);
              }}
              className="flex items-center gap-1.5"
            >
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={loading || transcribing}
                aria-label={listening ? "Stop and send voice input" : "Start voice input"}
                className={cn(
                  "flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border disabled:opacity-60",
                  listening
                    ? "border-signal bg-signal text-paper"
                    : "border-line-strong bg-canvas text-ink hover:border-forest",
                )}
              >
                {transcribing ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : listening ? (
                  <MicOff className="size-4" />
                ) : (
                  <Mic className="size-4" />
                )}
              </button>
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={
                  transcribing
                    ? "Transcribing voice..."
                    : listening
                      ? "Listening... click mic to send"
                      : "Ask anything..."
                }
                maxLength={600}
                className="h-9 min-w-0 flex-1 rounded-md border border-line-strong bg-paper px-3 text-xs text-ink focus:border-forest focus:outline-none"
              />
              <Button type="submit" size="sm" disabled={loading || !input.trim()}>
                <Send className="size-3.5" />
              </Button>
            </form>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex cursor-pointer items-center gap-2 rounded-full bg-ink px-4 py-3 text-xs font-bold text-paper shadow-lg transition-transform hover:scale-[1.02]"
        >
          <Bot className="size-4 text-signal" />
          <span>AI Assistant</span>
        </button>
      )}
    </div>
  );
}

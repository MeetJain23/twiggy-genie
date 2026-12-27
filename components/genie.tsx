"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { GenieMessage, ToolTrace } from "@/lib/agent/types";
import type { CartView } from "@/lib/core/cart";
import { api, messageOf } from "./api";
import type { ProfileView } from "./profile-form";
import { CartTicket, OrderTicket, PreviewTicket } from "./ticket";
import { speak, spokenReply, useVoice } from "./voice";

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read a menu",
  add_to_cart: "Changed the cart",
  view_cart: "Checked the cart",
  preview_order: "Prepared the summary",
  place_order: "Placed the order",
  track_order: "Checked the order",
  cancel_order: "Cancelled the order",
};

type Props = {
  chat: { id: string; pending_confirmation_id: string | null; messages: GenieMessage[] } | null;
  cart: CartView;
  profile: ProfileView;
  start: { greeting: string; ideas: string[] };
};

export function Genie(props: Props) {
  const [chat, setChat] = useState(props.chat);
  const [id, setId] = useState(() => props.chat?.id ?? crypto.randomUUID());
  return (
    <Conversation
      key={id}
      id={id}
      messages={chat?.messages ?? []}
      pending={chat?.pending_confirmation_id ?? null}
      cart={props.cart}
      profile={props.profile}
      start={props.start}
      onNew={() => {
        setChat(null);
        setId(crypto.randomUUID());
      }}
    />
  );
}

function Conversation({
  id,
  messages: initial,
  pending: initialPending,
  cart: initialCart,
  profile,
  start,
  onNew,
}: {
  id: string;
  messages: GenieMessage[];
  pending: string | null;
  cart: CartView;
  profile: ProfileView;
  start: Props["start"];
  onNew: () => void;
}) {
  const [text, setText] = useState("");
  const [cart, setCart] = useState(initialCart);
  const [pending, setPending] = useState(initialPending);
  const [problem, setProblem] = useState("");
  const end = useRef<HTMLDivElement>(null);
  /** A spoken message gets a spoken answer. A typed one stays silent. */
  const spoke = useRef(false);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<GenieMessage>({
        api: "/api/chat",
        prepareSendMessagesRequest: ({ messages, body }) => {
          const last = messages.at(-1)?.parts.find((p) => p.type === "text");
          return { body: { chat_id: id, text: last?.type === "text" ? last.text : "", ...body } };
        },
      }),
    [id],
  );
  const { messages, sendMessage, status } = useChat<GenieMessage>({
    id,
    messages: initial,
    transport,
    onData: (part) => {
      if (part.type === "data-cart") setCart(part.data);
      if (part.type === "data-state") setPending(part.data.pending_confirmation_id);
    },
    onFinish: ({ message }) => {
      if (spoke.current) speak(spokenReply(message));
    },
    onError: () =>
      setProblem("Genie could not answer. Check your connection and try again in a minute."),
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  function send(message: string, confirm?: string, byVoice = false) {
    if (busy || message.trim() === "") return;
    spoke.current = byVoice;
    window.speechSynthesis?.cancel();
    voice.clearProblem();
    setProblem("");
    setText("");
    sendMessage({ text: message.trim() }, confirm ? { body: { confirm } } : undefined);
  }

  const voice = useVoice((heard) => send(heard, undefined, true));

  function submit(event: FormEvent) {
    event.preventDefault();
    send(text);
  }

  async function emptyCart() {
    try {
      setCart(await api<CartView>("/api/cart", "DELETE"));
      setPending(null);
    } catch (e) {
      setProblem(messageOf(e));
    }
  }

  async function signOut() {
    await api("/api/auth/sign-out", "POST", {}).catch(() => {});
    window.location.assign("/");
  }

  return (
    <div className="app">
      <header className="bar">
        <strong>Twiggy Genie</strong>
        <span className="where">
          {profile.address}, {profile.city}
        </span>
        <button type="button" onClick={onNew} disabled={busy}>
          New chat
        </button>
        <Link href="/profile">Profile</Link>
        <button type="button" onClick={signOut}>
          Sign out
        </button>
      </header>
      <div className="columns">
        <main className="talk">
          <div className="messages" aria-live="polite">
            {messages.length === 0 && (
              <div className="start">
                <h1>{start.greeting}</h1>
                <div className="ideas">
                  {start.ideas.map((idea) => (
                    <button className="idea" type="button" key={idea} onClick={() => send(idea)}>
                      {idea}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <Bubble
                key={message.id}
                message={message}
                last={index === messages.length - 1}
                pending={busy ? null : pending}
                onSend={send}
              />
            ))}
            {status === "submitted" && <p className="muted waiting">Genie is thinking</p>}
            {(problem || voice.problem) && (
              <p className="error" role="alert">
                {problem || voice.problem}
              </p>
            )}
            <div ref={end} />
          </div>
          <form className="composer" onSubmit={submit}>
            {voice.supported && (
              <>
                <button
                  className={voice.listening ? "button mic on" : "button quiet mic"}
                  type="button"
                  onClick={voice.toggle}
                  disabled={busy}
                  aria-pressed={voice.listening}
                >
                  {voice.listening ? "Stop" : "Speak"}
                </button>
                <button
                  className="button quiet lang"
                  type="button"
                  onClick={() => voice.setLanguage(voice.language === "en-IN" ? "hi-IN" : "en-IN")}
                  disabled={voice.listening}
                  aria-label={`Speech language: ${voice.language === "en-IN" ? "English" : "Hindi"}. Press to switch.`}
                >
                  {voice.language === "en-IN" ? "EN" : "हि"}
                </button>
              </>
            )}
            <input
              value={voice.listening ? voice.partial : text}
              readOnly={voice.listening}
              onChange={(e) => setText(e.target.value)}
              placeholder={voice.listening ? "Listening" : "Tell Genie what you want"}
              aria-label="Message"
              maxLength={1000}
              autoComplete="off"
            />
            <button className="button" type="submit" disabled={busy || text.trim() === ""}>
              Send
            </button>
          </form>
        </main>
        <aside className={cart.items.length === 0 ? "side empty" : "side"}>
          <CartTicket cart={cart} onClear={emptyCart} />
        </aside>
      </div>
    </div>
  );
}

function Bubble({
  message,
  last,
  pending,
  onSend,
}: {
  message: GenieMessage;
  last: boolean;
  pending: string | null;
  onSend: (text: string, confirm?: string) => void;
}) {
  if (message.role === "user") {
    return (
      <div className="message user">
        {message.parts.map((p) => (p.type === "text" ? <p key="text">{p.text}</p> : null))}
      </div>
    );
  }
  const tools = message.parts.flatMap((p) => (p.type === "data-tool" ? [p.data] : []));
  return (
    <div className="message">
      {tools.length > 0 && <Trace tools={tools} />}
      {message.parts.map((part, i) => {
        const key = `${part.type}-${i}`;
        if (part.type === "text") return <p key={key}>{part.text}</p>;
        if (part.type === "data-order") return <OrderTicket key={key} initial={part.data} />;
        if (part.type === "data-question") {
          return (
            <div className="ideas" key={key}>
              {part.data.options.map((option) => (
                <button
                  className="idea"
                  type="button"
                  key={option}
                  disabled={!last}
                  onClick={() => onSend(option)}
                >
                  {option}
                </button>
              ))}
            </div>
          );
        }
        if (part.type === "data-preview") {
          const { confirmation_id } = part.data;
          return (
            <PreviewTicket
              key={key}
              preview={part.data}
              active={confirmation_id === pending}
              onConfirm={() => onSend("Yes, place the order", confirmation_id)}
              onReject={() => onSend("No")}
            />
          );
        }
        return null;
      })}
    </div>
  );
}

/** Ids mean nothing to a reader, so only the choices are shown, such as "max price: 150". */
const choices = (input: unknown) =>
  Object.entries(input ?? {})
    .filter(([key]) => !key.endsWith("_id"))
    .map(([key, value]) => `${key.replaceAll("_", " ")}: ${[value].flat().join(", ")}`)
    .join(", ");

/** One quiet line that stays closed until the reader opens it. */
function Trace({ tools }: { tools: ToolTrace[] }) {
  const running = tools.find((t) => t.status === "running");
  return (
    <details className="trace">
      <summary className={running ? "waiting" : ""}>
        {running ? `${TOOL_LABELS[running.name] ?? running.name}...` : "How Genie did this"}
      </summary>
      <ol>
        {tools.map((t, i) => (
          <li key={`${t.name}-${i.toString()}`} className={t.status}>
            {TOOL_LABELS[t.name] ?? t.name}. {t.summary}
            <small>{[t.name, choices(t.input)].filter(Boolean).join(" with ")}</small>
          </li>
        ))}
      </ol>
    </details>
  );
}

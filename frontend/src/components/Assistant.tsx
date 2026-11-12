import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import InputOrbs from "./InputOrbs";
import { assistantProvider } from "../services/provider";
import type { AssistantProvider, ChatMessage } from "../types/types";
import { useAssistantChat } from "../hooks/useAssistantChat";

const AUTHOR: Record<ChatMessage["role"], string> = {
  user: "Вы",
  assistant: "Ассистент МТС",
};

const SCROLL_BOTTOM_THRESHOLD = 24;

interface AssistantProps {
  provider?: AssistantProvider;
}

export default function Assistant({ provider = assistantProvider }: AssistantProps) {
  const { messages, status, error, send, retry } = useAssistantChat(provider);
  const [draft, setDraft] = useState("");
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const historyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLFormElement>(null);
  const isAtBottomRef = useRef(true);

  const started = messages.length > 0;
  const waiting = status === "waiting";
  const canSend = draft.trim().length > 0 && !waiting;

  useEffect(() => {
    const el = historyRef.current;
    if (!el) return;

    const handleScroll = () => {
      const distanceFromBottom =
        el.scrollHeight - el.scrollTop - el.clientHeight;

      const awayFromBottom =
        el.scrollHeight > el.clientHeight &&
        distanceFromBottom > SCROLL_BOTTOM_THRESHOLD;

      isAtBottomRef.current = !awayFromBottom;
      setShowScrollToBottom(started && awayFromBottom);
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();

    return () => {
      el.removeEventListener("scroll", handleScroll);
    };
  }, [started]);

  useEffect(() => {
    const el = historyRef.current;
    if (!el || !isAtBottomRef.current) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    el.scrollTo({
      top: el.scrollHeight,
      behavior: reduce ? "auto" : "smooth",
    });
  }, [messages, status]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  const submit = () => {
    if (send(draft)) {
      setDraft("");
      isAtBottomRef.current = true;
    }
  };

  const scrollToBottom = () => {
    const el = historyRef.current;
    if (!el) return;

    isAtBottomRef.current = true;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    el.scrollTo({
      top: el.scrollHeight,
      behavior: reduce ? "auto" : "smooth",
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  return (
    <main className={`assistant-page ${started ? "assistant-page--chat" : "assistant-page--empty"}`}>
      <InputOrbs anchorRef={composerRef} active={!started} />

      <div
        ref={historyRef}
        className="assistant-chat-history"
        role="log"
        aria-label="Диалог с ассистентом"
        aria-live="polite"
        aria-busy={waiting}
      >
        <div className="assistant-messages">
          {messages.map((message) => (
            <div key={message.id} className={`assistant-message assistant-message--${message.role}`}>
              <div className="assistant-message-content">
                <span className="assistant-message-author">{AUTHOR[message.role]}</span>
                <div className="assistant-message-bubble">{message.text}</div>
              </div>
            </div>
          ))}

          {waiting && (
            <div className="assistant-message assistant-message--assistant">
              <div className="assistant-message-content">
                <span className="assistant-message-author">{AUTHOR.assistant}</span>
                <div className="assistant-message-bubble assistant-typing">
                  <span className="assistant-sr-only">Ассистент отвечает</span>
                  <span className="assistant-typing-dot" aria-hidden="true" />
                  <span className="assistant-typing-dot" aria-hidden="true" />
                  <span className="assistant-typing-dot" aria-hidden="true" />
                </div>
              </div>
            </div>
          )}

          {status === "failed" && error && (
            <div className="assistant-error" role="alert">
              <span>{error}</span>
              <button type="button" className="assistant-retry" onClick={retry}>
                Повторить
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="assistant-composer-area">
        {started && (
          <button
            type="button"
            className="assistant-scroll-bottom"
            data-visible={showScrollToBottom}
            aria-label="Перейти к последнему сообщению"
            aria-hidden={!showScrollToBottom}
            tabIndex={showScrollToBottom ? 0 : -1}
            disabled={!showScrollToBottom}
            onClick={scrollToBottom}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 5V19M6 13L12 19L18 13"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}

        <h1 className="assistant-empty-title" aria-hidden={started}>
          Чем могу помочь?
        </h1>

        <form ref={composerRef} className="assistant-composer" onSubmit={handleSubmit}>
          <label className="assistant-sr-only" htmlFor="assistant-input">
            Ваш вопрос
          </label>
          <textarea
            id="assistant-input"
            ref={inputRef}
            rows={1}
            value={draft}
            placeholder="Напишите свой вопрос..."
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button type="submit" className="assistant-send" disabled={!canSend} aria-label="Отправить сообщение">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>

        <p className="assistant-disclaimer">Ассистент может ошибаться. Проверяйте важную информацию.</p>
      </div>
    </main>
  );
}
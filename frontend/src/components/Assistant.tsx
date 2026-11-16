import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import InputOrbs from "./InputOrbs";
import AssistantMascot, { type MascotEmotion } from "./AssistantMascot";
import LeadRequest from "./LeadRequest";
import { assistantProvider } from "../services/provider";
import type { AssistantProvider, ChatMessage } from "../types/types";
import { useAssistantChat } from "../hooks/useAssistantChat";

const AUTHOR: Record<ChatMessage["role"], string> = {
  user: "Вы",
  assistant: "Ассистент МТС",
};

const timeFormatter = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function AuthorRow({ emotion }: { emotion: MascotEmotion }) {
  return (
    <div className="assistant-message-author-row">
      <AssistantMascot emotion={emotion} />
      <span className="assistant-message-author">{AUTHOR.assistant}</span>
    </div>
  );
}

const SCROLL_AT_BOTTOM_PX = 32;
const SCROLL_AWAY_PX = 120;
const AUTO_SCROLL_MS = 900;

function getNearestTextOffset(
  textarea: HTMLTextAreaElement,
  clientX: number,
  clientY: number,
): number | null {
  const value = textarea.value;
  if (!value) return 0;

  const computed = window.getComputedStyle(textarea);
  const bounds = textarea.getBoundingClientRect();
  const mirror = document.createElement("div");
  const copiedStyles = [
    "boxSizing",
    "fontFamily",
    "fontSize",
    "fontStyle",
    "fontWeight",
    "fontVariant",
    "fontStretch",
    "lineHeight",
    "letterSpacing",
    "wordSpacing",
    "textAlign",
    "textIndent",
    "textTransform",
    "direction",
    "writingMode",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "tabSize",
    "wordBreak",
    "overflowWrap",
  ] as const;

  for (const property of copiedStyles) {
    mirror.style[property] = computed[property];
  }

  mirror.style.position = "fixed";
  mirror.style.left = `${bounds.left}px`;
  mirror.style.top = `${bounds.top}px`;
  mirror.style.width = `${bounds.width}px`;
  mirror.style.height = `${bounds.height}px`;
  mirror.style.overflow = "hidden";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.textContent = value;
  document.body.appendChild(mirror);
  mirror.scrollTop = textarea.scrollTop;

  const textNode = mirror.firstChild;
  if (!textNode) {
    mirror.remove();
    return value.length;
  }

  const range = document.createRange();
  let nearestOffset = value.length;
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "\n") continue;

    range.setStart(textNode, index);
    range.setEnd(textNode, index + 1);
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;

    const insideText =
      clientX >= rect.left - 1 &&
      clientX <= rect.right + 1 &&
      clientY >= rect.top - 2 &&
      clientY <= rect.bottom + 2;

    if (insideText) {
      mirror.remove();
      return null;
    }

    const distanceX = Math.max(rect.left - clientX, 0, clientX - rect.right);
    const distanceY = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
    const distance = Math.hypot(distanceX, distanceY);

    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestOffset = clientX >= rect.left + rect.width / 2 ? index + 1 : index;
    }
  }

  mirror.remove();
  return nearestOffset;
}

interface AssistantProps {
  provider?: AssistantProvider;
  conversationId: string | null;
}

export default function Assistant({
  provider = assistantProvider,
  conversationId,
}: AssistantProps) {
  const { messages, status, error, send, retry } =
    useAssistantChat(provider, conversationId);
  const [draft, setDraft] = useState("");
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [leadSentPhone, setLeadSentPhone] = useState<string | null>(null);

  const historyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLFormElement>(null);
  const isAtBottomRef = useRef(true);
  const autoScrollingRef = useRef(false);
  const autoScrollTimerRef = useRef(0);

  const started = messages.length > 0;
  const waiting = status === "waiting";
  const canSend =
  Boolean(conversationId) && draft.trim().length > 0 && !waiting;

  const latestMessage = messages[messages.length - 1];
  const mascotMessageId = latestMessage?.role === "assistant" ? latestMessage.id : null;
  const assistantReplyCount = messages.filter((message) => message.role === "assistant").length;
  const replyEmotion: MascotEmotion = assistantReplyCount % 2 === 1 ? "idle" : "answering";

  const scrollToLatest = useCallback(() => {
    const el = historyRef.current;
    if (!el) return;

    autoScrollingRef.current = true;
    window.clearTimeout(autoScrollTimerRef.current);
    autoScrollTimerRef.current = window.setTimeout(() => {
      autoScrollingRef.current = false;
    }, AUTO_SCROLL_MS);

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    el.scrollTo({
      top: el.scrollHeight,
      behavior: reduce ? "auto" : "smooth",
    });
  }, []);

  useEffect(() => {
    const el = historyRef.current;
    if (!el) return;

    const update = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;

      let away = !isAtBottomRef.current;
      if (distanceFromBottom <= SCROLL_AT_BOTTOM_PX) away = false;
      else if (distanceFromBottom > SCROLL_AWAY_PX && !autoScrollingRef.current) away = true;

      isAtBottomRef.current = !away;
      setShowScrollToBottom(away);
    };

    const userTakesOver = () => {
      autoScrollingRef.current = false;
    };

    el.addEventListener("scroll", update, { passive: true });
    el.addEventListener("wheel", userTakesOver, { passive: true });
    el.addEventListener("touchstart", userTakesOver, { passive: true });
    el.addEventListener("pointerdown", userTakesOver, { passive: true });
    el.addEventListener("keydown", userTakesOver);

    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();

    return () => {
      el.removeEventListener("scroll", update);
      el.removeEventListener("wheel", userTakesOver);
      el.removeEventListener("touchstart", userTakesOver);
      el.removeEventListener("pointerdown", userTakesOver);
      el.removeEventListener("keydown", userTakesOver);
      observer.disconnect();
      window.clearTimeout(autoScrollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isAtBottomRef.current) return;
    scrollToLatest();
  }, [messages, status, leadOpen, leadSentPhone, scrollToLatest]);

  const openLeadForm = () => {
    isAtBottomRef.current = true;
    setLeadOpen(true);
  };

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  useEffect(() => {
    setDraft("");
    setLeadOpen(false);
    setLeadSentPhone(null);
  }, [conversationId]);

  const submit = () => {
    if (send(draft)) {
      setDraft("");
      isAtBottomRef.current = true;
    }
  };

  const handleScrollToBottomClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) inputRef.current?.focus({ preventScroll: true });
    scrollToLatest();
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

  const handleInputPointerDown = (event: ReactPointerEvent<HTMLTextAreaElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;

    const textarea = event.currentTarget;
    const nearestOffset = getNearestTextOffset(textarea, event.clientX, event.clientY);
    if (nearestOffset === null) return;

    event.preventDefault();
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(nearestOffset, nearestOffset);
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
                {message.id === mascotMessageId ? (
                  <AuthorRow emotion={replyEmotion} />
                ) : (
                  <span className="assistant-message-author">{AUTHOR[message.role]}</span>
                )}
                <div className="assistant-message-bubble">{message.text}</div>
                <time className="assistant-message-time" dateTime={new Date(message.sentAt).toISOString()}>
                  {timeFormatter.format(message.sentAt)}
                </time>
              </div>
            </div>
          ))}

          {waiting && (
            <div className="assistant-message assistant-message--assistant">
              <div className="assistant-message-content">
                <AuthorRow emotion="thinking" />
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
              <AuthorRow emotion="error" />
              <span>{error}</span>
              <button type="button" className="assistant-retry" onClick={retry}>
                Повторить
              </button>
            </div>
          )}

          {leadOpen && leadSentPhone === null && conversationId && (
            <div className="assistant-message assistant-message--assistant">
              <div className="assistant-message-content assistant-lead-wrap">
                <LeadRequest
                  conversationId={conversationId}
                  onCancel={() => setLeadOpen(false)}
                  onSent={(phone) => {
                    setLeadSentPhone(phone);
                    setLeadOpen(false);
                  }}
                />
              </div>
            </div>
          )}

          {leadSentPhone !== null && (
            <div className="assistant-message assistant-message--assistant">
              <div className="assistant-message-content">
                <div className="assistant-message-bubble assistant-lead-done" role="status">
                  {leadSentPhone
                    ? `Заявка передана менеджеру вместе с кратким резюме диалога. Менеджер свяжется с вами по номеру ${leadSentPhone}.`
                    : "Заявка по этому диалогу уже передана менеджеру."}
                </div>
              </div>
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
            onClick={handleScrollToBottomClick}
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
            onPointerDown={handleInputPointerDown}
          />
          <button type="submit" className="assistant-send" disabled={!canSend} aria-label="Отправить сообщение">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>

        <p className="assistant-disclaimer">
          Ассистент может ошибаться. Проверяйте важную информацию.
          {started && conversationId && !leadOpen && leadSentPhone === null && (
            <>
              {" "}
              <button type="button" className="assistant-lead-open" onClick={openLeadForm} disabled={waiting}>
                Оставить заявку
              </button>
            </>
          )}
        </p>
      </div>
    </main>
  );
}
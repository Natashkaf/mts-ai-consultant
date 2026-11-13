import { useCallback, useEffect, useRef, useState } from "react";
import type { AssistantProvider, AssistantStatus, ChatMessage } from "../types/types";

const ERROR_TEXT =
  "Не удалось получить ответ. Проверьте соединение и повторите попытку.";

export function useAssistantChat(provider: AssistantProvider) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<AssistantStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const messagesRef = useRef<ChatMessage[]>([]);
  const controllerRef = useRef<AbortController | null>(null);
  const counterRef = useRef(0);

  const commit = useCallback((next: ChatMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const request = useCallback(
    async (history: ChatMessage[]) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      setStatus("waiting");
      setError(null);

      try {
        const text = await provider.reply(history, { signal: controller.signal });
        if (controller.signal.aborted) return;
        commit([
          ...messagesRef.current,
          { id: `m-${++counterRef.current}`, role: "assistant", text, sentAt: Date.now() },
        ]);
        setStatus("received");
      } catch {
        if (controller.signal.aborted) return;
        setError(ERROR_TEXT);
        setStatus("failed");
      }
    },
    [provider, commit]
  );

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || status === "waiting") return false;

      const next: ChatMessage[] = [
        ...messagesRef.current,
        { id: `m-${++counterRef.current}`, role: "user", text, sentAt: Date.now() },
      ];
      commit(next);
      void request(next);
      return true;
    },
    [request, commit, status]
  );

  const retry = useCallback(() => {
    if (status !== "failed") return;
    void request(messagesRef.current);
  }, [request, status]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  return { messages, status, error, send, retry };
}
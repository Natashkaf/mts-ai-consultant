
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AssistantProvider,
  AssistantStatus,
  ChatMessage,
} from "../types/types";
import { httpApi } from "../services/api";

const ERROR_TEXT =
  "Не удалось получить ответ. Проверьте соединение и повторите попытку.";

export function useAssistantChat(
  provider: AssistantProvider,
  conversationId: string | null
) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<AssistantStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const messagesRef = useRef<ChatMessage[]>([]);
  const controllerRef = useRef<AbortController | null>(null);
  const counterRef = useRef(0);
  const loadingRef = useRef(false);

  const commit = useCallback((next: ChatMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  // Загружаем сообщения при выборе диалога
  useEffect(() => {
    controllerRef.current?.abort();

    const controller = new AbortController();
    controllerRef.current = controller;

    commit([]);
    setStatus("idle");
    setError(null);

    if (!conversationId) {
      loadingRef.current = false;
      return () => controller.abort();
    }

    loadingRef.current = true;

    httpApi
      .load(conversationId, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted) return;

        commit(detail.messages);
        setStatus(detail.messages.length > 0 ? "received" : "idle");
      })
      .catch(() => {
        if (controller.signal.aborted) return;

        setError("Не удалось загрузить историю диалога.");
        setStatus("failed");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          loadingRef.current = false;
        }
      });

    return () => {
      controller.abort();
      loadingRef.current = false;
    };
  }, [conversationId, commit]);

  const request = useCallback(
    async (history: ChatMessage[]) => {
      if (!conversationId) return;

      controllerRef.current?.abort();

      const controller = new AbortController();
      controllerRef.current = controller;

      setStatus("waiting");
      setError(null);

      try {
        const text = await provider.reply(
          conversationId,
          history,
          { signal: controller.signal }
        );

        if (controller.signal.aborted) return;

        const next = [
          ...messagesRef.current,
          {
            id: `m-${++counterRef.current}`,
            role: "assistant" as const,
            text,
            sentAt: Date.now(),
          },
        ];

        commit(next);
        setStatus("received");

        try {
          const detail = await httpApi.load(
            conversationId,
            controller.signal
          );

          if (!controller.signal.aborted) {
            commit(detail.messages);
          }
        } catch {
        }
      } catch {
        if (controller.signal.aborted) return;

        setError(ERROR_TEXT);
        setStatus("failed");
      }
    },
    [conversationId, provider, commit]
  );

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();

      if (
        !conversationId ||
        !text ||
        status === "waiting" ||
        loadingRef.current
      ) {
        return false;
      }

      const next: ChatMessage[] = [
        ...messagesRef.current,
        {
          id: `m-${++counterRef.current}`,
          role: "user",
          text,
          sentAt: Date.now(),
        },
      ];

      commit(next);
      void request(next);

      return true;
    },
    [conversationId, status, request, commit]
  );

  const retry = useCallback(() => {
    if (!conversationId || status !== "failed") return;

    void request(messagesRef.current);
  }, [conversationId, status, request]);

  useEffect(() => {
    return () => controllerRef.current?.abort();
  }, []);

  return { messages, status, error, send, retry };
}

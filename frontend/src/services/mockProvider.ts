
import type { AssistantProvider } from "../types/types";

const DELAY_MS = 900;

export const mockProvider: AssistantProvider = {
  reply(_conversationId, history, { signal }) {
    return new Promise<string>((resolve, reject) => {
      const last = history[history.length - 1]?.text ?? "";

      const timer = setTimeout(() => {
        if (last.trim() === "/error") {
          reject(new Error("Mock provider: simulated failure"));
          return;
        }

        resolve(
          "Это демонстрационный ответ: ассистент пока не подключён к ИИ-сервису.\n\n" +
            `Ваш вопрос: «${last}»`
        );
      }, DELAY_MS);

      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true }
      );

      if (signal.aborted) {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      }
    });
  },
};

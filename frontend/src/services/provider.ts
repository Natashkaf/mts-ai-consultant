
import { httpApi } from "./api";
import type { AssistantProvider } from "../types/types";

let currentSessionId: string | null =
  typeof localStorage !== "undefined"
    ? localStorage.getItem("assistant.sessionId")
    : null;

export const assistantProvider: AssistantProvider = {
  async reply(history, { signal }) {
    if (!currentSessionId) {
      const conversation = await httpApi.create();
      currentSessionId = conversation.id;
      localStorage.setItem("assistant.sessionId", currentSessionId);
    }

    const text = history[history.length - 1]?.text ?? "";

    return new Promise<string>((resolve, reject) => {
      httpApi
        .send(
          currentSessionId!,
          {
            content: text,
            clientMessageId: crypto.randomUUID(),
          },
          {
            onUser: () => {},
            onToken: () => {},
            onDone: (message) => resolve(message.text),
          },
          signal
        )
        .catch(reject);
    });
  },
};

export function resetSession() {
  currentSessionId = null;
  localStorage.removeItem("assistant.sessionId");
}

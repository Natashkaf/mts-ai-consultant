
import { httpApi } from "./api";
import type { AssistantProvider } from "../types/types";

export const assistantProvider: AssistantProvider = {
  async reply(conversationId, history, { signal }) {
    const text = history[history.length - 1]?.text ?? "";

    return new Promise<string>((resolve, reject) => {
      httpApi
        .send(
          conversationId,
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

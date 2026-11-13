import type { AssistantApi, ChatMessage, ConversationDetail, ConversationSummary, MessageMeta, SendHandlers } from "../types/types";

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const BASE = (env?.VITE_API_URL ?? "/api").replace(/\/+$/, "");


let memoryOwner: string | null = null;
function ownerId(): string {
  try {
    let id = localStorage.getItem("assistant.ownerId");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("assistant.ownerId", id);
    }
    return id;
  } catch {
    return (memoryOwner ??= crypto.randomUUID());
  }
}

interface MessageDto {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  meta?: MessageMeta;
}

const toMessage = (m: MessageDto): ChatMessage => ({
  id: m.id,
  role: m.role,
  text: m.content,
  sentAt: m.createdAt ? Date.parse(m.createdAt) || Date.now() : Date.now(),
  meta: m.meta,
});

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { ...init, headers: { "Content-Type": "application/json", "X-Owner-Id": ownerId(), ...init.headers } });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "network", "Network error");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? "http_error", body?.error?.message ?? `HTTP ${response.status}`);
  }
  return response;
}

async function* readEvents(response: Response): AsyncGenerator<{ type: string; data: any }> {
  if (!response.body) throw new ApiError(0, "stream_interrupted", "Empty response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const type = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (type && data) yield { type, data: JSON.parse(data) };
      }
    }
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "stream_interrupted", "Connection lost");
  } finally {
    reader.releaseLock();
  }
}

export const httpApi: AssistantApi = {
  async list(signal) {
    const res = await request("/conversations", { signal });
    return ((await res.json()) as { conversations: ConversationSummary[] }).conversations;
  },

  async create() {
    const res = await request("/conversations", { method: "POST" });
    return ((await res.json()) as { conversation: ConversationSummary }).conversation;
  },

  async load(id, signal) {
    const res = await request(`/conversations/${id}`, { signal });
    const json = (await res.json()) as { conversation: ConversationSummary; messages: MessageDto[]; hasMore: boolean; leadStage: string };
    const detail: ConversationDetail = { conversation: json.conversation, messages: json.messages.map(toMessage), hasMore: json.hasMore, leadStage: json.leadStage };
    return detail;
  },

  async send(id, body, handlers: SendHandlers, signal) {
    const response = await request(`/conversations/${id}/messages`, { method: "POST", body: JSON.stringify(body), signal });
    let finished = false;
    for await (const event of readEvents(response)) {
      if (event.type === "user") handlers.onUser(toMessage(event.data.message));
      else if (event.type === "token") handlers.onToken(event.data.text);
      else if (event.type === "done") {
        finished = true;
        handlers.onDone(toMessage(event.data.message), event.data.conversation);
      } else if (event.type === "error") throw new ApiError(500, event.data.code, event.data.message);
    }
    if (!finished) throw new ApiError(0, "stream_interrupted", "The reply was interrupted");
  },
};

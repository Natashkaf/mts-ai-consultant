export type MessageRole = "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
  sentAt: number;
}

export type AssistantStatus = "idle" | "waiting" | "received" | "failed";

export interface ReplyOptions {
  signal: AbortSignal;
}

export interface AssistantProvider {
  reply(history: ChatMessage[], options: ReplyOptions): Promise<string>;
}
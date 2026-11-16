
export type MessageRole = "user" | "assistant";

export interface MessageMeta {
  timings: {
    totalMs: number;
    retrievalMs: number | null;
    contextMs: number | null;
    firstTokenMs: number | null;
    generationMs: number | null;
  };
  retrieval: {
    performed: boolean;
    cached: boolean;
  };
  sources: Array<{
    chunkId: string;
    docTitle: string;
    section: string;
    docId: string;
    score: number;
    excerpt: string;
  }>;
  context?: {
    recentMessages: number;
    summaryChars: number;
    earlierRelevantIds: string[];
    gapMessages: number;
  } | null;
  provider: string;
  note?: string;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
  sentAt: number;
  meta?: MessageMeta;
  streaming?: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  hasLead: boolean;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: ChatMessage[];
  hasMore: boolean;
  leadStage: string;
}

export interface SendHandlers {
  onUser: (message: ChatMessage) => void;
  onToken: (token: string) => void;
  onDone: (message: ChatMessage, conversation: ConversationSummary) => void;
}

export interface AssistantApi {
  list: (signal?: AbortSignal) => Promise<ConversationSummary[]>;
  create: () => Promise<ConversationSummary>;
  load: (id: string, signal?: AbortSignal) => Promise<ConversationDetail>;
  send: (
    id: string,
    body: { content: string; clientMessageId: string },
    handlers: SendHandlers,
    signal?: AbortSignal
  ) => Promise<void>;
}

export type AssistantStatus = "idle" | "waiting" | "received" | "failed";

export interface ReplyOptions {
  signal: AbortSignal;
}

export interface AssistantProvider {
  reply(
    conversationId: string,
    history: ChatMessage[],
    options: ReplyOptions
  ): Promise<string>;
}

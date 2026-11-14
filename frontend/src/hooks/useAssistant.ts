import { useCallback, useEffect, useReducer, useRef } from "react";
import { ApiError } from "../services/api";
import { t } from "../utils/strings";
import type { AssistantApi, AssistantStatus, ChatMessage, ConversationSummary } from "../types/types";


interface ConvState {
  messages: ChatMessage[];
  status: AssistantStatus;
  error: string | null;
  loaded: boolean;
  loading: boolean;
  loadError: string | null;
  last: { clientId: string; text: string } | null;
}

interface State {
  conversations: ConversationSummary[];
  listStatus: "loading" | "ready" | "error";
  activeId: string | null;
  byId: Record<string, ConvState>;
  notice: string | null;
  creating: boolean;
}

type Action =
  | { type: "listLoaded"; conversations: ConversationSummary[] }
  | { type: "listFailed" }
  | { type: "setActive"; id: string | null }
  | { type: "created"; conversation: ConversationSummary; activate: boolean }
  | { type: "creating"; value: boolean }
  | { type: "notice"; text: string | null }
  | { type: "loadStart"; id: string }
  | { type: "loadDone"; id: string; messages: ChatMessage[]; conversation: ConversationSummary }
  | { type: "loadFailed"; id: string }
  | { type: "sendStart"; id: string; clientId: string; text: string; retry: boolean }
  | { type: "userSaved"; id: string; clientId: string; message: ChatMessage }
  | { type: "token"; id: string; clientId: string; text: string }
  | { type: "done"; id: string; clientId: string; message: ChatMessage; conversation: ConversationSummary }
  | { type: "sendFailed"; id: string; clientId: string; error: string };

const emptyConv = (loaded: boolean): ConvState => ({ messages: [], status: "idle", error: null, loaded, loading: false, loadError: null, last: null });
const initial: State = { conversations: [], listStatus: "loading", activeId: null, byId: {}, notice: null, creating: false };

const pendingId = (clientId: string) => `pending-${clientId}`;
const localUserId = (clientId: string) => `local-${clientId}`;

function patch(state: State, id: string, fn: (c: ConvState) => ConvState): State {
  return { ...state, byId: { ...state.byId, [id]: fn(state.byId[id] ?? emptyConv(false)) } };
}

function prune(state: State, nextActive: string | null): ConversationSummary[] {
  const leaving = state.activeId;
  if (!leaving || leaving === nextActive) return state.conversations;
  const c = state.byId[leaving];
  return c && c.loaded && c.messages.length === 0 ? state.conversations.filter((x) => x.id !== leaving) : state.conversations;
}

const upsert = (list: ConversationSummary[], c: ConversationSummary) =>
  [c, ...list.filter((x) => x.id !== c.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

function reducer(state: State, a: Action): State {
  switch (a.type) {
    case "listLoaded":
      return { ...state, conversations: a.conversations, listStatus: "ready" };
    case "listFailed":
      return { ...state, listStatus: "error" };
    case "setActive":
      return { ...state, activeId: a.id, conversations: prune(state, a.id) };
    case "created": {
      const next = a.activate ? a.conversation.id : state.activeId;
      return {
        ...state,
        conversations: [a.conversation, ...prune(state, next).filter((x) => x.id !== a.conversation.id)],
        byId: { ...state.byId, [a.conversation.id]: emptyConv(true) },
        activeId: next,
      };
    }
    case "creating":
      return { ...state, creating: a.value };
    case "notice":
      return { ...state, notice: a.text };
    case "loadStart":
      return patch(state, a.id, (c) => ({ ...c, loading: true, loadError: null }));
    case "loadDone": {
      const next = patch(state, a.id, (c) => ({ ...c, loading: false, loaded: true, loadError: null, messages: a.messages }));
      return { ...next, conversations: upsert(next.conversations, a.conversation) };
    }
    case "loadFailed":
      return patch(state, a.id, (c) => ({ ...c, loading: false, loadError: t.loadConversationError }));
    case "sendStart":
      return patch(state, a.id, (c) => ({
        ...c,
        status: "waiting",
        error: null,
        last: { clientId: a.clientId, text: a.text },
        messages: a.retry
  ? c.messages
  : [...c.messages, {
      id: localUserId(a.clientId),
      role: "user",
      text: a.text,
      sentAt: Date.now(),
    }],
      }));
    case "userSaved":
      return patch(state, a.id, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === localUserId(a.clientId) ? a.message : m)) }));
    case "token":
      return patch(state, a.id, (c) => {
        const last = c.messages[c.messages.length - 1];
        if (last && last.id === pendingId(a.clientId)) {
          return { ...c, messages: [...c.messages.slice(0, -1), { ...last, text: last.text + a.text }] };
        }
        return {
  ...c,
  messages: [...c.messages, {
    id: pendingId(a.clientId),
    role: "assistant",
    text: a.text,
    sentAt: Date.now(),
    streaming: true,
  }],
};
      });
    case "done": {
      const next = patch(state, a.id, (c) => {
        const without = c.messages.filter((m) => m.id !== pendingId(a.clientId));
        return { ...c, status: "received", error: null, messages: [...without, a.message] };
      });
      return { ...next, conversations: upsert(next.conversations, a.conversation) };
    }
    case "sendFailed":
      return patch(state, a.id, (c) => ({ ...c, status: "failed", error: a.error, messages: c.messages.filter((m) => m.id !== pendingId(a.clientId)) }));
  }
}

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "network" || error.code === "stream_interrupted") return t.errorNetwork;
    if (error.code === "busy") return t.errorBusy;
    if (error.code === "provider_error" || error.code === "empty_reply") return t.errorProvider;
  }
  return t.errorGeneric;
}

const newClientId = () => crypto.randomUUID();
const ACTIVE_KEY = "assistant.activeConversation";

function readSavedActive(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

function writeSavedActive(id: string | null) {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch {
  }
}

export function useAssistant(api: AssistantApi) {
  const [state, dispatch] = useReducer(reducer, initial);

  const stateRef = useRef(state);
  stateRef.current = state;
  const activeRef = useRef<string | null>(null);
  const inflight = useRef(new Set<string>());
  const loading = useRef(new Set<string>());
  const controllers = useRef(new Map<string, AbortController>());
  const creation = useRef<Promise<string> | null>(null);
  const submitting = useRef(false);
  const pointerReady = useRef(false);

  const setActive = useCallback((id: string | null) => {
    activeRef.current = id;
    dispatch({ type: "setActive", id });
  }, []);

  const loadList = useCallback(async () => {
    try {
      dispatch({ type: "listLoaded", conversations: await api.list() });
    } catch {
      dispatch({ type: "listFailed" });
    }
  }, [api]);

  const load = useCallback(
    async (id: string) => {
      if (loading.current.has(id)) return;
      loading.current.add(id);
      const controller = new AbortController();
      controllers.current.set(`load:${id}`, controller);
      dispatch({ type: "loadStart", id });
      try {
        const detail = await api.load(id, controller.signal);
        dispatch({ type: "loadDone", id, messages: detail.messages, conversation: detail.conversation });
      } catch (error) {
        if (!controller.signal.aborted) dispatch({ type: "loadFailed", id });
      } finally {
        loading.current.delete(id);
        controllers.current.delete(`load:${id}`);
      }
    },
    [api]
  );

  const ensureConversation = useCallback((): Promise<string> => {
    if (activeRef.current) return Promise.resolve(activeRef.current);
    if (!creation.current) {
      creation.current = api
        .create()
        .then((conversation) => {
          const activate = activeRef.current === null;
          if (activate) activeRef.current = conversation.id;
          dispatch({ type: "created", conversation, activate });
          return conversation.id;
        })
        .finally(() => {
          creation.current = null;
        });
    }
    return creation.current;
  }, [api]);

  const run = useCallback(
    async (id: string, clientId: string, text: string) => {
      inflight.current.add(id);
      const controller = new AbortController();
      controllers.current.set(id, controller);
      try {
        await api.send(
          id,
          { content: text, clientMessageId: clientId },
          {
            onUser: (message) => dispatch({ type: "userSaved", id, clientId, message }),
            onToken: (token) => dispatch({ type: "token", id, clientId, text: token }),
            onDone: (message, conversation) => dispatch({ type: "done", id, clientId, message, conversation }),
          },
          controller.signal
        );
      } catch (error) {
        if (!controller.signal.aborted) dispatch({ type: "sendFailed", id, clientId, error: describe(error) });
      } finally {
        inflight.current.delete(id);
        controllers.current.delete(id);
      }
    },
    [api]
  );

  const send = useCallback(
    async (raw: string): Promise<boolean> => {
      const text = raw.trim();
      if (!text || submitting.current) return false;
      submitting.current = true;
      try {
        let id = activeRef.current;
        if (id) {
          const conv = stateRef.current.byId[id];
          if (inflight.current.has(id) || (conv && !conv.loaded)) return false;
        } else {
          try {
            id = await ensureConversation();
          } catch {
            dispatch({ type: "notice", text: t.createFailed });
            return false;
          }
        }
        const clientId = newClientId();
        dispatch({ type: "sendStart", id, clientId, text, retry: false });
        inflight.current.add(id);
        void run(id, clientId, text);
        return true;
      } finally {
        submitting.current = false;
      }
    },
    [ensureConversation, run]
  );

  const retry = useCallback(() => {
    const id = activeRef.current;
    if (!id || inflight.current.has(id)) return;
    const conv = stateRef.current.byId[id];
    if (!conv || conv.status !== "failed" || !conv.last) return;
    dispatch({ type: "sendStart", id, clientId: conv.last.clientId, text: conv.last.text, retry: true });
    inflight.current.add(id);
    void run(id, conv.last.clientId, conv.last.text);
  }, [run]);

  const startNew = useCallback(() => {
    setActive(null);
    dispatch({ type: "notice", text: null });
    dispatch({ type: "creating", value: true });
    ensureConversation()
      .catch(() => dispatch({ type: "notice", text: t.createFailed }))
      .finally(() => dispatch({ type: "creating", value: false }));
  }, [ensureConversation, setActive]);

  const select = useCallback(
    (id: string) => {
      if (id === activeRef.current) return;
      dispatch({ type: "notice", text: null });
      setActive(id);
      const conv = stateRef.current.byId[id];
      if (!conv || (!conv.loaded && !conv.loading)) void load(id);
    },
    [load, setActive]
  );

  const reloadActive = useCallback(() => {
    if (activeRef.current) void load(activeRef.current);
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.list();
        if (cancelled) return;
        dispatch({ type: "listLoaded", conversations: list });
        const saved = readSavedActive();
        pointerReady.current = true;
        if (saved && list.some((c) => c.id === saved) && activeRef.current === null) {
          setActive(saved);
          void load(saved);
        } else {
          writeSavedActive(activeRef.current);
        }
      } catch {
        pointerReady.current = true;
        if (!cancelled) dispatch({ type: "listFailed" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, load, setActive]);

  useEffect(() => {
    if (pointerReady.current) writeSavedActive(state.activeId);
  }, [state.activeId]);

  useEffect(() => {
    const active = controllers.current;
    return () => active.forEach((c) => c.abort());
  }, []);

  const active = state.activeId ? (state.byId[state.activeId] ?? null) : null;
  return { state, active, send, retry, startNew, select, loadList, reloadActive };
}

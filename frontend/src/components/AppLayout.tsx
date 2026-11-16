
import { useEffect, useRef, useState } from "react";
import AppSidebar from "./AppSidebar";
import SettingsDialog from "./Settingsdialog";
import { useTheme } from "../hooks/Usetheme";
import { httpApi } from "../services/api";
import type { ConversationSummary } from "../types/types";

const COMPACT_QUERY = "(max-width: 768px)";
const SESSION_KEY = "assistant.sessionId";

interface AppLayoutProps {
  children: (conversationId: string | null) => React.ReactNode;
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(
    () => window.matchMedia(query).matches
  );

  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);

    onChange();
    mql.addEventListener("change", onChange);

    return () => mql.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

export default function AppLayout({ children }: AppLayoutProps) {
  const compact = useMediaQuery(COMPACT_QUERY);

  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);

  const initializationRef = useRef<Promise<{
    conversations: ConversationSummary[];
    activeId: string;
  }> | null>(null);

  const { mode, setMode } = useTheme();

  const menuRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const usingKeyboardRef = useRef(false);

  const open = compact && drawerOpen;

  // Первоначальная загрузка и восстановление последнего диалога
  useEffect(() => {
    let cancelled = false;

    if (!initializationRef.current) {
      initializationRef.current = (async () => {
        const items = await httpApi.list();

        const savedId = localStorage.getItem(SESSION_KEY);
        const savedConversation = items.find(
          (conversation) => conversation.id === savedId
        );

        if (savedConversation) {
          return {
            conversations: items,
            activeId: savedConversation.id,
          };
        }

        const created = await httpApi.create();

        return {
          conversations: [created, ...items],
          activeId: created.id,
        };
      })();
    }

    initializationRef.current
      .then((result) => {
        if (cancelled) return;

        setConversations(result.conversations);
        setActiveConversationId(result.activeId);
        localStorage.setItem(SESSION_KEY, result.activeId);
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to initialize conversations:", error);
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Создание нового диалога
  const handleNewChat = async () => {
    try {
      const conversation = await httpApi.create();

      setConversations((previous) => [
        conversation,
        ...previous.filter((item) => item.id !== conversation.id),
      ]);

      setActiveConversationId(conversation.id);
      localStorage.setItem(SESSION_KEY, conversation.id);

      setSettingsOpen(false);
      closeDrawer();
    } catch (error) {
      console.error("Failed to create conversation:", error);
    }
  };

  // Переключение между диалогами
  const handleSelectConversation = (id: string) => {
    setActiveConversationId(id);
    localStorage.setItem(SESSION_KEY, id);
  };

  const closeDrawer = () => setDrawerOpen(false);

  useEffect(() => {
    if (!compact) setDrawerOpen(false);
  }, [compact]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    const onKeyDown = () => {
      usingKeyboardRef.current = true;
    };

    const onPointerDown = () => {
      usingKeyboardRef.current = false;
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  useEffect(() => {
    if (wasOpen.current && !open && usingKeyboardRef.current) {
      menuRef.current?.focus();
    }

    wasOpen.current = open;
  }, [open]);

  return (
    <div className="assistant-layout">
      {compact && (
        <button
          ref={menuRef}
          type="button"
          className="assistant-menu-button"
          data-hidden={open}
          aria-label="Открыть меню"
          aria-expanded={open}
          onClick={() => setDrawerOpen(true)}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 7h16M4 12h16M4 17h16"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}

      <AppSidebar
        compact={compact}
        collapsed={collapsed}
        open={open}
        onToggle={() => setCollapsed((value) => !value)}
        onClose={closeDrawer}
        onNewChat={handleNewChat}
        settingsOpen={settingsOpen}
        onToggleSettings={() => {
          closeDrawer();
          setSettingsOpen((value) => !value);
        }}
        historyOpen={historyOpen}
        onToggleHistory={() => {
          setSettingsOpen(false);
          setHistoryOpen((value) => !value);
        }}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        historyLoading={historyLoading}
      />

      <div
        className="assistant-sidebar-scrim"
        data-visible={open}
        onClick={closeDrawer}
        aria-hidden="true"
      />

      <div className="assistant-main" inert={open}>
        {children(activeConversationId)}
      </div>

      <SettingsDialog
        open={settingsOpen}
        compact={compact}
        mode={mode}
        onModeChange={setMode}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

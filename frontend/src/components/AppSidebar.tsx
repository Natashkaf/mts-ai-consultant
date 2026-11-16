import { useEffect, useRef, type ReactNode } from "react";
import type { ConversationSummary } from "../types/types";


interface AppSidebarProps {
  compact: boolean;
  collapsed: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onNewChat: () => void;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  onToggleHistory: () => void;
  historyOpen: boolean;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  historyLoading: boolean;
}

interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  current?: boolean;
  essential?: boolean;
  action?: "settings" | "history";
}

const stroke = {
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {children}
    </svg>
  );
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "assistant",
    label: "Ассистент",
    current: true,
    icon: (
      <Icon>
        <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" {...stroke} />
      </Icon>
    ),
  },
  {
    id: "history",
    label: "История",
    essential: true,
    action: "history",
    icon: (
      <Icon>
        <circle cx="12" cy="12" r="9" {...stroke} />
        <path d="M12 7v5l3 2" {...stroke} />
      </Icon>
    ),
  },
  {
    id: "settings",
    label: "Настройки",
    action: "settings",

    icon: (
      <Icon>
        <path d="M4 7h8M20 7h-2M4 17h2M20 17h-8" {...stroke} />
        <circle cx="15" cy="7" r="2.5" {...stroke} />
        <circle cx="9" cy="17" r="2.5" {...stroke} />
      </Icon>
    ),
  },
];

export default function AppSidebar({
  compact,
  collapsed,
  open,
  onToggle,
  onClose,
  onNewChat,
  settingsOpen,
  onToggleSettings,
  onToggleHistory,
  historyOpen,
  conversations,
  activeConversationId,
  onSelectConversation,
  historyLoading,
}: AppSidebarProps) {
  const asideRef = useRef<HTMLElement>(null);
  const iconOnly = !compact && collapsed;
  const hidden = compact && !open;
  const toggleLabel = collapsed ? "Развернуть боковую панель" : "Свернуть боковую панель";

  useEffect(() => {
    if (compact && open) asideRef.current?.focus({ preventScroll: true });
  }, [compact, open]);

  return (
    <aside
      ref={asideRef}
      tabIndex={compact ? -1 : undefined}
      className="assistant-sidebar"
      data-collapsed={iconOnly}
      data-open={compact ? open : undefined}
      role={compact ? "dialog" : undefined}
      aria-modal={compact && open ? true : undefined}
      aria-label="Боковая панель"
      inert={hidden}
    >
      <div className="assistant-sidebar-head">
        {compact ? (
          <>
            <span className="assistant-sidebar-title">Меню</span>
            <button
              type="button"
              className="assistant-sidebar-toggle"
              aria-label="Закрыть меню"
              onClick={onClose}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" {...stroke} />
              </svg>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="assistant-sidebar-toggle assistant-sidebar-toggle--desktop"
              aria-expanded={!collapsed}
              aria-label={toggleLabel}
              title={toggleLabel}
              onClick={onToggle}
            >
              <svg
                className="assistant-sidebar-toggle-icon"
                data-expanded={!collapsed}
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <rect x="3" y="5" width="18" height="14" rx="4" {...stroke} />
                <rect className="assistant-sidebar-toggle-panel" x="9.3" y="7.3" width="2" height="9.5" rx="1" fill="currentColor"/>
              </svg>
            </button>
            <span className="assistant-sidebar-title">Меню</span>
          </>
        )}
      </div>

      <button
        type="button"
        className="assistant-sidebar-new"
        title={iconOnly ? "Новый чат" : undefined}
        onClick={onNewChat}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
        <span className="assistant-sidebar-label">Новый чат</span>
      </button>

      <nav aria-label="Основная навигация">
        <ul className="assistant-sidebar-list">
          {NAV_ITEMS.map((item) => (
            <li key={item.id} className="assistant-sidebar-entry" data-essential={item.essential === true}>
              <button
                type="button"
                className="assistant-sidebar-item"
                aria-current={item.current ? "page" : undefined}
                aria-haspopup={item.action ? "dialog" : undefined}
                aria-expanded={
                  item.action === "settings"
                    ? settingsOpen
                    : item.action === "history"
                      ? historyOpen
                      : undefined
                }
                onClick={
                  item.action === "settings"
                    ? onToggleSettings
                    : item.action === "history"
                      ? onToggleHistory
                      : undefined
                }
                title={iconOnly ? item.label : undefined}
              >
                {item.icon}
                <span className="assistant-sidebar-label">{item.label}</span>
                          </button>

            {item.action === "history" && historyOpen && !iconOnly && (
              <div className="assistant-history-list">
                {historyLoading ? (
                  <div className="assistant-history-empty">
                    Загрузка истории...
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="assistant-history-empty">
                    История пока пуста
                  </div>
                ) : (
                  conversations.map((conversation) => (
                    <button
                      key={conversation.id}
                      type="button"
                      className="assistant-history-item"
                      data-active={
                        conversation.id === activeConversationId
                      }
                      title={conversation.title}
                      onClick={() => {
                        onSelectConversation(conversation.id);
                        if (compact) onClose();
                      }}
                    >
                      <span>{conversation.title || "Новый чат"}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
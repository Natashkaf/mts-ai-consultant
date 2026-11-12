import { useEffect, useRef } from "react";
import { t } from "../utils/strings";
import type { ConversationSummary } from "../types/types";

interface SidebarProps {
  open: boolean;
  conversations: ConversationSummary[];
  activeId: string | null;
  listStatus: "loading" | "ready" | "error";
  notice: string | null;
  creating: boolean;
  onClose: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRetryList: () => void;
}

const FALLBACK_TITLE = "New Conversation"; 
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Sidebar(p: SidebarProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (p.open && window.matchMedia("(max-width: 900px)").matches) closeRef.current?.focus();
  }, [p.open]);

  return (
    <>
      <div className="assistant-scrim" data-open={p.open} onClick={p.onClose} aria-hidden="true" />
      <aside id="assistant-sidebar" className="assistant-sidebar" data-open={p.open} aria-label={t.conversations}>
        <div className="assistant-sidebar-inner">
          <div className="assistant-sidebar-head">
            <h2>{t.conversations}</h2>
            <button ref={closeRef} type="button" className="assistant-icon-button" onClick={p.onClose} aria-label={t.closeSidebar}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <button type="button" className="assistant-new" onClick={p.onNew} disabled={p.creating}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            {t.newConversation}
          </button>

          {p.notice && (
            <p className="assistant-notice" role="alert">
              {p.notice}
            </p>
          )}

          <nav className="assistant-conv-list" aria-label={t.conversations}>
            {p.listStatus === "loading" && (
              <p className="assistant-sidebar-state" role="status">
                {t.loadingList}
              </p>
            )}
            {p.listStatus === "error" && (
              <div className="assistant-sidebar-state" role="alert">
                <p>{t.listError}</p>
                <button type="button" className="assistant-retry" onClick={p.onRetryList}>
                  {t.retry}
                </button>
              </div>
            )}
            {p.listStatus === "ready" && p.conversations.length === 0 && <p className="assistant-sidebar-state">{t.noConversations}</p>}

            <ul>
              {p.conversations.map((c) => (
                <li key={c.id}>
                  <button type="button" className="assistant-conv" aria-current={c.id === p.activeId ? "true" : undefined} onClick={() => p.onSelect(c.id)}>
                    <span className="assistant-conv-title">{c.title === FALLBACK_TITLE ? t.newConversation : c.title}</span>
                    <span className="assistant-conv-meta">
                      <time dateTime={c.updatedAt}>{dateFormat.format(new Date(c.updatedAt))}</time>
                      {c.hasLead && <span className="assistant-badge">{t.requestSent}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </aside>
    </>
  );
}

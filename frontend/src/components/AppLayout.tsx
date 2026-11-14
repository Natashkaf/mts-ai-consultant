import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import AppSidebar from "./AppSidebar";
import SettingsDialog from "./Settingsdialog";
import { useTheme } from "../hooks/Usetheme";
import { resetSession } from "../services/provider";

const COMPACT_QUERY = "(max-width: 768px)";

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const compact = useMediaQuery(COMPACT_QUERY);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatKey, setChatKey] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { mode, setMode } = useTheme();
  const menuRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const usingKeyboardRef = useRef(false);
  const open = compact && drawerOpen;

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
    if (wasOpen.current && !open && usingKeyboardRef.current) menuRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const closeDrawer = () => setDrawerOpen(false);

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
            <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      )}

      <AppSidebar
        compact={compact}
        collapsed={collapsed}
        open={open}
        onToggle={() => setCollapsed((value) => !value)}
        onClose={closeDrawer}
        onNewChat={() => {
          resetSession();
          setChatKey((key) => key + 1);
          setSettingsOpen(false);
          closeDrawer();
        }}
        settingsOpen={settingsOpen}
        onToggleSettings={() => {
          closeDrawer();
          setSettingsOpen((value) => !value);
        }}
      />
      <div className="assistant-sidebar-scrim" data-visible={open} onClick={closeDrawer} aria-hidden="true" />

      <div className="assistant-main" inert={open}>
        <Fragment key={chatKey}>{children}</Fragment>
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
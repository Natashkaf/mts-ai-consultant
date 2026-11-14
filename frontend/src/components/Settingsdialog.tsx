import { useEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import type { ThemeMode } from "../hooks/Usetheme";

interface SettingsDialogProps {
  open: boolean;
  compact: boolean;
  mode: ThemeMode;
  onModeChange: (mode: ThemeMode) => void;
  onClose: () => void;
}

interface SettingsContentProps {
  mode: ThemeMode;
  onModeChange: (mode: ThemeMode) => void;
  onClose: () => void;
}

interface SurfaceProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

const THEMES = [
  { value: "light", label: "Светлая" },
  { value: "dark", label: "Тёмная" },
] as const;

function subscribeToSystemTheme(callback: () => void) {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function getSystemDark() {
  return window.matchMedia(DARK_QUERY).matches;
}

function SettingsContent({ mode, onModeChange, onClose }: SettingsContentProps) {
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, getSystemDark);
  const followSystem = mode === "system";
  const resolved = followSystem ? (systemDark ? "dark" : "light") : mode;

  return (
    <div className="assistant-settings">
      <header className="assistant-settings-head">
        <h2 id="assistant-settings-title" className="assistant-settings-title">
          Настройки
        </h2>
        <button type="button" className="assistant-settings-close" aria-label="Закрыть настройки" onClick={onClose}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className="assistant-settings-preview" aria-hidden="true">
        <div className="assistant-settings-preview-rail">
          <span />
          <span />
          <span />
        </div>
        <div className="assistant-settings-preview-chat">
          <span className="assistant-settings-preview-bubble assistant-settings-preview-bubble--assistant" />
          <span className="assistant-settings-preview-bubble assistant-settings-preview-bubble--user" />
          <span className="assistant-settings-preview-composer" />
        </div>
      </div>

      <section className="assistant-settings-section" aria-labelledby="assistant-settings-appearance">
        <h3 id="assistant-settings-appearance" className="assistant-settings-heading">
          Оформление
        </h3>

        <div className="assistant-settings-group">
          <div className="assistant-settings-row assistant-settings-row--stack">
            <div className="assistant-settings-text">
              <span id="assistant-theme-label" className="assistant-settings-label">
                Тема
              </span>
              <span className="assistant-settings-desc">Светлое или тёмное оформление интерфейса</span>
            </div>

            <div
              className="assistant-segmented"
              role="radiogroup"
              aria-labelledby="assistant-theme-label"
              data-index={resolved === "dark" ? 1 : 0}
              data-disabled={followSystem}
            >
              <span className="assistant-segmented-thumb" aria-hidden="true" />
              {THEMES.map((theme) => (
                <label key={theme.value} className="assistant-segmented-option">
                  <input
                    type="radio"
                    name="assistant-theme"
                    className="assistant-sr-only"
                    value={theme.value}
                    checked={resolved === theme.value}
                    disabled={followSystem}
                    onChange={() => onModeChange(theme.value)}
                  />
                  <span>{theme.label}</span>
                </label>
              ))}
            </div>
          </div>

          <label className="assistant-settings-row assistant-settings-row--toggle">
            <span className="assistant-settings-text">
              <span className="assistant-settings-label">Как в системе</span>
              <span className="assistant-settings-desc">Автоматически следовать теме устройства</span>
            </span>

            <span className="assistant-switch">
              <span className="assistant-switch-state">{followSystem ? "Вкл." : "Выкл."}</span>
              <input
                type="checkbox"
                role="switch"
                className="assistant-sr-only"
                checked={followSystem}
                onChange={() => onModeChange(followSystem ? resolved : "system")}
              />
              <span className="assistant-switch-track" aria-hidden="true" />
            </span>
          </label>
        </div>
      </section>
    </div>
  );
}

function SettingsPanel({ open, onClose, children }: SurfaceProps) {
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <>
      <div className="assistant-settings-scrim" data-visible={open} onClick={onClose} aria-hidden="true" />
      <section
        ref={panelRef}
        className="assistant-settings-panel"
        data-open={open}
        role="dialog"
        aria-labelledby="assistant-settings-title"
        tabIndex={-1}
        inert={!open}
      >
        {children}
      </section>
    </>
  );
}

function SettingsFloating({ open, onClose, children }: SurfaceProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      dialog.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="assistant-dialog"
      aria-labelledby="assistant-settings-title"
      tabIndex={-1}
      onClose={onClose}
      onClick={handleBackdropClick}
    >
      {children}
    </dialog>
  );
}

export default function SettingsDialog({ open, compact, mode, onModeChange, onClose }: SettingsDialogProps) {
  const content = <SettingsContent mode={mode} onModeChange={onModeChange} onClose={onClose} />;

  return compact ? (
    <SettingsFloating open={open} onClose={onClose}>
      {content}
    </SettingsFloating>
  ) : (
    <SettingsPanel open={open} onClose={onClose}>
      {content}
    </SettingsPanel>
  );
}
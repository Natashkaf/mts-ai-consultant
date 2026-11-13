import { useSyncExternalStore } from "react";

const STORAGE_KEY = "assistant-mascot";

const listeners = new Set<() => void>();

function readStored(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

let enabled = readStored();

function subscribe(callback: () => void) {
  listeners.add(callback);

  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    enabled = readStored();
    callback();
  };
  window.addEventListener("storage", onStorage);

  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", onStorage);
  };
}

function getSnapshot() {
  return enabled;
}

function setMascotEnabled(next: boolean) {
  enabled = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(next));
  } catch {}
  listeners.forEach((listener) => listener());
}

export function useMascotSetting() {
  const value = useSyncExternalStore(subscribe, getSnapshot);
  return [value, setMascotEnabled] as const;
}
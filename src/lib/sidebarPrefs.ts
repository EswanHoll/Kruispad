/**
 * Desktop sidebar pin/collapse preference (CT-22).
 * Safe for SSR and environments where localStorage is unavailable.
 */

export const SIDEBAR_PREFS_KEY = "kruispad.sidebar";

export type SidebarPrefs = {
  /** When true, sidebar stays expanded beside main content. */
  pinned: boolean;
};

export const DEFAULT_SIDEBAR_PREFS: SidebarPrefs = {
  pinned: true,
};

function isSidebarPrefs(value: unknown): value is SidebarPrefs {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as SidebarPrefs).pinned === "boolean"
  );
}

export function defaultSidebarPrefs(): SidebarPrefs {
  return { ...DEFAULT_SIDEBAR_PREFS };
}

export function readSidebarPrefs(storage?: Pick<Storage, "getItem"> | null): SidebarPrefs {
  try {
    const store = storage ?? (typeof localStorage === "undefined" ? null : localStorage);
    if (!store) return defaultSidebarPrefs();
    const raw = store.getItem(SIDEBAR_PREFS_KEY);
    if (!raw) return defaultSidebarPrefs();
    const parsed: unknown = JSON.parse(raw);
    if (!isSidebarPrefs(parsed)) return defaultSidebarPrefs();
    return { pinned: parsed.pinned };
  } catch {
    return defaultSidebarPrefs();
  }
}

export function writeSidebarPrefs(
  prefs: SidebarPrefs,
  storage?: Pick<Storage, "setItem"> | null,
): SidebarPrefs {
  const next: SidebarPrefs = { pinned: Boolean(prefs.pinned) };
  try {
    const store = storage ?? (typeof localStorage === "undefined" ? null : localStorage);
    store?.setItem(SIDEBAR_PREFS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / private-mode failures */
  }
  return next;
}

export function setSidebarPinned(
  pinned: boolean,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): SidebarPrefs {
  return writeSidebarPrefs({ pinned }, storage);
}

export function toggleSidebarPinned(
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): SidebarPrefs {
  const current = readSidebarPrefs(storage);
  return writeSidebarPrefs({ pinned: !current.pinned }, storage);
}

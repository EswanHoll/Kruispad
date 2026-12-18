import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_SIDEBAR_PREFS,
  SIDEBAR_BRAND_SUBTITLE,
  SIDEBAR_BRAND_TITLE,
  SIDEBAR_PREFS_KEY,
  defaultSidebarPrefs,
  readSidebarPrefs,
  setSidebarPinned,
  sidebarHeaderControl,
  toggleSidebarPinned,
  writeSidebarPrefs,
} from "../src/lib/sidebarPrefs";

function memoryStorage(seed?: Record<string, string>): Storage {
  const map = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

afterEach(() => {
  // no shared global localStorage mutations in these tests
});

describe("sidebar prefs (CT-22)", () => {
  it("defaults to pinned expanded", () => {
    expect(defaultSidebarPrefs()).toEqual({ pinned: true });
    expect(DEFAULT_SIDEBAR_PREFS).toEqual({ pinned: true });
    expect(readSidebarPrefs(null)).toEqual({ pinned: true });
    expect(readSidebarPrefs(memoryStorage())).toEqual({ pinned: true });
  });

  it("persists pin/unpin and toggle", () => {
    const store = memoryStorage();
    expect(writeSidebarPrefs({ pinned: false }, store)).toEqual({ pinned: false });
    expect(store.getItem(SIDEBAR_PREFS_KEY)).toBe(JSON.stringify({ pinned: false }));
    expect(readSidebarPrefs(store)).toEqual({ pinned: false });

    expect(setSidebarPinned(true, store)).toEqual({ pinned: true });
    expect(readSidebarPrefs(store)).toEqual({ pinned: true });

    expect(toggleSidebarPinned(store)).toEqual({ pinned: false });
    expect(toggleSidebarPinned(store)).toEqual({ pinned: true });
  });

  it("maps pin/flyout state to a single GekkoFlow-style header control", () => {
    expect(sidebarHeaderControl({ pinned: true, flyoutOpen: false })).toBe("pin");
    expect(sidebarHeaderControl({ pinned: true, flyoutOpen: true })).toBe("pin");
    expect(sidebarHeaderControl({ pinned: false, flyoutOpen: true })).toBe("pin-off");
    expect(sidebarHeaderControl({ pinned: false, flyoutOpen: false })).toBe("chevron");
  });

  it("keeps full brand title/subtitle and no ellipsis truncation in expanded CSS", () => {
    expect(SIDEBAR_BRAND_TITLE).toBe("Kruispad");
    expect(SIDEBAR_BRAND_SUBTITLE).toBe("Payment Requests");

    const css = readFileSync(
      path.resolve(__dirname, "../src/styles/index.css"),
      "utf8",
    );
    // Expanded brand must not use ellipsis truncation.
    expect(css).toMatch(/\.brand\s*\{[^}]*white-space:\s*nowrap/s);
    expect(css).toMatch(/\.brand-sub\s*\{[^}]*white-space:\s*nowrap/s);
    expect(css).not.toMatch(/\.brand\s*\{[^}]*text-overflow:\s*ellipsis/s);
    expect(css).not.toMatch(/\.brand-sub\s*\{[^}]*text-overflow:\s*ellipsis/s);
    // Single subtle control, not the old bordered square pair.
    expect(css).toContain(".sidebar-control-btn");
    expect(css).not.toContain(".sidebar-icon-btn");
    expect(css).toMatch(/--sidebar-expanded:\s*18rem/);
  });

  it("falls back safely when storage is unavailable or corrupt", () => {
    expect(readSidebarPrefs(null)).toEqual({ pinned: true });
    expect(writeSidebarPrefs({ pinned: false }, null)).toEqual({ pinned: false });

    const brokenGet: Pick<Storage, "getItem"> = {
      getItem() {
        throw new Error("blocked");
      },
    };
    expect(readSidebarPrefs(brokenGet)).toEqual({ pinned: true });

    const brokenSet: Pick<Storage, "setItem"> = {
      setItem() {
        throw new Error("quota");
      },
    };
    expect(writeSidebarPrefs({ pinned: false }, brokenSet)).toEqual({ pinned: false });

    const corrupt = memoryStorage({ [SIDEBAR_PREFS_KEY]: "{not-json" });
    expect(readSidebarPrefs(corrupt)).toEqual({ pinned: true });

    const wrongShape = memoryStorage({ [SIDEBAR_PREFS_KEY]: JSON.stringify({ open: true }) });
    expect(readSidebarPrefs(wrongShape)).toEqual({ pinned: true });
  });
});

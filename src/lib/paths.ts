/**
 * Standalone root hosting (ADR-0005):
 * - SPA at /
 * - APIs at /api/*
 * Vite `base` and React Router `basename` must stay aligned with APP_BASENAME.
 * Override Vite with VITE_BASE_PATH only for legacy mount builds.
 */

export const APP_BASENAME = "";

/** Absolute API paths on the dedicated Vercel project. */
export const API = {
  notify: "/api/notify",
  action: "/api/action",
  invite: "/api/admin/invite",
  register: "/api/register",
  registrations: "/api/admin/registrations",
  cronReminders: "/api/cron/reminders",
} as const;

/** Resolve API origin from APP_BASE_URL. */
export function apiOriginFromAppBase(appBaseUrl: string): string {
  try {
    return new URL(appBaseUrl).origin;
  } catch {
    return "http://localhost:5173";
  }
}

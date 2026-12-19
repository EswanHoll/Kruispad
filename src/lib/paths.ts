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
  removeUser: "/api/admin/remove-user",
  updateUser: "/api/admin/update-user",
  cronReminders: "/api/cron/reminders",
} as const;

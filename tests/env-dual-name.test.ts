import { afterEach, describe, expect, it } from "vitest";
import {
  appBaseUrlEnv,
  env,
  kruispadNotifySecret,
  sendgridApiKeyEnv,
  sendgridFromEnv,
} from "../api/_env";

const TRACKED_KEYS = [
  "KRUISPAD_NOTIFY_SECRET__KRUISPAD",
  "KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD",
  "KRUISPAD_NOTIFY_SECRET",
  "APP_BASE_URL__KRUISPAD",
  "APP_BASE_URL__PROJ_KRUISPAD",
  "APP_BASE_URL",
  "VITE_APP_BASE_URL",
  "SENDGRID_FROM__KRUISPAD_NOREPLY",
  "SENDGRID_FROM__KRUISPAD",
  "SENDGRID_FROM__PROJ_KRUISPAD",
  "SENDGRID_FROM_EMAIL",
  "SENDGRID_FROM",
  "SENDGRID_API_KEY__GEKKOTECH",
  "SENDGRID_API_KEY__ORG_GEKKOTECH",
  "SENDGRID_API_KEY__ORG",
  "SENDGRID_API_KEY",
  "TEST_CANONICAL",
  "TEST_LEGACY",
  "TEST_UNSCOPED",
] as const;

const saved: Partial<Record<(typeof TRACKED_KEYS)[number], string | undefined>> = {};

function clearTracked() {
  for (const key of TRACKED_KEYS) {
    if (!(key in saved)) saved[key] = process.env[key];
    delete process.env[key];
  }
}

function restoreTracked() {
  for (const key of TRACKED_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  restoreTracked();
});

describe("env dual-name fallback (ADR-0006)", () => {
  it("returns the first non-empty name in order", () => {
    clearTracked();
    process.env.TEST_CANONICAL = "v2";
    process.env.TEST_LEGACY = "legacy";
    expect(env("TEST_CANONICAL", "TEST_LEGACY", "TEST_UNSCOPED")).toBe("v2");
  });

  it("skips empty strings and falls through", () => {
    clearTracked();
    process.env.TEST_CANONICAL = "";
    process.env.TEST_LEGACY = "legacy";
    expect(env("TEST_CANONICAL", "TEST_LEGACY")).toBe("legacy");
  });

  it("returns undefined when nothing is set", () => {
    clearTracked();
    expect(env("TEST_CANONICAL", "TEST_LEGACY")).toBeUndefined();
  });
});

describe("kruispadNotifySecret", () => {
  it("prefers v2 over legacy when both are set", () => {
    clearTracked();
    process.env.KRUISPAD_NOTIFY_SECRET__KRUISPAD = "v2-secret";
    process.env.KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD = "legacy-secret";
    expect(kruispadNotifySecret()).toBe("v2-secret");
  });

  it("uses legacy when v2 is unset", () => {
    clearTracked();
    process.env.KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD = "legacy-secret";
    expect(kruispadNotifySecret()).toBe("legacy-secret");
  });

  it("uses v2 when legacy is unset", () => {
    clearTracked();
    process.env.KRUISPAD_NOTIFY_SECRET__KRUISPAD = "v2-secret";
    expect(kruispadNotifySecret()).toBe("v2-secret");
  });

  it("falls back to unsuffixed runtime name", () => {
    clearTracked();
    process.env.KRUISPAD_NOTIFY_SECRET = "unsuffixed";
    expect(kruispadNotifySecret()).toBe("unsuffixed");
  });
});

describe("appBaseUrlEnv", () => {
  it("prefers v2 over legacy when both are set", () => {
    clearTracked();
    process.env.APP_BASE_URL__KRUISPAD = "https://app.kruispadhazeldean.co.za";
    process.env.APP_BASE_URL__PROJ_KRUISPAD = "https://legacy.example.test/kruispad";
    expect(appBaseUrlEnv()).toBe("https://app.kruispadhazeldean.co.za");
  });

  it("uses legacy when v2 is unset", () => {
    clearTracked();
    process.env.APP_BASE_URL__PROJ_KRUISPAD = "https://app.kruispadhazeldean.co.za";
    expect(appBaseUrlEnv()).toBe("https://app.kruispadhazeldean.co.za");
  });

  it("uses v2 when legacy is unset", () => {
    clearTracked();
    process.env.APP_BASE_URL__KRUISPAD = "https://app.kruispadhazeldean.co.za";
    expect(appBaseUrlEnv()).toBe("https://app.kruispadhazeldean.co.za");
  });

  it("falls back to unsuffixed APP_BASE_URL", () => {
    clearTracked();
    process.env.APP_BASE_URL = "http://localhost:5173";
    expect(appBaseUrlEnv()).toBe("http://localhost:5173");
  });
});

describe("sendgridFromEnv", () => {
  it("prefers noreply rename over SENDGRID_FROM__KRUISPAD when both are set", () => {
    clearTracked();
    process.env.SENDGRID_FROM__KRUISPAD_NOREPLY = "noreply@kruispadhazeldean.co.za";
    process.env.SENDGRID_FROM__KRUISPAD = "v2@gekkoflow.com";
    process.env.SENDGRID_FROM__PROJ_KRUISPAD = "legacy@gekkoflow.com";
    expect(sendgridFromEnv()).toBe("noreply@kruispadhazeldean.co.za");
  });

  it("prefers SENDGRID_FROM__KRUISPAD over legacy when noreply is unset", () => {
    clearTracked();
    process.env.SENDGRID_FROM__KRUISPAD = "v2@gekkoflow.com";
    process.env.SENDGRID_FROM__PROJ_KRUISPAD = "legacy@gekkoflow.com";
    expect(sendgridFromEnv()).toBe("v2@gekkoflow.com");
  });

  it("uses legacy when v2 names are unset", () => {
    clearTracked();
    process.env.SENDGRID_FROM__PROJ_KRUISPAD = "legacy@gekkoflow.com";
    expect(sendgridFromEnv()).toBe("legacy@gekkoflow.com");
  });

  it("uses SENDGRID_FROM__KRUISPAD when legacy is unset", () => {
    clearTracked();
    process.env.SENDGRID_FROM__KRUISPAD = "v2@gekkoflow.com";
    expect(sendgridFromEnv()).toBe("v2@gekkoflow.com");
  });

  it("preserves host unsuffixed SENDGRID_FROM_EMAIL", () => {
    clearTracked();
    process.env.SENDGRID_FROM_EMAIL = "noreply@gekkoflow.com";
    expect(sendgridFromEnv()).toBe("noreply@gekkoflow.com");
  });
});

describe("sendgridApiKeyEnv", () => {
  it("prefers __GEKKOTECH over grandfathered __ORG forms", () => {
    clearTracked();
    process.env.SENDGRID_API_KEY__GEKKOTECH = "v2-key";
    process.env.SENDGRID_API_KEY__ORG = "org-key";
    process.env.SENDGRID_API_KEY = "unsuffixed-key";
    expect(sendgridApiKeyEnv()).toBe("v2-key");
  });

  it("falls back through __ORG then unsuffixed host name", () => {
    clearTracked();
    process.env.SENDGRID_API_KEY__ORG = "org-key";
    expect(sendgridApiKeyEnv()).toBe("org-key");

    clearTracked();
    process.env.SENDGRID_API_KEY = "unsuffixed-key";
    expect(sendgridApiKeyEnv()).toBe("unsuffixed-key");
  });
});

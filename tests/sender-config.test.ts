import { afterEach, describe, expect, it } from "vitest";
import { sendgridFromEnv } from "../api/_env";

const KEYS = [
  "SENDGRID_FROM__KRUISPAD_NOREPLY",
  "SENDGRID_FROM__KRUISPAD",
  "SENDGRID_FROM__PROJ_KRUISPAD",
  "SENDGRID_FROM_EMAIL",
  "SENDGRID_FROM",
];

describe("sender configuration (M6)", () => {
  afterEach(() => {
    for (const key of KEYS) delete process.env[key];
  });

  it("returns undefined when no sender env is set (API must 503)", () => {
    for (const key of KEYS) delete process.env[key];
    expect(sendgridFromEnv()).toBeUndefined();
  });

  it("prefers verified kruispad noreply name", () => {
    process.env.SENDGRID_FROM__KRUISPAD_NOREPLY = "noreply@kruispadhazeldean.co.za";
    process.env.SENDGRID_FROM_EMAIL = "noreply@gekkoflow.com";
    expect(sendgridFromEnv()).toBe("noreply@kruispadhazeldean.co.za");
  });
});

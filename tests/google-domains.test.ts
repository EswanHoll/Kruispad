import { describe, expect, it } from "vitest";
import {
  emailDomain,
  GOOGLE_OAUTH_ALLOWED_DOMAINS,
  isGoogleOAuthDomainAllowed,
} from "../src/lib/googleDomains";

describe("Google OAuth domain allowlist (M5)", () => {
  it("allows church and GekkoTech domains", () => {
    expect(isGoogleOAuthDomainAllowed(`user@${GOOGLE_OAUTH_ALLOWED_DOMAINS[0]}`)).toBe(true);
    expect(isGoogleOAuthDomainAllowed(`ops@${GOOGLE_OAUTH_ALLOWED_DOMAINS[1]}`)).toBe(true);
    expect(GOOGLE_OAUTH_ALLOWED_DOMAINS).toEqual([
      "kruispadhazeldean.co.za",
      "gekkotech.co.za",
    ]);
  });

  it("rejects other domains", () => {
    expect(isGoogleOAuthDomainAllowed("user@gmail.com")).toBe(false);
    expect(isGoogleOAuthDomainAllowed("x@gekkoflow.com")).toBe(false);
    expect(isGoogleOAuthDomainAllowed("not-an-email")).toBe(false);
    expect(isGoogleOAuthDomainAllowed(null)).toBe(false);
  });

  it("parses domains case-insensitively", () => {
    expect(emailDomain("A@KruispadHazeldean.CO.ZA")).toBe("kruispadhazeldean.co.za");
    expect(isGoogleOAuthDomainAllowed("A@KruispadHazeldean.CO.ZA")).toBe(true);
  });
});

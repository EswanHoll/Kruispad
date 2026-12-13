import { describe, expect, it } from "vitest";
import {
  countByKind,
  MAX_POP_ATTACHMENTS,
  MAX_REQUEST_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  validateUploadFile,
} from "../src/lib/uploadLimits";

describe("upload limits (CT-11)", () => {
  it("accepts PDF/JPG/PNG under 10 MB within request cap", () => {
    expect(
      validateUploadFile({
        contentType: "application/pdf",
        byteSize: 1024,
        kind: "request",
        existingRequestCount: 0,
        existingPopCount: 0,
      }),
    ).toEqual({ ok: true });
  });

  it("rejects oversize files", () => {
    const result = validateUploadFile({
      contentType: "image/png",
      byteSize: MAX_UPLOAD_BYTES + 1,
      kind: "request",
      existingRequestCount: 0,
      existingPopCount: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/10 MB/);
  });

  it("rejects disallowed MIME types", () => {
    const result = validateUploadFile({
      contentType: "application/zip",
      byteSize: 100,
      kind: "request",
      existingRequestCount: 0,
      existingPopCount: 0,
    });
    expect(result.ok).toBe(false);
  });

  it("enforces 5 request attachments and 3 POP separately", () => {
    const tooManyRequest = validateUploadFile({
      contentType: "application/pdf",
      byteSize: 100,
      kind: "request",
      existingRequestCount: MAX_REQUEST_ATTACHMENTS,
      existingPopCount: 0,
    });
    expect(tooManyRequest.ok).toBe(false);

    const popOkWithFiveRequest = validateUploadFile({
      contentType: "image/jpeg",
      byteSize: 100,
      kind: "pop",
      existingRequestCount: MAX_REQUEST_ATTACHMENTS,
      existingPopCount: 0,
    });
    expect(popOkWithFiveRequest).toEqual({ ok: true });

    const tooManyPop = validateUploadFile({
      contentType: "image/jpeg",
      byteSize: 100,
      kind: "pop",
      existingRequestCount: 0,
      existingPopCount: MAX_POP_ATTACHMENTS,
    });
    expect(tooManyPop.ok).toBe(false);
  });

  it("counts kinds with default request for missing kind", () => {
    expect(countByKind([{ kind: "request" }, { kind: "pop" }, {}])).toEqual({
      request: 2,
      pop: 1,
    });
  });
});

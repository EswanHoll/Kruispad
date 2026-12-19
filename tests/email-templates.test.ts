import { describe, expect, it } from "vitest";
import {
  attachmentDisplayName,
  buildDeclineByHtml,
  buildDeclineReasonHtml,
  buildHtmlEmail,
  buildHtmlSummary,
  buildPlainSummary,
  escapeHtml,
  formatAttachmentHtmlItem,
  formatAttachmentPlainLine,
} from "../src/lib/emailTemplates";

/** Synthetic signed URL — not a real storage object. */
const SIGNED_URL =
  "https://example.supabase.co/storage/v1/object/sign/kruispad-attachments/11111111-1111-1111-1111-111111111111/invoice.pdf?token=synthetic-token";

describe("attachmentDisplayName", () => {
  it("uses the original file name when present", () => {
    expect(attachmentDisplayName("invoice.pdf", 0)).toBe("invoice.pdf");
  });

  it("falls back to Attachment N (1-based) when missing or blank", () => {
    expect(attachmentDisplayName(null, 0)).toBe("Attachment 1");
    expect(attachmentDisplayName(undefined, 1)).toBe("Attachment 2");
    expect(attachmentDisplayName("   ", 2)).toBe("Attachment 3");
  });
});

describe("formatAttachmentHtmlItem", () => {
  it("uses file name as link text and signed URL as href", () => {
    const html = formatAttachmentHtmlItem(
      { fileName: "quote.pdf", signedUrl: SIGNED_URL },
      0,
    );
    expect(html).toBe(`<li><a href="${SIGNED_URL}">quote.pdf</a></li>`);
    expect(html).toContain(`>${"quote.pdf"}</a>`);
    expect(html).toContain(`href="${SIGNED_URL}"`);
    expect(html).not.toMatch(/>(https?:\/\/[^<]+)</);
  });

  it("HTML-escapes a file name with special characters", () => {
    const dangerous = `inv<1>&"x".pdf`;
    const html = formatAttachmentHtmlItem(
      { fileName: dangerous, signedUrl: SIGNED_URL },
      0,
    );
    expect(html).toContain(`>${escapeHtml(dangerous)}</a>`);
    expect(html).toContain("inv&lt;1&gt;&amp;&quot;x&quot;.pdf");
    expect(html).not.toContain(`>${dangerous}<`);
    expect(html).toContain(`href="${SIGNED_URL}"`);
  });

  it("falls back to Attachment N as link text when file name is missing", () => {
    const html = formatAttachmentHtmlItem({ fileName: null, signedUrl: SIGNED_URL }, 3);
    expect(html).toBe(`<li><a href="${SIGNED_URL}">Attachment 4</a></li>`);
  });

  it("renders plain label without anchor when signed URL is missing", () => {
    expect(formatAttachmentHtmlItem({ fileName: "scan.png", signedUrl: null }, 0)).toBe(
      "<li>scan.png</li>",
    );
  });
});

describe("formatAttachmentPlainLine", () => {
  it("shows file name: url", () => {
    expect(
      formatAttachmentPlainLine({ fileName: "quote.pdf", signedUrl: SIGNED_URL }, 0),
    ).toBe(`- quote.pdf: ${SIGNED_URL}`);
  });

  it("falls back to Attachment N: url when name is missing", () => {
    expect(
      formatAttachmentPlainLine({ fileName: "", signedUrl: SIGNED_URL }, 0),
    ).toBe(`- Attachment 1: ${SIGNED_URL}`);
  });
});

describe("buildPlainSummary / buildHtmlSummary", () => {
  const base = {
    beneficiary: "Supplier Pty Ltd",
    amount: 1250.5,
    paymentType: "expense",
    dateRequested: "2026-10-27",
    description: "Office supplies",
    link: "https://app.kruispadhazeldean.co.za/requests/11111111-1111-1111-1111-111111111111",
  };

  it("builds plain summary with name: url attachment lines", () => {
    const plain = buildPlainSummary({
      ...base,
      attachments: [{ fileName: "inv.pdf", signedUrl: SIGNED_URL }],
    });
    expect(plain).toContain("Attachments:");
    expect(plain).toContain(`- inv.pdf: ${SIGNED_URL}`);
  });

  it("builds HTML summary with file name as link text (no raw URL visible)", () => {
    const html = buildHtmlSummary({
      ...base,
      attachments: [{ fileName: "inv.pdf", signedUrl: SIGNED_URL }],
    });
    expect(html).toContain(`<a href="${SIGNED_URL}">inv.pdf</a>`);
    // Visible text between tags must not be the signed URL.
    expect(html).not.toMatch(new RegExp(`>${SIGNED_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<`));
  });

  it("wires summary into full HTML email", () => {
    const summaryHtml = buildHtmlSummary({
      ...base,
      attachments: [
        { fileName: `inv<1>&"x".pdf`, signedUrl: SIGNED_URL },
        { fileName: null, signedUrl: SIGNED_URL },
      ],
    });
    const email = buildHtmlEmail({
      title: "Kruispad — Supplier Pty Ltd — awaiting your approval",
      intro: "A payment request was submitted.",
      summaryHtml,
      buttons: [
        {
          label: "Approve",
          url: "https://app.kruispadhazeldean.co.za/action/synthetic-token",
          primary: true,
        },
      ],
    });
    expect(email).toContain('href="' + SIGNED_URL + '">inv&lt;1&gt;&amp;&quot;x&quot;.pdf</a>');
    expect(email).toContain(`<a href="${SIGNED_URL}">Attachment 2</a>`);
    expect(email).toContain("Approve");
  });

  it("escapes decline reason HTML and wires afterIntroHtml", () => {
    const reason = `Bad <script>x</script> & "y"`;
    const block = buildDeclineReasonHtml(reason);
    expect(block).toBe(
      `<p style="margin:0 0 12px;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>`,
    );
    expect(block).not.toContain("<script>");
    const email = buildHtmlEmail({
      title: "Declined",
      intro: "Your request was declined.",
      afterIntroHtml: block,
      summaryHtml: "<div>summary</div>",
      buttons: [{ label: "Sign in", url: "https://example.com/login" }],
    });
    expect(email).toContain(block);
  });

  it("escapes Declined by role and name (CT-26)", () => {
    const name = `Pat <script>x</script> & "y"`;
    const block = buildDeclineByHtml("Approver 1", name);
    expect(block).toBe(
      `<p style="margin:0 0 12px;"><strong>Declined by:</strong> Approver 1 (${escapeHtml(name)})</p>`,
    );
    expect(block).not.toContain("<script>");
    const withReason = [block, buildDeclineReasonHtml("Missing quote")].join("\n  ");
    const email = buildHtmlEmail({
      title: "Declined",
      intro: "Your request was declined.",
      afterIntroHtml: withReason,
      summaryHtml: "<div>summary</div>",
      buttons: [{ label: "Sign in", url: "https://example.com/login" }],
    });
    expect(email.indexOf("<strong>Declined by:</strong>")).toBeLessThan(
      email.indexOf("<strong>Reason:</strong>"),
    );
  });
});

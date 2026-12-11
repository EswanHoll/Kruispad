import sgMail from "@sendgrid/mail";
import { sendgridApiKeyEnv, sendgridFromEnv } from "./_env.js";

export type SimpleMail = {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
};

/** Send one or more messages via SendGrid. No-ops (returns false) when not configured. */
export async function sendSimpleMail(messages: SimpleMail | SimpleMail[]): Promise<boolean> {
  const apiKey = sendgridApiKeyEnv();
  const from = sendgridFromEnv();
  if (!apiKey || !from) return false;

  const list = Array.isArray(messages) ? messages : [messages];
  if (list.length === 0) return false;

  sgMail.setApiKey(apiKey);
  await sgMail.send(
    list.map((m) => ({
      to: m.to,
      from,
      subject: m.subject,
      text: m.text,
      html: m.html,
    })),
  );
  return true;
}

export function brandedHtml(opts: {
  title: string;
  intro: string;
  bodyHtml?: string;
  button?: { label: string; url: string };
}): string {
  const button = opts.button
    ? `<p><a href="${opts.button.url}" style="display:inline-block;padding:12px 18px;background:#1d3557;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:700;">${opts.button.label}</a></p>`
    : "";
  return `<!doctype html><html><body style="font-family:Montserrat,Arial,sans-serif;color:#212121;line-height:1.5;">
  <h1 style="font-family:Baskervville,Georgia,serif;color:#1d3557;">${opts.title}</h1>
  <p>${opts.intro}</p>
  ${opts.bodyHtml ?? ""}
  ${button}
  </body></html>`;
}

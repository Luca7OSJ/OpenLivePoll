import nodemailer from "nodemailer";
import { config } from "./config";

const mailer = nodemailer.createTransport({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  secure: config.SMTP_SECURE,
  requireTLS: config.SMTP_REQUIRE_TLS,
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 10000,
  auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
});

type Link = { label: string; url: string };
export type Mail = {
  subject: string;
  title: string;
  text: string;
  action: Link;
  hint?: string;
  secondary?: Link;
  ignore: string;
};

const escape = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function plainText({ title, text, action, hint, secondary, ignore }: Mail) {
  return [title, text, `${action.label}:\n${action.url}`, hint, secondary && `${secondary.label}\n${secondary.url}`, ignore,
    ["--", config.APP_NAME, config.origin, config.APP_CONTACT_EMAIL].filter(Boolean).join("\n")].filter(Boolean).join("\n\n") + "\n";
}

// Mail clients ignore most modern CSS, so the layout uses tables and inline styles.
function html({ title, text, action, hint, secondary, ignore }: Mail) {
  const font = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const name = escape(config.APP_NAME);
  const url = escape(action.url);
  const origin = escape(config.origin);
  const contact = escape(config.APP_CONTACT_EMAIL);
  const small = `margin:0 0 12px;${font};font-size:13px;line-height:20px;color:#6b7280`;
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escape(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6">
<div style="display:none;max-height:0;overflow:hidden">${escape(text)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4f6"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td style="padding:0 4px 20px"><a href="${origin}" style="${font};font-size:18px;font-weight:700;color:#333333;text-decoration:none"><img src="${origin}/mail-logo.png" width="32" height="32" alt="" style="border:0;vertical-align:middle;margin-right:10px">${name}</a></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e5e7eb;border-top:4px solid #2563eb;border-radius:8px;padding:32px 28px 20px">
<h1 style="margin:0 0 12px;${font};font-size:24px;line-height:32px;font-weight:700;color:#333333">${escape(title)}</h1>
<p style="margin:0 0 24px;${font};font-size:16px;line-height:25px;color:#333333">${escape(text)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#2563eb" style="border-radius:6px"><a href="${url}" style="display:inline-block;padding:13px 22px;${font};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none">${escape(action.label)}</a></td></tr></table>
<p style="margin:24px 0 12px;${font};font-size:13px;line-height:20px;color:#6b7280">${hint ? `${escape(hint)} ` : ""}Falls der Button nicht funktioniert, kopiere diesen Link in deinen Browser:<br><a href="${url}" style="color:#1d4ed8;word-break:break-all">${url}</a></p>
${secondary ? `<p style="${small}"><a href="${escape(secondary.url)}" style="color:#1d4ed8">${escape(secondary.label)}</a></p>` : ""}
</td></tr>
<tr><td style="padding:20px 4px 0"><p style="${small}">${escape(ignore)}</p>
<p style="${small}"><a href="${origin}" style="color:#6b7280">${escape(new URL(config.origin).host)}</a>${contact && ` &middot; <a href="mailto:${contact}" style="color:#6b7280">${contact}</a>`}</p></td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}

export async function sendMail(to: string, mail: Mail) {
  await mailer.sendMail({
    from: { name: config.APP_NAME, address: config.SMTP_FROM }, to, subject: mail.subject, text: plainText(mail), html: html(mail),
  });
}

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { config } from "./config";
import { db } from "./db";
import { account, session, user, verification } from "./schema";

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

async function sendLink(to: string, subject: string, instruction: string, url: string, note = "") {
  await mailer.sendMail({ from: config.SMTP_FROM, to, subject, text: `${instruction}\n\n${url}\n${note && `\n${note}\n`}` });
}

// The sign-up response stays identical for new and existing addresses. Only the mailbox owner learns about the account.
async function handleRepeatedSignUp(existing: { email: string; emailVerified: boolean }): Promise<void> {
  if (existing.emailVerified) {
    await sendLink(existing.email, "Du hast bereits ein Konto",
      "Mit dieser E-Mail-Adresse besteht bereits ein Konto. Dein bisheriges Passwort gilt weiterhin. Hier kannst du dich anmelden.",
      `${config.origin}/login`, `Passwort vergessen? ${config.origin}/forgot`);
  } else {
    // The password from the repeated sign-up is not stored, so the owner sets one through the emailed link.
    await auth.api.requestPasswordReset({ body: { email: existing.email, redirectTo: "/reset" } });
  }
}

export const auth = betterAuth({
  appName: config.APP_NAME,
  baseURL: config.origin,
  secret: config.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
  advanced: {
    useSecureCookies: config.secureCookies,
    ipAddress: {
      ipAddressHeaders: config.TRUST_PROXY ? ["x-forwarded-for"] : [],
      disableIpTracking: !config.TRUST_PROXY,
    },
  },
  rateLimit: { enabled: true },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 10,
    revokeSessionsOnPasswordReset: true,
    onExistingUserSignUp: ({ user }) => handleRepeatedSignUp(user),
    sendResetPassword: ({ user, url }) => user.emailVerified
      ? sendLink(user.email, "Passwort zurücksetzen", "Öffne diesen Link, um ein neues Passwort zu setzen.", url)
      : sendLink(user.email, "Konto bestätigen und Passwort festlegen",
        "Für diese E-Mail-Adresse gibt es ein Konto, das noch nicht bestätigt ist. Öffne diesen Link, um ein Passwort festzulegen und das Konto zu bestätigen.", url),
    // Reset links are only sent by email, so using one also proves access to the mailbox.
    onPasswordReset: async ({ user: owner }) => {
      if (!owner.emailVerified) await db.update(user).set({ emailVerified: true }).where(eq(user.id, owner.id));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    expiresIn: 24 * 60 * 60,
    autoSignInAfterVerification: false,
    sendVerificationEmail: ({ user, url }) => sendLink(user.email, "E-Mail-Adresse bestätigen", "Öffne diesen Link, um dein Konto zu bestätigen.", url),
  },
  user: {
    deleteUser: {
      enabled: true,
      sendDeleteAccountVerification: ({ user, url }) => sendLink(user.email, "Konto löschen", "Öffne diesen Link, um dein Konto und deine Präsentationen zu löschen.", url),
    },
  },
});

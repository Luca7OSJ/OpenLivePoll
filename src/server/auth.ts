import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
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

async function sendLink(to: string, subject: string, instruction: string, url: string) {
  await mailer.sendMail({ from: config.SMTP_FROM, to, subject, text: `${instruction}\n\n${url}\n` });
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
    sendResetPassword: ({ user, url }) => sendLink(user.email, "Passwort zurücksetzen", "Öffne diesen Link, um ein neues Passwort zu setzen.", url),
  },
  emailVerification: {
    sendOnSignUp: true,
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

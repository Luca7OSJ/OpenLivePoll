import "dotenv/config";
import { z } from "zod";
import { defaultAppName } from "../shared/site";

const env = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default("127.0.0.1"),
  APP_URL: z.url({ protocol: /^https?$/ }).default("http://127.0.0.1:5173"),
  APP_NAME: z.string().trim().min(1).max(75).default(defaultAppName),
  APP_SOURCE_URL: z.union([z.httpUrl(), z.literal("")]).default(""),
  APP_LEGAL_URL: z.union([z.httpUrl(), z.literal("")]).default(""),
  APP_CONTACT_EMAIL: z.union([z.email(), z.literal("")]).default(""),
  GA_MEASUREMENT_ID: z.union([z.string().regex(/^G-[A-Z0-9]+$/u), z.literal("")]).default(""),
  TRUST_PROXY: z.stringbool().default(false),
  BETTER_AUTH_SECRET: z.string().min(32),
  SMTP_HOST: z.string().min(1).default("127.0.0.1"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_REQUIRE_TLS: z.stringbool().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.email().default("live@example.test"),
}).parse(process.env);

export const config = {
  ...env,
  origin: new URL(env.APP_URL).origin,
  secureCookies: new URL(env.APP_URL).protocol === "https:",
};

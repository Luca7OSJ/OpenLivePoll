import "dotenv/config";
import { z } from "zod";
import { defaultAppName, type SignInProvider } from "../shared/site";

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
  GOOGLE_CLIENT_ID: z.string().trim().default(""),
  GOOGLE_CLIENT_SECRET: z.string().trim().default(""),
  GITHUB_CLIENT_ID: z.string().trim().default(""),
  GITHUB_CLIENT_SECRET: z.string().trim().default(""),
  TRUST_PROXY: z.stringbool().default(false),
  BETTER_AUTH_SECRET: z.string().min(32),
  SMTP_HOST: z.string().min(1).default("127.0.0.1"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_REQUIRE_TLS: z.stringbool().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.email().default("live@example.test"),
}).superRefine((values, context) => {
  for (const provider of ["GOOGLE", "GITHUB"] as const) {
    if (Boolean(values[`${provider}_CLIENT_ID`]) !== Boolean(values[`${provider}_CLIENT_SECRET`])) {
      context.addIssue({ code: "custom", path: [`${provider}_CLIENT_ID`], message: `Set both ${provider}_CLIENT_ID and ${provider}_CLIENT_SECRET, or neither.` });
    }
  }
}).parse(process.env);

const signInProviders: SignInProvider[] = [];
if (env.GOOGLE_CLIENT_ID) signInProviders.push("google");
if (env.GITHUB_CLIENT_ID) signInProviders.push("github");

export const config = {
  ...env,
  signInProviders,
  origin: new URL(env.APP_URL).origin,
  secureCookies: new URL(env.APP_URL).protocol === "https:",
};

import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { newestLink } from "./inbox";

/** Creates a confirmed host account through the API and signs the page in. */
export async function signIn(page: Page) {
  const credentials = { email: `host-${randomUUID()}@example.test`, password: "example-host-password" };
  expect((await page.request.post("/api/auth/sign-up/email", { data: { ...credentials, name: "Lehrperson", callbackURL: "/login" } })).ok()).toBe(true);
  await page.goto(await newestLink(credentials.email, "verify-email"));
  expect((await page.request.post("/api/auth/sign-in/email", { data: credentials })).ok()).toBe(true);
}

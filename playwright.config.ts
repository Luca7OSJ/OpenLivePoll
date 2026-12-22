import { defineConfig, devices } from "@playwright/test";
import { testAuthSecret } from "./tests/auth-secret";

const baseURL = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3018";
const port = new URL(baseURL).port || "3018";
const smtpPort = process.env.TEST_SMTP_PORT ?? "11025";
const inboxPort = process.env.TEST_INBOX_PORT ?? "18025";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  timeout: 50000,
  use: { ...devices["Desktop Chrome"], baseURL, trace: "retain-on-failure" },
  webServer: [
    { command: "node tests/smtp.mjs", url: `http://127.0.0.1:${inboxPort}` },
    {
      command: "npm start",
      url: `${baseURL}/api/health`,
      env: {
        ...process.env,
        PORT: port,
        APP_URL: baseURL,
        HOST: "127.0.0.1",
        SMTP_PORT: smtpPort,
        SMTP_HOST: "127.0.0.1",
        SMTP_SECURE: "false",
        SMTP_REQUIRE_TLS: "false",
        SMTP_USER: "",
        SMTP_PASSWORD: "",
        BETTER_AUTH_SECRET: testAuthSecret,
      },
    },
  ],
});

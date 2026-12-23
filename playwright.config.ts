import { defineConfig, devices } from "@playwright/test";
import { testAuthSecret } from "./tests/auth-secret";

const baseURL = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3018";
const smtpPort = process.env.TEST_SMTP_PORT ?? "11025";
const inboxPort = process.env.TEST_INBOX_PORT ?? "18025";
const analyticsPort = process.env.TEST_ANALYTICS_PORT ?? "3019";
export const analyticsBaseURL = `http://127.0.0.1:${analyticsPort}`;
export const analyticsId = "G-TEST123456";

// The second app also offers sign-in with Google and GitHub, whose servers are replaced by a mock.
export const providerBaseURL = analyticsBaseURL;

const app = (url: string, analytics: string, providers = false) => ({
  command: providers ? "node --import ./tests/provider-mock.mjs dist/server/index.js" : "npm start",
  url: `${url}/api/health`,
  env: {
    ...process.env,
    PORT: new URL(url).port || "3018",
    APP_URL: url,
    HOST: "127.0.0.1",
    GA_MEASUREMENT_ID: analytics,
    GOOGLE_CLIENT_ID: providers ? "test-google" : "",
    GOOGLE_CLIENT_SECRET: providers ? "test-google-secret" : "",
    GITHUB_CLIENT_ID: providers ? "test-github" : "",
    GITHUB_CLIENT_SECRET: providers ? "test-github-secret" : "",
    SMTP_PORT: smtpPort,
    SMTP_HOST: "127.0.0.1",
    SMTP_SECURE: "false",
    SMTP_REQUIRE_TLS: "false",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    BETTER_AUTH_SECRET: testAuthSecret,
  },
});

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  timeout: 50000,
  use: { ...devices["Desktop Chrome"], baseURL, trace: "retain-on-failure" },
  webServer: [
    { command: "node tests/smtp.mjs", url: `http://127.0.0.1:${inboxPort}` },
    app(baseURL, ""),
    app(analyticsBaseURL, analyticsId, true),
  ],
});

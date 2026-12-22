import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";

export async function provision(port) {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to a migrated test database");
  const base = `http://127.0.0.1:${port}`;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const emails = [];
  let server;
  let mail;
  const smtpPort = port + 100;
  const inboxPort = port + 200;

  async function ready(url, child) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (child.exitCode !== null) break;
      try {
        if ((await fetch(url, { signal: AbortSignal.timeout(500) })).ok) return;
      } catch {}
      await delay(100);
    }
    throw new Error(`Fixture failed to start at ${url}`);
  }
  async function stop(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  }
  async function start() {
    server = spawn(process.execPath, ["dist/server/index.js"], {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...process.env, HOST: "127.0.0.1", PORT: String(port), APP_URL: base, SMTP_HOST: "127.0.0.1",
        SMTP_PORT: String(smtpPort), SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false", SMTP_USER: "",
        SMTP_PASSWORD: "", TRUST_PROXY: "false", BETTER_AUTH_SECRET: "automated-transport-test-secret-only-93b1f",
      },
    });
    await ready(`${base}/api/health`, server);
  }
  async function close() {
    await Promise.all([stop(server), stop(mail)]);
    try { await pool.query('DELETE FROM "user" WHERE email = ANY($1)', [emails]); }
    finally { await pool.end(); }
  }

  function request(path, { method = "GET", data, cookie, ...options } = {}) {
    const headers = { origin: base };
    if (cookie) headers.cookie = cookie;
    if (data !== undefined) headers["content-type"] = "application/json";
    return fetch(`${base}/api${path}`, { method, headers, body: JSON.stringify(data), ...options });
  }
  async function json(path, options) {
    const response = await request(path, options);
    if (!response.ok) throw new Error(`${response.status} ${path}: ${await response.text()}`);
    return response.status === 204 ? undefined : response.json();
  }
  async function host() {
    const email = `fixture-${randomUUID()}@example.test`;
    emails.push(email);
    const credentials = { email, password: "fixture-password-host" };
    await json("/auth/sign-up/email", { method: "POST", data: { ...credentials, name: "Fixture", callbackURL: "/login" } });
    const read = await fetch(`http://127.0.0.1:${inboxPort}/?email=${encodeURIComponent(email)}`);
    const [message] = await read.json();
    const [url] = message.match(/https?:\/\/[^\s]+/g);
    const verify = await fetch(url, { redirect: "manual" });
    if (verify.status !== 302 || new URL(verify.headers.get("location"), base).searchParams.has("error")) {
      throw new Error(`Fixture email verification failed: ${verify.status}`);
    }
    const signIn = await request("/auth/sign-in/email", { method: "POST", data: credentials });
    if (!signIn.ok) throw new Error(`Fixture sign-in failed: ${signIn.status}`);
    return signIn.headers.getSetCookie().map((header) => header.split(";")[0]).join("; ");
  }
  async function join(code) {
    const response = await request("/live/join", { method: "POST", data: { code } });
    if (!response.ok) throw new Error(`Failed to join ${code}: ${response.status}`);
    const { id } = await response.json();
    return { id, cookie: response.headers.getSetCookie()[0].split(";")[0] };
  }
  async function room(cookie, content) {
    const deck = await json("/decks", { method: "POST", cookie, data: content });
    const { id } = await json(`/decks/${deck.id}/rooms`, { method: "POST", cookie });
    const { code } = await json(`/live/${id}/state?view=host`, { cookie });
    return { deck, id, code, path: `/live/${id}` };
  }
  try {
    mail = spawn(process.execPath, ["tests/smtp.mjs"], {
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, TEST_SMTP_PORT: String(smtpPort), TEST_INBOX_PORT: String(inboxPort) },
    });
    await ready(`http://127.0.0.1:${inboxPort}`, mail);
    await start();
    return { base, pool, start, stop: () => stop(server), close, request, json, host, join, room };
  } catch (error) {
    await close();
    throw error;
  }
}

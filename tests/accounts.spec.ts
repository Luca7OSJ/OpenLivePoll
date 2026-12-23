import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import { testAuthSecret } from "./auth-secret";
import { htmlMessagesFor, messagesFor, newestLink, rejectMail } from "./inbox";

// One test per account use case. Add new cases here and run them with `npm run test:accounts`.
test.use({ actionTimeout: 8000 });

const password = "erstes-beispiel-passwort";
const otherPassword = "zweites-beispiel-passwort";
const wrongLogin = "Die Anmeldung ist fehlgeschlagen. Prüfe E-Mail und Passwort.";
const verified = "Deine E-Mail-Adresse wurde bestätigt.";
const newAddress = () => `konto-${randomUUID()}@example.test`;

let pool: pg.Pool;
test.beforeAll(() => { pool = new pg.Pool({ connectionString: process.env.DATABASE_URL }); });
test.afterAll(() => pool.end());

// The app allows 30 account emails per minute and client. Pause before a test that could exceed the limit.
const mailRequests: number[] = [];
test.beforeEach(async ({ page }) => {
  const wait = (mailRequests.at(-20) ?? 0) + 61000 - Date.now();
  if (wait > 0) {
    test.setTimeout(50000 + wait);
    await delay(wait);
  }
  page.on("request", (request) => {
    if (/\/api\/auth\/(sign-up\/email|send-verification-email|request-password-reset)$/.test(request.url())) mailRequests.push(Date.now());
  });
});

async function register(page: Page, email: string, secret = password) {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Lehrperson");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByRole("status")).toContainText("Prüfe dein Postfach");
}

async function submitLogin(page: Page, email: string, secret = password) {
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
}

async function login(page: Page, email: string, secret = password) {
  await page.goto("/login");
  await submitLogin(page, email, secret);
}

const expectSignedIn = (page: Page) => expect(page.getByRole("heading", { name: "Meine Präsentationen" })).toBeVisible();

async function confirmedAccount() {
  const email = newAddress();
  const id = randomUUID();
  await pool.query('INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)', [id, "Lehrperson", email]);
  await pool.query("INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES ($1, $2, 'credential', $2, $3)",
    [randomUUID(), id, await hashPassword(password)]);
  return email;
}

async function requestReset(page: Page, email: string) {
  await page.goto("/forgot");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByRole("button", { name: "Link anfordern" }).click();
  await expect(page.getByRole("status")).toContainText("Falls ein Konto zu dieser Adresse existiert");
  return page.getByRole("status").innerText();
}

async function choosePassword(page: Page, secret: string) {
  await page.getByLabel("Neues Passwort", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Passwort speichern" }).click();
}

function expiredVerification(link: string) {
  const url = new URL(link);
  const [header, payload] = url.searchParams.get("token")!.split(".") as [string, string];
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  const past = Math.floor(Date.now() / 1000) - 60;
  const body = `${header}.${Buffer.from(JSON.stringify({ ...claims, iat: past - 60, exp: past })).toString("base64url")}`;
  url.searchParams.set("token", `${body}.${createHmac("sha256", testAuthSecret).update(body).digest("base64url")}`);
  return url.href;
}

test.describe("Registrierung", () => {
  test("neues Konto lässt sich erst nach der Bestätigung nutzen", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    await login(page, email);
    await expect(page.getByRole("alert")).toContainText("Bestätige zuerst deine E-Mail-Adresse.");
    await page.goto(await newestLink(email, "verify-email"));
    await expect(page.getByText(verified)).toBeVisible();
    await submitLogin(page, email);
    await expectSignedIn(page);
  });

  test("Bestätigungslink funktioniert auf einem anderen Gerät", async ({ page, browser }) => {
    const email = newAddress();
    await register(page, email);
    const phone = await browser.newContext();
    try {
      const other = await phone.newPage();
      await other.goto(await newestLink(email, "verify-email"));
      await expect(other.getByText(verified)).toBeVisible();
    } finally { await phone.close(); }
    await login(page, email);
    await expectSignedIn(page);
  });

  test("Bestätigungsmail gelöscht: neue Mail über die Anmeldung anfordern", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    await login(page, email);
    await page.getByRole("button", { name: "Bestätigung erneut senden" }).click();
    await expect(page.getByRole("status")).toContainText("neue Bestätigungsmail");
    await expect.poll(async () => (await messagesFor(email)).length).toBe(2);
    await page.goto(await newestLink(email, "verify-email"));
    await submitLogin(page, email);
    await expectSignedIn(page);
  });

  test("erneute Registrierung mit bestätigtem Konto weist per Mail auf das Konto hin", async ({ page }) => {
    const fresh = newAddress();
    await register(page, fresh);
    const freshNotice = await page.getByRole("status").innerText();
    const email = await confirmedAccount();
    await register(page, email, otherPassword);
    // The page must not reveal to strangers whether an address has an account.
    expect(await page.getByRole("status").innerText()).toBe(freshNotice);
    await expect(page.getByRole("status")).toContainText("bereits ein Konto");
    await expect.poll(async () => (await messagesFor(email)).at(-1)).toContain("besteht bereits ein Konto");
    await page.goto(await newestLink(email, "/login"));
    await submitLogin(page, email, otherPassword);
    await expect(page.getByRole("alert")).toContainText(wrongLogin);
    await submitLogin(page, email);
    await expectSignedIn(page);
  });

  test("erneute Registrierung mit unbestätigtem Konto führt zu einem nutzbaren Konto", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    await register(page, email, otherPassword);
    await page.goto(await newestLink(email, "reset-password"));
    await choosePassword(page, otherPassword);
    await expect(page.getByText("Dein Passwort wurde geändert.")).toBeVisible();
    await submitLogin(page, email, otherPassword);
    await expectSignedIn(page);
  });

  test("Groß- und Kleinschreibung der E-Mail-Adresse spielt keine Rolle", async ({ page }) => {
    const email = await confirmedAccount();
    await register(page, email.toUpperCase(), otherPassword);
    await expect.poll(async () => (await messagesFor(email)).at(-1)).toContain("besteht bereits ein Konto");
    await login(page, email.toUpperCase());
    await expectSignedIn(page);
  });

  test("Versand schlägt fehl: Fehler wird beim erneuten Senden gezeigt und lässt sich beheben", async ({ page }) => {
    const email = newAddress();
    await rejectMail(email, true);
    await register(page, email);
    const resend = page.getByRole("button", { name: "Bestätigung erneut senden" });
    await resend.click();
    await expect(page.getByRole("alert")).toContainText("konnte nicht versendet werden");
    await rejectMail(email, false);
    await resend.click();
    await page.goto(await newestLink(email, "verify-email"));
    await submitLogin(page, email);
    await expectSignedIn(page);
  });

  test("gelöschtes Konto: Adresse lässt sich neu registrieren", async ({ page }) => {
    const email = await confirmedAccount();
    await pool.query('DELETE FROM "user" WHERE email = $1', [email]);
    await login(page, email);
    await expect(page.getByRole("alert")).toContainText(wrongLogin);
    await register(page, email, otherPassword);
    await page.goto(await newestLink(email, "verify-email"));
    await submitLogin(page, email, otherPassword);
    await expectSignedIn(page);
  });

  test("zu kurzes Passwort wird auch vom Server abgelehnt", async ({ page }) => {
    const email = newAddress();
    const response = await page.request.post("/api/auth/sign-up/email", { data: { email, password: "zu-kurz", name: "Test" } });
    expect(response.status()).toBe(400);
    expect(await messagesFor(email)).toEqual([]);
  });
});

test.describe("Bestätigungslink", () => {
  test("abgelaufener Link meldet den Fehler und ermöglicht eine neue Bestätigung", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    await page.goto(expiredVerification(await newestLink(email, "verify-email")));
    await expect(page.getByRole("alert")).toContainText("Der Bestätigungslink ist abgelaufen.");
    await expect(page.getByText(verified)).toHaveCount(0);
    const resend = page.getByRole("button", { name: "Bestätigung erneut senden" });
    await resend.click();
    await expect(page.getByRole("alert")).toContainText("Gib zuerst deine E-Mail-Adresse ein.");
    await page.getByLabel("E-Mail", { exact: true }).fill(email);
    await resend.click();
    await expect.poll(async () => (await messagesFor(email)).length).toBe(2);
    await page.goto(await newestLink(email, "verify-email"));
    await expect(page.getByText(verified)).toBeVisible();
    await submitLogin(page, email);
    await expectSignedIn(page);
  });

  test("beschädigter Link bestätigt nichts", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    const url = new URL(await newestLink(email, "verify-email"));
    url.searchParams.set("token", url.searchParams.get("token")!.slice(0, -8));
    await page.goto(url.href);
    await expect(page.getByRole("alert")).toContainText("Der Bestätigungslink ist ungültig.");
    await expect(page.getByText(verified)).toHaveCount(0);
    await submitLogin(page, email);
    await expect(page.getByRole("alert")).toContainText("Bestätige zuerst deine E-Mail-Adresse.");
  });

  test("zweiter Klick auf denselben Link bleibt erfolgreich", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    const link = await newestLink(email, "verify-email");
    for (let visit = 0; visit < 2; visit++) {
      await page.goto(link);
      await expect(page.getByText(verified)).toBeVisible();
    }
    await submitLogin(page, email);
    await expectSignedIn(page);
  });
});

test.describe("Passwort zurücksetzen", () => {
  test("unbekannte Adresse: gleiche Meldung wie bei einem Konto, aber keine Mail", async ({ page }) => {
    const known = await confirmedAccount();
    const unknown = newAddress();
    const unknownNotice = await requestReset(page, unknown);
    expect(await requestReset(page, known)).toBe(unknownNotice);
    await newestLink(known, "reset-password");
    expect(await messagesFor(unknown)).toEqual([]);
    await expect(page.getByRole("link", { name: "Konto erstellen" })).toBeVisible();
  });

  test("neues Passwort ersetzt das alte und der Link gilt nur einmal", async ({ page }) => {
    const email = await confirmedAccount();
    await requestReset(page, email);
    const link = await newestLink(email, "reset-password");
    await page.goto(link);
    await choosePassword(page, otherPassword);
    await expect(page.getByText("Dein Passwort wurde geändert.")).toBeVisible();
    await submitLogin(page, email);
    await expect(page.getByRole("alert")).toContainText(wrongLogin);
    await submitLogin(page, email, otherPassword);
    await expectSignedIn(page);
    await page.goto(link);
    await expect(page.getByRole("alert")).toContainText("Der Link ist ungültig oder abgelaufen.");
    await page.getByRole("link", { name: "Neuen Link anfordern" }).click();
    await expect(page).toHaveURL(/\/forgot$/);
  });

  test("Link läuft ab, während das Formular offen ist", async ({ page }) => {
    const email = await confirmedAccount();
    await requestReset(page, email);
    await page.goto(await newestLink(email, "reset-password"));
    const token = new URL(page.url()).searchParams.get("token");
    const { rowCount } = await pool.query("UPDATE verification SET expires_at = now() - interval '1 minute' WHERE identifier = $1", [`reset-password:${token}`]);
    expect(rowCount).toBe(1);
    await choosePassword(page, otherPassword);
    await expect(page.getByRole("alert")).toContainText("Der Link ist ungültig oder abgelaufen.");
    await login(page, email);
    await expectSignedIn(page);
  });

  test("unbestätigtes Konto wird durch das Zurücksetzen bestätigt", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    await requestReset(page, email);
    await page.goto(await newestLink(email, "reset-password"));
    await choosePassword(page, otherPassword);
    await expect(page.getByText("Dein Passwort wurde geändert.")).toBeVisible();
    await submitLogin(page, email, otherPassword);
    await expectSignedIn(page);
  });
});

test.describe("Anmeldung", () => {
  test("falsches Passwort und unbekannte Adresse zeigen dieselbe Meldung", async ({ page }) => {
    const email = await confirmedAccount();
    for (const address of [email, newAddress()]) {
      await login(page, address, "falsches-passwort");
      await expect(page.getByRole("alert")).toHaveText(wrongLogin);
    }
  });

  test("zu viele Versuche und Serverfehler werden nicht als falsches Passwort gemeldet", async ({ page }) => {
    let status = 429;
    await page.route("**/api/auth/sign-in/email", (route) => route.fulfill({ status, json: { message: "test" } }));
    await login(page, newAddress());
    await expect(page.getByRole("alert")).toContainText("Zu viele Versuche.");
    status = 500;
    await login(page, newAddress());
    await expect(page.getByRole("alert")).toContainText("gerade nicht möglich");
  });
});

test.describe("Gestaltung", () => {
  test("Button in der gestalteten Mail bestätigt das Konto und das Logo lädt", async ({ page, request }) => {
    const email = newAddress();
    await register(page, email);
    await newestLink(email, "verify-email");
    const [mail] = await htmlMessagesFor(email);
    const markup = mail!.slice(mail!.indexOf("<!doctype html>"));
    await page.setContent(markup);
    const logo = await page.locator("img").getAttribute("src");
    const image = await request.get(logo!);
    expect(image.headers()).toMatchObject({ "content-type": "image/png", "cross-origin-resource-policy": "cross-origin" });
    await page.getByRole("link", { name: "E-Mail-Adresse bestätigen", exact: true }).click();
    await expect(page.getByText(verified)).toBeVisible();
    await submitLogin(page, email);
    await expectSignedIn(page);
  });

  test("Favicons sind eingebunden und erreichbar", async ({ page, request }) => {
    await page.goto("/");
    const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
    expect(icons).toHaveLength(3);
    for (const icon of icons) expect((await request.get(icon)).headers()["content-type"]).toMatch(/^image\//);
  });
});

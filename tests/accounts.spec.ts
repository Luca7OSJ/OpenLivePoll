import "dotenv/config";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test, type Page, type Route } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import { providerBaseURL } from "../playwright.config";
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

interface Identity { id: string; email: string; verified?: boolean; name?: string }

/** Stands in for the consent page of Google or GitHub and returns with the given identity, or with an error. */
async function answerAs(page: Page, identity: Identity | "access_denied") {
  const { id, email, verified: confirmed = true, name = "Lehrperson" } = identity === "access_denied" ? { id: "", email: "" } : identity;
  const back = async (route: Route, profile: object) => {
    const request = new URL(route.request().url()).searchParams;
    const target = new URL(request.get("redirect_uri")!);
    target.searchParams.set("state", request.get("state")!);
    if (identity === "access_denied") target.searchParams.set("error", identity);
    else target.searchParams.set("code", Buffer.from(JSON.stringify(profile)).toString("base64url"));
    await route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(target.href)})</script>` });
  };
  await page.unrouteAll();
  await page.route("https://accounts.google.com/**", (route) => back(route, { sub: id, email, email_verified: confirmed, name, picture: "https://example.test/a.png" }));
  await page.route("https://github.com/login/oauth/authorize**", (route) => back(route, {
    id: Number(id), login: "lehrperson", name, email: null,
    emails: [{ email: `alt-${email}`, primary: false, verified: false }, { email, primary: true, verified: confirmed }],
  }));
}

const newId = () => String(randomInt(1, 2 ** 40));

test.describe("Google und GitHub", () => {
  test.use({ baseURL: providerBaseURL });

  async function accountsOf(email: string) {
    const { rows } = await pool.query(`SELECT a.provider_id, a.access_token, a.id_token, a.refresh_token, u.id, u.image, u.email_verified
      FROM account a JOIN "user" u ON u.id = a.user_id WHERE u.email = $1 ORDER BY a.created_at`, [email]);
    return rows;
  }

  for (const provider of ["Google", "GitHub"]) {
    test(`${provider}: Registrierung ohne Bestätigungsmail und spätere Anmeldung im selben Konto`, async ({ page }) => {
      const identity = { id: newId(), email: newAddress() };
      await answerAs(page, identity);
      await page.goto("/register");
      await page.getByRole("button", { name: `Mit ${provider} registrieren` }).click();
      await expectSignedIn(page);
      expect(await messagesFor(identity.email)).toEqual([]);
      const [created, ...others] = await accountsOf(identity.email);
      expect(others).toEqual([]);
      expect(created).toMatchObject({ email_verified: true, image: null, access_token: null, id_token: null, refresh_token: null });

      await page.context().clearCookies();
      await page.goto("/login");
      await page.getByRole("button", { name: `Mit ${provider} anmelden` }).click();
      await expectSignedIn(page);
      expect(await accountsOf(identity.email)).toEqual([created]);
    });

    test(`${provider}: bestehendes bestätigtes Konto wird verknüpft und das Passwort gilt weiter`, async ({ page }) => {
      const email = await confirmedAccount();
      await answerAs(page, { id: newId(), email });
      await page.goto("/login");
      await page.getByRole("button", { name: `Mit ${provider} anmelden` }).click();
      await expectSignedIn(page);
      const accounts = await accountsOf(email);
      expect(accounts.map((entry) => entry.provider_id)).toEqual(["credential", provider.toLowerCase()]);
      expect(new Set(accounts.map((entry) => entry.id)).size).toBe(1);
      await page.context().clearCookies();
      await login(page, email);
      await expectSignedIn(page);
    });

    test(`${provider}: ohne bestätigte Adresse entsteht kein Konto und keine Verknüpfung`, async ({ page }) => {
      const known = await confirmedAccount();
      for (const email of [known, newAddress()]) {
        await answerAs(page, { id: newId(), email, verified: false });
        await page.goto("/login");
        await page.getByRole("button", { name: `Mit ${provider} anmelden` }).click();
        await expect(page.getByRole("alert")).toContainText("keine bestätigte E-Mail-Adresse");
        expect(await accountsOf(email)).toHaveLength(email === known ? 1 : 0);
      }
    });
  }

  test("fremd registriertes, unbestätigtes Konto wird nicht übernommen", async ({ page }) => {
    const email = newAddress();
    await register(page, email);
    await answerAs(page, { id: newId(), email });
    await page.goto("/login");
    const google = page.getByRole("button", { name: "Mit Google anmelden" });
    await google.click();
    await expect(page.getByRole("alert")).toContainText("noch nicht bestätigt");
    await expect(page.getByRole("button", { name: "Bestätigung erneut senden" })).toHaveCount(0);
    expect((await accountsOf(email)).map((entry) => entry.provider_id)).toEqual(["credential"]);
    await requestReset(page, email);
    await page.goto(await newestLink(email, "reset-password"));
    await choosePassword(page, otherPassword);
    await google.click();
    await expectSignedIn(page);
    await page.context().clearCookies();
    await login(page, email);
    await expect(page.getByRole("alert")).toContainText(wrongLogin);
  });

  test("abgebrochene Anmeldung und ungültiger Rücksprung zeigen eine verständliche Meldung", async ({ page }) => {
    await answerAs(page, "access_denied");
    await page.goto("/register");
    await page.getByRole("button", { name: "Mit GitHub registrieren" }).click();
    await expect(page.getByRole("alert")).toContainText("Die Anmeldung mit GitHub wurde abgebrochen.");
    await page.goto("/api/auth/callback/google?code=x&state=unbekannt");
    await expect(page).toHaveURL(/\/login\?/);
    await expect(page.getByRole("alert")).toContainText("Die Anmeldung hat nicht geklappt.");
  });

  test("führt nach der Anmeldung zur ursprünglich geöffneten Seite", async ({ page }) => {
    await answerAs(page, { id: newId(), email: newAddress() });
    await page.goto("/decks/templates");
    await page.getByRole("button", { name: "Mit Google anmelden" }).click();
    await expect(page).toHaveURL(/\/decks\/templates$/);
  });

  test("Konto ohne Passwort: Hinweis bei erneuter Registrierung und Passwort nachträglich festlegen", async ({ page }) => {
    const email = newAddress();
    await answerAs(page, { id: newId(), email });
    await page.goto("/register");
    await page.getByRole("button", { name: "Mit Google registrieren" }).click();
    await expectSignedIn(page);
    await page.context().clearCookies();
    await register(page, email);
    await expect.poll(async () => (await messagesFor(email)).at(-1)).toContain("Melde dich mit Google an.");
    await requestReset(page, email);
    await page.goto(await newestLink(email, "reset-password"));
    await choosePassword(page, otherPassword);
    await submitLogin(page, email, otherPassword);
    await expectSignedIn(page);
  });
});

test("ohne eingerichtete Anbieter fehlen die Buttons für Google und GitHub", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Anmelden", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Google|GitHub/ })).toHaveCount(0);
});

test("Anmeldung gilt 30 Tage oder nur bis zum Schließen des Browsers", async ({ page }) => {
  const email = await confirmedAccount();
  const expiry = async () => (await page.context().cookies()).find(({ name }) => name.endsWith("session_token"))!.expires;
  await login(page, email);
  await expectSignedIn(page);
  expect((await expiry()) - Date.now() / 1000).toBeGreaterThan(29 * 24 * 60 * 60);
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("30 Tage angemeldet bleiben").uncheck();
  await submitLogin(page, email);
  await expectSignedIn(page);
  expect(await expiry()).toBe(-1);
});

test("Passwort lässt sich anzeigen und wieder verbergen", async ({ page }) => {
  await page.goto("/login");
  const field = page.getByLabel("Passwort", { exact: true });
  await page.getByRole("button", { name: "Passwort anzeigen" }).click();
  await expect(field).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Passwort verbergen" }).click();
  await expect(field).toHaveAttribute("type", "password");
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

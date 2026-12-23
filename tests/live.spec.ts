import "dotenv/config";
import { randomUUID } from "node:crypto";
import { chromium, expect, request, test, type Page } from "@playwright/test";
import pg from "pg";
import sharp from "sharp";
import { deckSchema, slideSchema, surveyContextHeader } from "../src/shared/model";
import { presentationTemplates, slideTemplates } from "../src/client/templates";
import { newestLink } from "./inbox";

test.use({ actionTimeout: 8000 });

const password = "workshop-example-password";

async function newHost(page: Page) {
  const email = `host-${randomUUID()}@example.test`;
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Lehrperson");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByText("Prüfe dein Postfach", { exact: false })).toBeVisible();
  expect((await page.request.get("/api/decks")).status()).toBe(401);
  await page.goto(await newestLink(email, "verify-email"));
  await expect(page.getByText("Deine E-Mail-Adresse wurde bestätigt.")).toBeVisible();
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Meine Präsentationen" })).toBeVisible();
  return email;
}

async function join(page: Page, code: string) {
  await page.goto(`/join/${code}`);
  await page.getByLabel("Raumcode").press("Enter");
  await expect(page.getByText("Du bist im Warteraum.", { exact: false })).toBeVisible();
}

test("a host runs a workshop with two guests and a projector", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Deine Folien. Ihre Stimmen." })).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/home.png`, fullPage: true });

  await newHost(page);
  await page.getByRole("button", { name: "Beispiel erstellen" }).click();
  await page.getByLabel("Titel der Präsentation").fill("Live-Workshop");
  await page.getByRole("region", { name: "Folien", exact: true })
    .getByRole("button", { name: /Welche Art von Folie sammelt kurze Begriffe/ }).click();
  const inlineQuiz = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inlineQuiz.getByRole("button", { name: "Teilnahme testen" }).click();
  await inlineQuiz.getByRole("radio", { name: "Wortwolke", exact: true }).check();
  await inlineQuiz.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inlineQuiz.locator(".result-row.correct")).toContainText("Wortwolke");
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Q&A", exact: true }).click();
  await page.getByLabel("Frage", { exact: true }).fill("Abschlussfragen");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor.png`, fullPage: true });
  const deckId = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await page.getByRole("combobox", { name: "Folie", exact: true }).selectOption("1");
  const participantPreview = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await participantPreview.getByRole("radio", { name: "Austausch" }).check();
  await participantPreview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.getByRole("region", { name: "Beamer-Vorschau" }).getByText("1 Antwort", { exact: true })).toBeVisible();
  expect(await (await page.request.get(`/api/decks/${deckId}/sessions`)).json()).toEqual([]);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren" }).click();
  await expect(page.getByRole("heading", { name: "Live-Workshop", level: 1 })).toBeVisible();
  const code = await page.locator(".room-pill strong").innerText();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  await expect(page.getByRole("img", { name: `QR-Code zum Beitritt in Raum ${code}` })).toBeVisible();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  await expect(screen.getByText("Scanne den QR-Code", { exact: false })).toBeVisible();

  const alice = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const bob = await browser.newContext();
  const helpers = await browser.newContext();
  try {
    const first = await alice.newPage();
    const second = await bob.newPage();
    first.on("pageerror", (error) => errors.push(error.message));
    screen.on("pageerror", (error) => errors.push(error.message));
    await Promise.all([join(first, code), join(second, code)]);
    const [existing, retry] = await Promise.all([
      page.request.post(`/api/decks/${deckId}/rooms`),
      page.request.post(`/api/decks/${deckId}/rooms`),
    ]);
    expect(await existing.json()).toEqual({ id });
    expect(await retry.json()).toEqual({ id });
    await expect(page.getByText("2 im Raum", { exact: true })).toBeVisible();

    await page.getByText("Moderation teilen", { exact: true }).click();
    await page.getByRole("button", { name: "Moderationslink erstellen", exact: true }).click();
    const linkInput = page.getByLabel("Moderationslink", { exact: true });
    await expect(linkInput).toBeVisible();
    const moderator = await helpers.newPage();
    await moderator.goto(await linkInput.inputValue());
    await expect(moderator.getByText("Moderation der Publikumsfragen")).toBeVisible();
    await expect(moderator).not.toHaveURL(/#/);
    expect((await moderator.request.get(`${room}/state?view=host`)).status()).toBe(401);
    expect((await moderator.request.get(`${room}/results.csv`)).status()).toBe(401);
    expect((await page.request.get(`${room}/results.csv`)).status()).toBe(409);
    expect((await moderator.request.post(`${room}/control`, { data: { action: "next", index: -1 } })).status()).toBe(401);

    await first.getByRole("button", { name: /Publikumsfragen/ }).click();
    await second.getByRole("button", { name: /Publikumsfragen/ }).click();
    await page.getByRole("button", { name: "Neue Publikumsfragen pausieren" }).click();
    await expect(first.getByLabel("Deine Frage")).toHaveCount(0);
    expect((await first.request.post(`${room}/questions`, { data: { submission: randomUUID(), body: "Während der Pause" } })).status()).toBe(409);
    await page.getByRole("button", { name: "Publikumsfragen wieder öffnen" }).click();

    await first.getByLabel("Deine Frage").fill("Wo finde ich die Unterlagen?");
    await first.getByRole("button", { name: "Frage einreichen" }).click();
    await expect(first.getByText("Die Frage wurde zur Moderation eingereicht.")).toBeVisible();
    await expect(page.getByText("Wo finde ich die Unterlagen?")).toBeVisible();
    await expect(second.getByText("Wo finde ich die Unterlagen?")).toHaveCount(0);
    await expect(screen.getByText("Wo finde ich die Unterlagen?")).toHaveCount(0);
    await moderator.getByRole("button", { name: "Freigeben", exact: true }).click();
    await moderator.getByRole("button", { name: "Offen 1", exact: true }).click();
    const vote = second.getByRole("button", { name: /Frage hochstimmen/ });
    await expect(vote).toBeEnabled();
    await vote.click();
    await expect(vote).toHaveAttribute("aria-pressed", "true");
    const qna = await (await second.request.get(`${room}/state`)).json();
    expect((await second.request.post(`${room}/questions/${qna.questions[0].id}/votes`)).status()).toBe(204);
    await expect(screen.getByText("Wo finde ich die Unterlagen?")).toHaveCount(0);
    await moderator.getByRole("button", { name: "Auf Beamer zeigen", exact: true }).click();
    await expect(screen.getByText("1 Stimme", { exact: true })).toBeVisible();
    await moderator.getByRole("button", { name: "Als beantwortet markieren", exact: true }).click();
    await expect(screen.getByText("Wo finde ich die Unterlagen?")).toHaveCount(0);
    await expect(second.getByText("Beantwortet", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Link widerrufen" }).click();
    await expect(moderator.getByText(/Moderationslink ist ungültig oder abgelaufen/)).toBeVisible();
    expect((await moderator.request.get(`${room}/state?view=moderator`)).status()).toBe(403);

    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(first.getByRole("heading", { name: "Willkommen zum Workshop" })).toBeVisible();
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(first.getByRole("heading", { name: "Worauf freut ihr euch heute?" })).toBeVisible();
    await first.getByRole("radio", { name: "Neue Ideen" }).check();
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: 0 } })).status()).toBe(204);
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: 1 } })).status()).toBe(409);
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    await second.getByRole("radio", { name: "Austausch" }).check();
    await second.getByRole("button", { name: "Antwort senden" }).click();
    await expect(page.getByText("2 Antworten", { exact: true })).toBeVisible();
    await expect(screen.getByText("2 Antworten", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Abstimmung schließen" }).click();
    await expect(page.getByRole("button", { name: "Abstimmung öffnen", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Vorherige Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Willkommen zum Workshop" })).toBeVisible();
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(page.getByRole("button", { name: "Abstimmung öffnen", exact: true })).toBeVisible();
    await expect(screen.getByText("2 Antworten", { exact: true })).toBeVisible();
    await first.reload();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    if (process.env.TEST_ARTIFACTS) {
      await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector.png`, fullPage: true });
      await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/mobile.png`, fullPage: true });
    }

    await alice.setOffline(true);
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await alice.setOffline(false);
    await expect(first.getByRole("heading", { name: /beschreibt ihr eure Stimmung/ })).toBeVisible();
    await first.getByLabel("Deine Antwort").fill("Neugierig");
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(page.getByText("Neugierig", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByText("Neugierig", { exact: false })).toHaveCount(0);
    await page.getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await expect(screen.locator(".word-cloud")).toContainText("neugierig");

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(first.getByRole("heading", { name: "Was wollt ihr heute mitnehmen?" })).toBeVisible();
    await first.getByLabel("Deine Antwort").fill("=Ein gutes Beispiel");
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(page.getByText("=Ein gutes Beispiel", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByText("=Ein gutes Beispiel", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(first.getByRole("heading", { name: /sammelt kurze Begriffe/ })).toBeVisible();
    const beforeReveal = await (await first.request.get(`${room}/state`)).json();
    expect(beforeReveal.slide).not.toHaveProperty("correctIndex");
    await expect(first.getByText("Die Quizfrage startet gleich.")).toBeVisible();
    await page.getByRole("button", { name: "Quizfrage starten" }).click();
    await first.getByRole("radio", { name: "Wortwolke" }).check();
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    await page.getByRole("button", { name: "Abstimmung schließen" }).click();
    await expect(page.getByText("Abstimmung geschlossen", { exact: true })).toBeVisible();
    expect((await second.request.post(`${room}/answers`, { data: { index: 4, value: 0 } })).status()).toBe(409);
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(first.getByText("Richtige Antwort")).toBeVisible();
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(first.getByRole("heading", { name: "Abschlussfragen" })).toBeVisible();
    await first.getByLabel("Deine Frage").fill("Wie geht es weiter?");
    await first.getByRole("button", { name: "Frage einreichen" }).click();
    await expect(page.getByText("Wie geht es weiter?", { exact: true })).toBeVisible();
    await page.getByRole("region", { name: "Q&A-Moderation" }).getByRole("button", { name: "Freigeben", exact: true }).click();
    await expect(screen.getByRole("heading", { name: "Wie geht es weiter?" })).toBeVisible();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Quiz-Rangliste" })).toBeVisible();
    await expect(screen.getByText("1 Punkt", { exact: true })).toBeVisible();
    await expect(second.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    expect((await second.request.post("/api/live/join", { data: { code } })).status()).toBe(404);
    await page.getByRole("link", { name: "Sitzungsverlauf", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sitzungsverlauf" })).toBeVisible();
    await page.getByRole("link", { name: "Ergebnisse ansehen" }).click();
    await page.getByRole("navigation", { name: "Foliennavigation" }).getByRole("link", { name: /Worauf freut ihr euch heute/ }).click();
    await expect(page.getByText("2 Antworten", { exact: true })).toBeVisible();
    const report = await page.request.get(`${room}/results.csv`);
    expect(report.ok()).toBe(true);
    expect(report.headers()["content-type"]).toContain("text/csv");
    const csv = await report.text();
    expect(csv).toContain("'=Ein gutes Beispiel");
    expect(csv).toContain("Wo finde ich die Unterlagen?");
    expect(csv).toContain("Beantwortet");
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([alice.close(), bob.close(), helpers.close()]);
  }
});

test("shows participant instructions and corrects the current question without losing answers", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Methoden auswählen");
  const original = { title: "Welhe Methode passt?", participantInfo: "Denk an ein Beispiel aus deinem Projekt." };
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill(original.title);
  const instructions = page.locator(".participant-info-editor");
  await instructions.locator("summary").click();
  await instructions.getByRole("textbox", { name: "Hinweis für Teilnehmende" }).fill(original.participantInfo);
  await page.getByLabel("Option 1", { exact: true }).fill("Interview");
  await page.getByLabel("Option 2", { exact: true }).fill("Beobachtung");
  const quick = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await quick.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(quick.getByText(original.participantInfo, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await expect(page.getByRole("region", { name: "Teilnahme-Vorschau" }).getByText(original.participantInfo)).toBeVisible();
  const screenRehearsal = page.getByRole("region", { name: "Beamer-Vorschau" });
  await expect(screenRehearsal.getByText(original.participantInfo)).toBeHidden();
  await screenRehearsal.getByText("Hinweis zur Frage", { exact: true }).click();
  await expect(screenRehearsal.getByText(original.participantInfo)).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Was nehmen wir mit?");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();
  const deckPath = new URL(page.url()).pathname;
  await page.reload();
  await page.getByRole("region", { name: "Folien", exact: true }).getByRole("button", { name: /Welhe Methode/ }).click();
  await expect(instructions.getByRole("textbox", { name: "Hinweis für Teilnehmende" })).toHaveValue(original.participantInfo);
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const endpoint = `${room}/question-text`;
  const code = await page.locator(".room-pill strong").innerText();
  const firstGuest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const secondGuest = await browser.newContext();
  const screen = await page.context().newPage();
  try {
    const first = await firstGuest.newPage();
    const second = await secondGuest.newPage();
    await Promise.all([join(first, code), join(second, code), screen.goto(`/screen/${id}`)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(first.getByText(original.participantInfo)).toBeVisible();
    await expect(screen.getByText(original.participantInfo)).toBeHidden();
    await first.getByRole("radio", { name: "Interview", exact: true }).check();
    await first.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    const draftChoice = second.getByRole("radio", { name: "Beobachtung", exact: true });
    await draftChoice.check();

    const trigger = page.getByRole("button", { name: "Frage korrigieren", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Frage korrigieren" });
    const title = dialog.getByRole("textbox", { name: "Fragetext" });
    const apply = dialog.getByRole("button", { name: "Korrektur übernehmen" });
    await expect(title).toHaveValue(original.title);
    await expect(title).toBeFocused();
    await title.fill("Welche Methode bevorzugst du?");
    const competing = { title: "Welche Methode passt?", participantInfo: original.participantInfo };
    const correction = (expected: typeof original, text: typeof original, index = 0) => ({ index, expected, text });
    const changed = await page.request.patch(endpoint, { data: correction(original, competing) });
    expect(changed.status()).toBe(204);
    await expect(dialog.getByRole("alert")).toContainText("Der Text wurde inzwischen geändert.");
    await expect(apply).toBeDisabled();
    expect((await page.request.patch(endpoint, { data: correction(original, competing) })).status()).toBe(204);
    await dialog.getByRole("button", { name: "Aktuellen Text laden" }).click();
    await expect(title).toHaveValue(competing.title);

    const updated = { title: "Welche Methode passt am besten?", participantInfo: "Wähle die passendste Methode.\nDenk an dein letztes Projekt." };
    expect((await first.request.patch(endpoint, { data: correction(competing, updated) })).status()).toBe(401);
    expect((await page.request.patch(endpoint, { data: correction(competing, { ...updated, participantInfo: "a".repeat(301) }) })).status()).toBe(400);
    expect((await page.request.patch(endpoint, { data: correction(original, updated) })).status()).toBe(409);
    expect((await page.request.patch(endpoint, { data: correction(competing, updated, 1) })).status()).toBe(409);
    await title.fill(updated.title);
    await dialog.getByLabel("Hinweis für Teilnehmende").fill(updated.participantInfo);
    if (process.env.TEST_ARTIFACTS) await dialog.screenshot({ path: `${process.env.TEST_ARTIFACTS}/live-question-correction.png` });
    await apply.click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(first.getByRole("heading", { name: updated.title, exact: true })).toBeVisible();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    await expect(first.getByText("Denk an dein letztes Projekt.", { exact: false })).toBeVisible();
    await expect(screen.getByRole("heading", { name: updated.title, exact: true })).toBeVisible();
    await screen.getByText("Hinweis zur Frage", { exact: true }).click();
    await expect(screen.getByText("Denk an dein letztes Projekt.", { exact: false })).toBeVisible();
    await expect(draftChoice).toBeChecked();
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-question-instructions.png` });
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect(second.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    await expect(second.getByRole("heading", { name: updated.title, exact: true })).toBeVisible();
    await expect(draftChoice).toBeChecked();
    await second.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(second.getByRole("heading", { name: "Was nehmen wir mit?", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Vorherige Folie", exact: true }).click();
    await expect.poll(async () => (await (await page.request.get(`${room}/state?view=host`)).json()).results?.options).toEqual([1, 1]);
    expect((await (await page.request.get(`/api${deckPath}`)).json()).slides[0]).toMatchObject(original);
    page.once("dialog", (prompt) => void prompt.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(trigger).toHaveCount(0);
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain(updated.title);
    expect((await page.request.patch(endpoint, { data: correction(updated, competing) })).status()).toBe(409);
    await page.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await expect(page.getByText("Denk an dein letztes Projekt.", { exact: false })).toBeVisible();
    const newRoom = await page.request.post(`/api${deckPath}/rooms`);
    expect(newRoom.ok()).toBe(true);
    const restarted = (await newRoom.json()).id;
    expect(restarted).not.toBe(id);
    expect((await page.request.post(`/api/live/${restarted}/control`, { data: { action: "next", index: -1 } })).status()).toBe(204);
    expect((await (await page.request.get(`/api/live/${restarted}/state?view=host`)).json()).slide).toMatchObject(original);
  } finally { await Promise.all([firstGuest.close(), secondGuest.close(), screen.close()]); }
});

test("keeps started answers when the host advances and lets guests follow the current slide", async ({ page, browser }) => {
  await newHost(page);
  const graphic = await sharp({ create: { width: 240, height: 150, channels: 3, background: "#dae8d8" } }).png().toBuffer();
  const uploaded = await page.request.post("/api/images", {
    headers: { "content-type": "application/octet-stream" }, data: graphic,
  });
  expect(uploaded.status()).toBe(201);
  const { id: imageId } = await uploaded.json();
  const created = await page.request.post("/api/decks", { data: {
    title: "Wechsel während der Antwort",
    settings: { questions: "off", moderateQuestions: false, results: "live" },
    slides: [
      { type: "cloud", title: "Erste Gedanken", maxWords: 2, reviewResponses: false },
      { type: "choice", title: "Welches Motiv?", options: ["See", "Berg"],
        optionImages: [{ option: 0, imageId, imageAlt: "Grüne Fläche" }] },
      { type: "text", title: "Nächster Abschnitt", body: "Wir machen weiter." },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const { id } = await (await page.request.post(`/api/decks/${deck}/rooms`)).json();
  const room = `/api/live/${id}`;
  await page.goto(`/host/${id}`);
  const code = await page.locator(".room-pill strong").innerText();
  const next = page.getByRole("button", { name: "Nächste Folie", exact: true });
  const previous = page.getByRole("button", { name: "Vorherige Folie", exact: true });
  const firstGuest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const secondGuest = await browser.newContext();
  try {
    const first = await firstGuest.newPage();
    const second = await secondGuest.newPage();
    await Promise.all([join(first, code), join(second, code)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const firstWord = first.getByLabel("Begriff 1");
    await firstWord.fill("Teamgeist");
    const presented = await (await first.request.get(`${room}/state`)).json();
    const ticket = presented.answerTicket.token;
    await next.click();
    await expect(second.getByRole("heading", { name: "Welches Motiv?" })).toBeVisible();
    await expect(first.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    await expect(firstWord).toHaveValue("Teamgeist");
    await expect(firstWord).toBeFocused();
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-finishing-answer.png` });
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: ["Probe"] } })).status()).toBe(409);
    expect((await second.request.post(`${room}/answers`, { data: { index: 0, ticket, value: ["Probe"] } })).status()).toBe(409);

    await second.getByRole("radio", { name: /^See\b/ }).check();
    const photo = second.getByRole("img", { name: "Grüne Fläche" });
    const photoUrl = (await photo.getAttribute("src"))!;
    await next.click();
    await expect(second.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    expect((await second.request.get(photoUrl)).status()).toBe(200);
    expect((await first.request.get(photoUrl)).status()).toBe(404);
    await expect(firstWord).toHaveValue("Teamgeist");
    await first.getByLabel("Begriff 2").fill("Tempo");
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(first.getByRole("heading", { name: "Nächster Abschnitt" })).toBeVisible();
    await expect(first.getByText("Antwort für die vorige Frage gespeichert.")).toBeVisible();

    await second.getByRole("button", { name: "Zur aktuellen Folie" }).click();
    await expect(second.getByRole("heading", { name: "Nächster Abschnitt" })).toBeFocused();
    await previous.click();
    await expect(second.getByRole("radio", { name: /^See\b/ })).not.toBeChecked();
    await second.getByRole("radio", { name: "Berg", exact: true }).check();
    await next.click();
    await expect(second.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    await previous.click();
    await expect(second.getByRole("button", { name: "Zur aktuellen Folie" })).toHaveCount(0);
    await expect(second.getByRole("radio", { name: "Berg", exact: true })).toBeChecked();
    await next.click();
    await expect(second.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    expect((await second.request.get(photoUrl)).status()).toBe(404);
    await second.getByRole("button", { name: "Antwort senden" }).click();
    await expect(second.getByText("Antwort für die vorige Frage gespeichert.")).toBeVisible();

    await previous.click();
    const hostState = async () => (await page.request.get(`${room}/state?view=host`)).json();
    await expect.poll(async () => (await hostState()).results?.options).toEqual([0, 1]);
    await previous.click();
    await expect.poll(async () => (await hostState()).results?.words).toEqual([{ text: "teamgeist", count: 1 }, { text: "tempo", count: 1 }]);
  } finally { await Promise.all([firstGuest.close(), secondGuest.close()]); }
});

test("controls a full-screen projector without exposing private host content", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Präsentieren an einem Bildschirm",
    slides: [
      { type: "text", title: "Reserve", body: "", presentation: { skip: true } },
      { type: "choice", title: "Was nehmen wir mit?", options: ["Eine Frage", "Eine Idee"], speakerNotes: "Private Moderationsnotiz" },
      { type: "quiz", title: "Was ist Fragensache?", options: ["Antwort eins", "Antwort zwei"], correctIndex: 1, seconds: 45 },
      { type: "open", title: "Vertraulicher Beitrag", presentation: { results: "private" } },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const { id } = await (await page.request.post(`/api/decks/${deck}/rooms`)).json();
  const room = `/api/live/${id}`;
  const hostState = async () => (await page.request.get(`${room}/state?view=host`)).json();
  const { code } = await hostState();
  const screen = await page.context().newPage();
  const context = await browser.newContext();
  try {
    await screen.goto(`/screen/${id}`);
    const guest = await context.newPage();
    await join(guest, code);
    const controls = screen.getByRole("group", { name: "Beamersteuerung" });
    const show = screen.getByText("Steuerung", { exact: true });
    const body = screen.locator("body");
    await expect(controls).toBeHidden();
    await expect(guest.getByText("Steuerung", { exact: true })).toHaveCount(0);
    await screen.bringToFront();
    await screen.getByRole("button", { name: "Vollbild", exact: true }).click();
    await expect.poll(() => screen.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await show.click();
    await controls.getByRole("button", { name: "Erste Folie öffnen", exact: true }).click();
    await expect(controls).toBeHidden();
    await expect(screen.getByRole("heading", { name: "Was nehmen wir mit?", exact: true })).toBeVisible();
    const visibleState = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(visibleState.speakerNotes).toBeUndefined();
    expect(visibleState.slideList).toBeUndefined();
    expect(visibleState.slide.speakerNotes).toBeUndefined();
    const choice = guest.getByRole("radio", { name: "Eine Idee", exact: true });
    await choice.check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(screen.getByText("1 von 1 hat geantwortet", { exact: true })).toBeVisible();
    expect(await hostState()).toMatchObject({ participantCount: 1, respondentCount: 1 });
    expect((await (await guest.request.get(`${room}/state`)).json()).respondentCount).toBeUndefined();
    await body.press("h");
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    await body.press("i");
    await expect(screen.getByRole("region", { name: "Teilnahmehinweise", exact: true })).toBeVisible();
    await body.press("i");
    await expect(screen.getByRole("region", { name: "Teilnahmehinweise", exact: true })).toHaveCount(0);
    await body.press("ArrowRight");
    await expect(guest.getByText("Die Quizfrage startet gleich.")).toBeVisible();
    await expect(screen.getByText("Die Quizfrage startet gleich.")).toBeVisible();
    await expect(screen.getByRole("main")).toBeFocused();
    await body.press("Enter");
    await expect(guest.getByRole("radio", { name: "Antwort zwei", exact: true })).toBeVisible();
    await body.press("ArrowRight");
    await expect(screen.getByRole("heading", { name: "Vertraulicher Beitrag", exact: true })).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).respondentCount).toBeUndefined();
    await show.click();
    await expect(controls.getByRole("button", { name: "Ergebnisse freigeben", exact: true })).toHaveCount(0);
    await body.press("h");
    expect((await hostState()).revealed).toBe(false);
    await controls.getByRole("button", { name: "Vorherige Folie", exact: true }).click();
    await expect(screen.getByRole("heading", { name: "Was ist Fragensache?", exact: true })).toBeVisible();
    expect((await guest.request.post(`${room}/control`, { data: { action: "next", index: 2 } })).status()).toBe(401);
    await page.request.post(`${room}/control`, { data: { action: "end", index: 2 } });
    await expect(screen.getByRole("heading", { name: "Sitzung beendet", exact: true })).toBeVisible();
    await expect(show).toHaveCount(0);
  } finally { await Promise.all([screen.close(), context.close()]); }
});

test("starts directly on the selected slide and resumes existing rooms without jumping", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Schnell zur Abstimmung",
    slides: [
      { type: "text", title: "Reserve", body: "", presentation: { skip: true } },
      { type: "text", title: "Einführung", body: "" },
      { type: "choice", title: "Welche Methode?", options: ["Interview", "Notizen"], presentation: { answerSeconds: 60, results: "live" } },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck, updatedAt } = await created.json();
  const open = `/api/decks/${deck}/rooms`;
  expect((await page.request.post(open, { data: { startAt: 12, expectedUpdatedAt: updatedAt } })).status()).toBe(409);
  expect((await page.request.post(open, { data: { startAt: 2, expectedUpdatedAt: "2001-01-01T00:00:00Z" } })).status()).toBe(412);

  await page.goto(`/decks/${deck}`);
  await page.getByRole("region", { name: "Folien", exact: true })
    .getByRole("button", { name: /Welche Methode/u }).click();
  await page.getByLabel("Option 2", { exact: true }).fill("Skizze");
  const options = page.locator('summary[aria-label="Startoptionen"]');
  const current = page.getByRole("button", { name: "Ab aktueller Folie starten", exact: true });
  await options.press("Enter");
  await expect(current).toBeVisible();
  await current.press("Escape");
  await expect(options).toBeFocused();
  await expect(current).toBeHidden();
  await options.press("Enter");
  await current.press("Enter");
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const state = async () => (await page.request.get(`${room}/state?view=host`)).json();
  const start = await state();
  expect(start).toMatchObject({ phase: "slide", index: 2, acceptsAnswers: true, revealed: true, slide: { options: ["Interview", "Skizze"] } });
  expect(Date.parse(start.deadline) - Date.parse(start.serverTime)).toBeGreaterThan(55_000);
  expect((await (await page.request.post(open, { data: { startAt: 1 } })).json()).id).toBe(id);
  expect((await state()).deadline).toBe(start.deadline);
  const screen = await page.context().newPage();
  const audience = await browser.newContext();
  try {
    await screen.goto(`/screen/${id}`);
    const guest = await audience.newPage();
    await guest.goto(`${new URL(page.url()).origin}/join/${start.code}`);
    await guest.getByLabel("Raumcode").press("Enter");
    const answer = guest.getByRole("radio", { name: "Skizze", exact: true });
    await expect(answer).toBeVisible();
    await answer.check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    await expect(screen.getByRole("timer")).toBeVisible();

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sitzung beendet", exact: true })).toBeVisible();
    await page.goto(`/decks/${deck}`);
    await options.press("Enter");
    await page.getByRole("button", { name: "Ab erster Folie starten", exact: true }).press("Enter");
    await page.waitForURL(/\/host\//);
    const newRoom = new URL(page.url()).pathname.split("/").at(-1)!;
    expect(newRoom).not.toBe(id);
    expect((await (await page.request.get(`/api/live/${newRoom}/state?view=host`)).json()))
      .toMatchObject({ phase: "slide", index: 1, deadline: null, slide: { title: "Einführung" } });
  } finally { await Promise.all([screen.close(), audience.close()]); }
});

test("starts configured poll timers and preserves the deadline across navigation and new rounds", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Zeit für Antworten",
    slides: [
      { type: "choice", title: "Worauf stimmen wir ab?", options: ["Thema A", "Thema B"] },
      { type: "text", title: "Zwischenstand", body: "" },
      { type: "cloud", title: "Ein Wunsch zum Abschluss" },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  await page.goto(`/decks/${deck}`);
  const duration = page.getByRole("combobox", { name: "Antwortzeit beim Öffnen", exact: true });
  await duration.selectOption("45");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await expect(page.getByRole("region", { name: "Teilnahme-Vorschau" }).getByRole("timer")).toContainText(/\d+ s/u);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("region", { name: "Folien", exact: true })
    .getByRole("button", { name: /Ein Wunsch zum Abschluss/u }).click();
  await duration.selectOption("10");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  const saved = await (await page.request.get(`/api/decks/${deck}`)).json();
  expect(saved.slides.map((slide: { presentation?: { answerSeconds?: number } }) => slide.presentation?.answerSeconds)).toEqual([45, undefined, 10]);
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const audience = await browser.newContext();
  const screen = await page.context().newPage();
  const state = async () => (await page.request.get(`${room}/state?view=host`)).json();
  const next = page.getByRole("button", { name: "Nächste Folie", exact: true });
  const back = page.getByRole("button", { name: "Vorherige Folie", exact: true });
  try {
    await screen.goto(`/screen/${id}`);
    const guest = await audience.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen", exact: true }).click();
    await expect(screen.getByRole("timer")).toBeVisible();
    await expect(guest.getByRole("timer")).toBeVisible();
    const started = (await state()).deadline;
    expect(Date.parse(started) - Date.parse((await state()).serverTime)).toBeGreaterThan(40_000);
    await next.click();
    await expect(screen.getByRole("timer")).toHaveCount(0);
    await back.click();
    await expect(screen.getByRole("timer")).toBeVisible();
    expect((await state()).deadline).toBe(started);
    await page.locator("body").press("0");
    await expect(guest.getByRole("timer")).toHaveCount(0);
    expect((await state()).deadline).toBeNull();
    await next.click();
    await back.click();
    await expect(guest.getByRole("radio", { name: "Thema A" })).toBeVisible();
    expect((await state()).deadline).toBeNull();
    await guest.getByRole("radio", { name: "Thema A" }).check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    const reset = await page.request.post(`${room}/reset-answers`, { data: { scope: "slide", index: 0, revision: 0 } });
    expect(reset.status()).toBe(204);
    expect(Date.parse((await state()).deadline)).toBeGreaterThan(Date.parse(started));
    await expect(guest.getByRole("timer")).toBeVisible();
    await page.getByRole("button", { name: "Countdown abbrechen", exact: true }).click();
    await expect(screen.getByRole("timer")).toHaveCount(0);

    await next.click();
    await next.click();
    await expect(guest.getByRole("timer")).toBeVisible();
    await expect(guest.getByRole("timer")).toContainText("Zeit abgelaufen", { timeout: 14_000 });
    await expect(guest.getByText("Die Abstimmung ist geschlossen.")).toBeVisible();
    expect((await guest.request.post(`${room}/answers`, { data: { index: 2, value: "Zu spät" } })).status()).toBe(409);
  } finally { await Promise.all([audience.close(), screen.close()]); }
});

test("finishes guest drafts only while the previous question is open and within its deadline", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Abstimmungen mit Zeitlimit",
    slides: [
      { type: "open", title: "Deine Idee" },
      { type: "cloud", title: "Dein Stichwort", maxWords: 2 },
      { type: "quiz", title: "Kurze Frage", options: ["Richtig", "Falsch"], correctIndex: 0, seconds: 45 },
      { type: "text", title: "Fertig", body: "Danke fürs Mitmachen." },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const { id } = await (await page.request.post(`/api/decks/${deck}/rooms`)).json();
  const room = `/api/live/${id}`;
  await page.goto(`/host/${id}`);
  const code = await page.locator(".room-pill strong").innerText();
  const audience = await browser.newContext();
  try {
    const guest = await audience.newPage();
    await join(guest, code);
    const next = page.getByRole("button", { name: "Nächste Folie", exact: true });
    const follow = guest.getByRole("button", { name: "Zur aktuellen Folie" });
    const guestState = async () => (await guest.request.get(`${room}/state`)).json();
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await guest.getByLabel("Deine Antwort").fill("Eine neue Idee");
    const ticket = (await guestState()).answerTicket.token;
    expect((await page.request.post(`${room}/control`, { data: { action: "timer", index: 0, seconds: 10 } })).status()).toBe(204);
    await next.click();
    await expect(follow).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Dein Stichwort" })).toBeVisible({ timeout: 14_000 });
    await expect(guest.getByText("Die Antwortzeit für die vorige Frage ist abgelaufen.")).toBeVisible();
    expect((await guest.request.post(`${room}/answers`, { data: { index: 0, ticket, value: "Zu spät" } })).status()).toBe(409);

    await guest.getByLabel("Begriff 1").fill("Noch offen");
    const closedTicket = (await guestState()).answerTicket.token;
    await page.getByRole("button", { name: "Abstimmung schließen", exact: true }).click();
    await expect(guest.getByText("Die Abstimmung ist geschlossen.")).toBeVisible();
    await next.click();
    await expect(guest.getByRole("heading", { name: "Kurze Frage" })).toBeVisible();
    expect((await guest.request.post(`${room}/answers`, {
      data: { index: 1, ticket: closedTicket, value: ["Noch offen"] },
    })).status()).toBe(409);

    await page.getByRole("button", { name: "Quizfrage starten", exact: true }).click();
    await guest.getByRole("radio", { name: "Richtig", exact: true }).check();
    expect((await guestState()).answerTicket).toBeUndefined();
    await next.click();
    await expect(guest.getByRole("heading", { name: "Fertig" })).toBeVisible();
    await expect(follow).toHaveCount(0);
    expect((await guest.request.post(`${room}/answers`, { data: { index: 2, value: 0 } })).status()).toBe(409);
  } finally { await audience.close(); }
});

test("resets a question or every question in the same room and archives the preceding results", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Testlauf und Workshop",
    settings: { questions: "always", moderateQuestions: false, results: "live", reactions: ["heart"] },
    slides: [
      { type: "choice", title: "Welche Methode?", options: ["Interview", "Test"], correctOptions: [0] },
      { type: "cloud", title: "Erste Gedanken", maxWords: 2, reviewResponses: false },
      { type: "quiz", title: "Kurze Quizrunde", options: ["Sonne", "Wolke"], correctIndex: 0, seconds: 30 },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const started = await (await page.request.post(`/api/decks/${deck}/rooms`)).json();
  await page.goto(`/host/${started.id}`);
  const room = `/api/live/${started.id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const hostState = async (archive = room, slide?: number) =>
    (await page.request.get(`${archive}/state?view=host${slide === undefined ? "" : `&slide=${slide}`}`)).json();
  const navigation = page.getByRole("navigation", { name: "Foliennavigation" });
  const openSlide = (title: string) => navigation.getByRole("button", { name: new RegExp(title, "u") }).click();
  const reset = page.getByRole("button", { name: "Antworten zurücksetzen", exact: true });
  const dialog = page.getByRole("dialog", { name: "Antworten zurücksetzen", exact: true });
  const confirm = dialog.getByRole("button", { name: "Runde neu starten", exact: true });
  const history = async () => (await page.request.get(`/api/decks/${deck}/sessions`)).json();
  const guests = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const projector = await page.context().newPage();
  try {
    const guest = await guests.newPage();
    await join(guest, code);
    await projector.goto(`/screen/${started.id}`);
    await openSlide("Welche Methode");
    const send = guest.getByRole("button", { name: "Antwort senden", exact: true });
    await guest.getByRole("radio", { name: "Interview", exact: true }).check();
    await send.click();
    await expect(projector.getByText("1 Antwort", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Richtige Antworten zeigen", exact: true }).click();
    await expect(projector.locator(".choice-option-correct")).toContainText("Interview");
    await openSlide("Erste Gedanken");
    const first = guest.getByLabel("Begriff 1", { exact: true });
    await first.fill("Früher");
    await guest.getByLabel("Begriff 2", { exact: true }).fill("Probe");
    await send.click();
    const cloud = projector.locator(".word-cloud");
    await expect(cloud).toContainText("früher");
    await expect(cloud).toContainText("probe");
    const question = randomUUID();
    expect((await guest.request.post(`${room}/questions`, { data: { body: "Wann geht es weiter?", submission: question } })).ok()).toBe(true);
    expect((await guest.request.post(`${room}/questions/${question}/votes`)).ok()).toBe(true);
    expect((await guest.request.post(`${room}/reactions`, { data: { index: 1, kind: "heart", selected: true } })).ok()).toBe(true);

    await reset.click();
    await expect(dialog.getByRole("radio", { name: "Diese Folie", exact: true })).toBeChecked();
    if (process.env.TEST_ARTIFACTS) await dialog.screenshot({ path: `${process.env.TEST_ARTIFACTS}/answer-reset-dialog.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(cloud).toContainText("probe");
    expect(await history()).toHaveLength(1);
    const oldRequest = { scope: "slide", index: 1, revision: 0 };
    expect((await guest.request.post(`${room}/reset-answers`, { data: oldRequest })).status()).toBe(401);
    await reset.click();
    await confirm.click();
    await expect(page.getByText("Neue Runde gestartet.", { exact: true })).toBeVisible();
    await expect(first).toHaveValue("");
    await expect(projector.getByRole("heading", { name: "Erste Gedanken", exact: true })).toBeVisible();
    await expect(cloud).toHaveCount(0);
    expect(new URL(guest.url()).pathname).toBe(`/live/${started.id}`);
    expect((await hostState()).code).toBe(code);
    expect((await guest.request.post(`${room}/answers`, { data: { index: 1, round: 0, value: ["Probe"] } })).status()).toBe(409);
    await first.fill("Neustart");
    await send.click();
    await expect(cloud).toContainText("neustart");
    expect((await page.request.post(`${room}/reset-answers`, { data: oldRequest })).status()).toBe(409);
    expect((await hostState()).reactionTotals).toEqual([{ kind: "heart", count: 1 }]);

    const [active, archived] = await history();
    expect(active.id).toBe(started.id);
    expect(archived).toMatchObject({ archivedBeforeReset: true, slideIndex: 1, participantCount: 1 });
    const archive = `/api/live/${archived.id}`;
    const prior = await hostState(archive, 1);
    expect(prior.results.words.map(({ text }: { text: string }) => text)).toEqual(["früher", "probe"]);
    expect((await hostState(archive, 0)).results.options).toEqual([1, 0]);
    expect(prior.questions).toEqual([expect.objectContaining({ body: "Wann geht es weiter?", votes: 1 })]);
    expect(prior.questions[0].id).not.toBe(question);
    expect((await hostState()).questions[0].id).toBe(question);
    expect(prior.reactionTotals).toEqual([{ kind: "heart", count: 1 }]);
    const report = await (await page.request.get(`${archive}/results.csv`)).text();
    expect(report).toContain("Früher");
    expect(report).toContain("Probe");
    const review = await page.context().newPage();
    try {
      await review.goto(`/decks/${deck}/sessions`);
      await expect(review.getByText("Vor dem Zurücksetzen", { exact: false })).toBeVisible();
      await review.getByRole("link", { name: "Ergebnisse ansehen", exact: true }).click();
      await expect(review).toHaveURL(new RegExp(`/host/${archived.id}\\?slide=1$`, "u"));
      await expect(review.locator(".word-cloud")).toContainText("probe");
      await expect(review.getByRole("button", { name: "Antworten zurücksetzen", exact: true })).toHaveCount(0);
    } finally { await review.close(); }

    await openSlide("Kurze Quizrunde");
    const startQuiz = page.getByRole("button", { name: "Quizfrage starten", exact: true });
    await startQuiz.click();
    await guest.getByRole("radio", { name: "Sonne", exact: true }).check();
    await send.click();
    await expect(guest.getByText("Antwort gespeichert", { exact: false })).toBeVisible();
    await reset.click();
    await dialog.getByRole("radio", { name: "Alle Fragefolien", exact: true }).check();
    await confirm.click();
    await expect(startQuiz).toBeVisible();
    expect((await hostState()).deadline).toBeNull();
    expect((await guest.request.post(`${room}/answers`, { data: { index: 2, round: 2, value: 0 } })).status()).toBe(409);
    await startQuiz.click();
    await guest.getByRole("radio", { name: "Wolke", exact: true }).check();
    await send.click();
    await expect(guest.getByText("Antwort gespeichert", { exact: false })).toBeVisible();
    await openSlide("Welche Methode");
    await expect(projector.getByText("0 Antworten", { exact: true })).toBeVisible();
    await expect(guest.getByRole("radio", { name: "Test", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Richtige Antworten zeigen", exact: true })).toBeVisible();
    await openSlide("Erste Gedanken");
    await expect(first).toHaveValue("");
    await expect(cloud).toHaveCount(0);
    expect(await history()).toHaveLength(3);
    expect((await hostState(archive, 1)).results.words.map(({ text }: { text: string }) => text)).toEqual(["früher", "probe"]);
  } finally { await projector.close(); await guests.close(); }
});

test("serializes concurrent resets while guests answer a self-paced survey", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Neue Fragerunde",
    settings: { pace: "survey", questions: "off", moderateQuestions: true, results: "manual" },
    slides: [{ type: "open", title: "Feedback" }, { type: "choice", title: "Welche Option?", options: ["A", "B"] }],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const started = await (await page.request.post(`/api/decks/${deck}/rooms`)).json();
  const room = `/api/live/${started.id}`;
  const audience = await browser.newContext();
  try {
    const guest = await audience.newPage();
    await guest.goto(`/survey/${started.id}`);
    await guest.getByRole("button", { name: "Umfrage öffnen", exact: true }).click();
    await guest.getByRole("link", { name: "Überspringen", exact: true }).click();
    await guest.getByRole("radio", { name: "A", exact: true }).check();
    const send = guest.getByRole("button", { name: "Antwort senden", exact: true });
    await send.click();
    await expect(guest.getByText("Antwort gespeichert", { exact: false })).toBeVisible();
    const reset = () => page.request.post(`${room}/reset-answers`, { data: { scope: "all", index: -1, revision: 0 } });
    const results = await Promise.all([reset(), reset()]);
    expect(results.map((result) => result.status()).sort()).toEqual([204, 409]);
    await expect(guest.getByRole("radio", { name: "A", exact: true })).not.toBeChecked();
    expect((await guest.request.post(`${room}/answers`, { data: { index: 1, value: 0 } })).status()).toBe(409);
    await guest.getByRole("radio", { name: "B", exact: true }).check();
    await send.click();
    await expect(guest.getByText("Antwort gespeichert", { exact: false })).toBeVisible();
    const sessions = await (await page.request.get(`/api/decks/${deck}/sessions`)).json();
    expect(sessions).toHaveLength(2);
  } finally { await audience.close(); }
});

test("compares response groups live and during a private session review", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Gruppen im Workshop",
    slides: [
      { type: "choice", title: "In welchem Team arbeitest du?", options: ["Entwicklung", "Gestaltung", "Vertrieb"] },
      { type: "choice", title: "Wie lange bist du dabei?", options: ["Neu", "Erfahren"] },
      { type: "choice", title: "Was sollen wir verbessern?", options: ["Abläufe", "Werkzeuge"], maxSelections: 2 },
      { type: "cloud", title: "Was hilft dir bei der Arbeit?", maxWords: 2 },
      { type: "open", title: "Was möchtest du ergänzen?" },
    ],
  } });
  expect(created.status(), await created.text()).toBe(201);
  const { id: deck } = await created.json();
  await page.goto(`/decks/${deck}`);
  const slides = page.getByRole("region", { name: "Folien", exact: true });
  const groupPreset = page.getByRole("combobox", { name: "Ergebnisse im Host-Bereich gruppieren" });
  await slides.getByRole("button", { name: /Was sollen wir verbessern/u }).click();
  await expect(groupPreset.locator("option")).toHaveText(["Ohne Vorwahl", "1. In welchem Team arbeitest du?", "2. Wie lange bist du dabei?"]);
  await groupPreset.selectOption("1");
  await slides.getByRole("button", { name: /Was möchtest du ergänzen/u }).click();
  await expect(groupPreset.locator('option[value="2"]')).toHaveCount(0);
  await groupPreset.selectOption("0");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  await page.reload();
  await slides.getByRole("button", { name: /Was sollen wir verbessern/u }).click();
  await expect(groupPreset).toHaveValue("1");
  const opened = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(opened.ok()).toBe(true);
  const { id } = await opened.json();
  const room = `/api/live/${id}`;
  const groups = (slide: number, source: number) => `${room}/result-groups?slide=${slide}&source=${source}`;
  const state = async () => (await page.request.get(`${room}/state?view=host`)).json();
  async function control(action: string, index: number, target?: number) {
    expect((await page.request.post(`${room}/control`, { data: { action, index, target } })).status()).toBe(204);
  }
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext()));
  const [first, second, unassigned, outsider] = contexts;
  async function answer(guest: typeof first, index: number, value: number | string | number[] | string[]) {
    expect((await guest.request.post(`${room}/answers`, { data: { index, value } })).status()).toBe(204);
  }
  async function approve(index: number, text: string) {
    const entry = (await state()).moderation.find(({ body }: { body: string }) => body === text);
    expect((await page.request.patch(`${room}/answers/${entry.id}`, { data: { index, status: "visible" } })).status()).toBe(204);
  }
  const comparison = page.locator(".result-groups");
  const group = (name: string) => comparison.getByRole("region", { name, exact: true });
  const source = comparison.getByRole("combobox");
  async function openGroups() {
    await page.getByText("Antwortgruppen vergleichen", { exact: true }).click();
    await source.selectOption("0");
  }
  try {
    const { code } = await state();
    for (const guest of [first, second, unassigned]) {
      expect((await guest.request.post("/api/live/join", { data: { code } })).ok()).toBe(true);
    }
    await control("jump", -1, 0);
    await answer(first, 0, 0);
    await answer(second, 0, 1);
    await control("jump", 0, 1);
    await answer(first, 1, 1);
    await answer(second, 1, 0);
    await control("jump", 1, 2);
    await answer(first, 2, [0, 1]);
    await answer(unassigned, 2, 1);
    await page.goto(`/host/${id}`);
    await expect(source).toBeVisible();
    await expect(source).toHaveValue("1");
    await expect(group("Erfahren").getByText("1 · 100 %", { exact: true })).toHaveCount(2);
    await source.selectOption("0");
    await expect(group("Entwicklung").getByText("1 · 100 %", { exact: true })).toHaveCount(2);
    await expect(group("Gestaltung").getByText("Keine Antworten")).toBeVisible();
    await expect(group("Vertrieb").getByText("Keine Antworten")).toBeVisible();
    await expect(group("Ohne Antwort auf die Gruppenfrage").getByText(/1 Antwort/)).toBeVisible();
    await answer(second, 2, 0);
    await expect(group("Gestaltung").getByText("1 · 100 %", { exact: true })).toBeVisible();
    await source.selectOption("1");
    await expect(group("Neu").getByText("1 · 100 %", { exact: true })).toBeVisible();
    await expect(group("Erfahren").getByText("1 · 100 %", { exact: true })).toHaveCount(2);
    await expect(group("Entwicklung")).toHaveCount(0);
    expect((await first.request.get(groups(2, 0))).status()).toBe(401);
    await newHost(await outsider.newPage());
    expect((await outsider.request.get(groups(2, 0))).status()).toBe(404);
    expect((await page.request.get(groups(2, 2))).status()).toBe(409);
    expect((await page.request.get(groups(3, 0))).status()).toBe(409);
    const screen = await (await page.request.get(`${room}/state?view=screen`)).json();
    expect(screen.resultGroupSources).toBeUndefined();
    const guest = await (await first.request.get(`${room}/state`)).json();
    for (const audience of [screen, guest]) {
      expect(audience.resultGroupPreset).toBeUndefined();
      expect(audience.resultGroupSources).toBeUndefined();
      expect(audience.slide.resultGroupSource).toBeUndefined();
    }

    await control("jump", 2, 3);
    await expect(page.getByRole("heading", { name: "Was hilft dir bei der Arbeit?" })).toBeVisible();
    await answer(first, 3, ["Ungeprüfter Beitrag", "Brücke"]);
    await answer(second, 3, "Austausch");
    await approve(3, "Austausch");
    await openGroups();
    await expect(source.locator('option[value="2"]')).toHaveCount(0);
    await expect(group("Gestaltung").getByRole("list", { name: "Wortwolke" }).getByText("austausch", { exact: false })).toBeVisible();
    await expect(group("Entwicklung").getByText("Keine Antworten")).toBeVisible();
    await approve(3, "Brücke");
    await expect(group("Entwicklung").getByRole("list", { name: "Wortwolke" }).getByText(/brücke/i)).toBeVisible();
    await expect(group("Gestaltung").getByText(/brücke/i)).toHaveCount(0);
    expect((await page.request.get(groups(3, 2))).status()).toBe(409);
    const groupedCloud = await (await page.request.get(groups(3, 0))).json();
    expect(groupedCloud).toEqual([
      { option: 0, label: "Entwicklung", results: { total: 1, options: [], words: [{ text: "brücke", count: 1 }], texts: [] } },
      { option: 1, label: "Gestaltung", results: { total: 1, options: [], words: [{ text: "austausch", count: 1 }], texts: [] } },
      { option: 2, label: "Vertrieb", results: { total: 0, options: [], words: [], texts: [] } },
    ]);

    await control("jump", 3, 4);
    await answer(first, 4, "Mehr Zeit für den Austausch");
    await approve(4, "Mehr Zeit für den Austausch");
    await control("end", 4);
    await page.setViewportSize({ width: 390, height: 820 });
    await page.goto(`/host/${id}?slide=4`);
    await expect(source).toBeVisible();
    await expect(source).toHaveValue("0");
    await expect(group("Entwicklung").getByText("Mehr Zeit für den Austausch", { exact: true })).toBeVisible();
    await expect(group("Gestaltung").getByText("Keine Antworten")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await comparison.screenshot({ path: `${process.env.TEST_ARTIFACTS}/answer-groups-mobile.png` });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("compares earlier questions across editing, rehearsal, the projector and shared results", async ({ page, browser }) => {
  await newHost(page);
  const uploaded = await page.request.post("/api/images", {
    data: await sharp({ create: { width: 180, height: 110, channels: 3, background: "#77a7ca" } }).png().toBuffer(),
    headers: { "Content-Type": "application/octet-stream" },
  });
  expect(uploaded.status()).toBe(201);
  const { id: imageId } = await uploaded.json();
  const before = { type: "choice", title: "Wie sicher seid ihr vorher?", options: ["Unsicher", "Sicher"], correctOptions: [1],
    speakerNotes: "Interner Gesprächsleitfaden", optionImages: [{ option: 1, imageId, imageAlt: "Abbildung zum Beispiel" }] };
  const after = { type: "choice", title: "Wie sicher seid ihr danach?", options: before.options };
  const privateSlide = { type: "open", title: "Interne Rückmeldungen", presentation: { results: "private" }, referenceId: randomUUID() };
  const created = await page.request.post("/api/decks", { data: { title: "Vorher und nachher", slides: [before, privateSlide, after] } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const readDeck = async () => (await (await page.request.get(`/api/decks/${deck}`)).json());
  const rail = page.getByRole("region", { name: "Folien", exact: true });
  const compareTitle = "Ergebnisse im Vergleich";
  await page.goto(`/decks/${deck}`);
  await page.getByRole("button", { name: "Folienübersicht", exact: true }).click();
  const grid = page.getByRole("region", { name: "Folienübersicht", exact: true });
  await grid.getByRole("button", { name: "Folien auswählen", exact: true }).click();
  await grid.getByRole("button", { name: `1 ${before.title}`, exact: true }).click();
  await grid.getByRole("button", { name: `3 ${after.title}`, exact: true }).click();
  await grid.getByRole("button", { name: "Vergleichsfolie erstellen" }).click();
  const left = page.getByRole("combobox", { name: "Erste Quellfolie", exact: true });
  const right = page.getByRole("combobox", { name: "Zweite Quellfolie", exact: true });
  await expect(left).toHaveValue("0");
  await expect(right).toHaveValue("2");
  await expect(left.getByRole("option", { name: /Interne Rückmeldungen/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true }).selectOption("manual");
  await expect.poll(async () => (await readDeck()).slides[3]?.presentation?.results).toBe("manual");
  const saved = await readDeck();
  expect(saved.slides[3].sources).toEqual([saved.slides[0].referenceId, saved.slides[2].referenceId]);
  expect(saved.slides[0].referenceId).toBeTruthy();
  const forbidden = await page.request.post("/api/decks", { data: {
    ...saved, slides: [...saved.slides.slice(0, 3), { ...saved.slides[3], sources: [privateSlide.referenceId, saved.slides[2].referenceId] }],
  } });
  expect(forbidden.status()).toBe(400);

  await rail.getByRole("button", { name: `1 ${before.title}`, exact: true }).click();
  await page.getByRole("button", { name: "Folie nach unten", exact: true }).click();
  await rail.getByRole("button", { name: `4 ${compareTitle}`, exact: true }).click();
  await expect(left).toHaveValue("1");
  await expect(right).toHaveValue("2");
  await page.getByRole("button", { name: "Folie nach oben", exact: true }).click();
  await expect(right).toHaveAccessibleDescription("Wähle eine frühere Quellfolie.");
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Wähle zwei frühere Fragefolien");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await rail.getByRole("button", { name: `4 ${compareTitle}`, exact: true }).click();
  await expect(right).toHaveValue("2");

  await rail.getByRole("button", { name: "Folien auswählen", exact: true }).click();
  await page.getByRole("button", { name: "Alle auswählen", exact: true }).click();
  await page.getByRole("button", { name: "Folien kopieren", exact: true }).click();
  const copy = await page.context().newPage();
  try {
    await copy.goto("/decks/new");
    await copy.getByRole("button", { name: "4 Folien einfügen", exact: true }).click();
    await expect(copy).toHaveURL(/\/decks\/[a-f0-9-]{36}$/u);
    const savedCopy = await (await copy.request.get(`/api${new URL(copy.url()).pathname}`)).json();
    expect(savedCopy.slides[3].sources).toEqual([savedCopy.slides[1].referenceId, savedCopy.slides[2].referenceId]);
    expect(savedCopy.slides[1].referenceId).not.toBe(saved.slides[0].referenceId);
  } finally { await copy.close(); }
  await rail.getByRole("button", { name: "Folien auswählen", exact: true }).click();

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const rehearsal = page.getByRole("region", { name: "Beamer-Vorschau" });
  await expect(rehearsal.getByText("Der Vergleich wartet auf Freigabe.")).toBeVisible();
  await page.getByLabel("Beispielantworten").check();
  await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
  await expect(rehearsal.getByRole("heading", { name: before.title, exact: true })).toBeVisible();
  await expect(rehearsal.getByRole("heading", { name: after.title, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const code = await page.locator(".room-pill strong").innerText();
  const roomId = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${roomId}`;
  const navigation = page.getByRole("navigation", { name: "Foliennavigation" });
  const audience = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const screen = await page.context().newPage();
  try {
    const guest = await audience.newPage();
    await join(guest, code);
    await screen.goto(`/screen/${roomId}`);
    await navigation.getByRole("button", { name: new RegExp(before.title.slice(0, -1), "u") }).click();
    await guest.getByRole("radio", { name: "Unsicher", exact: true }).check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("Antwort gespeichert", { exact: false })).toBeVisible();
    await navigation.getByRole("button", { name: new RegExp(after.title.slice(0, -1), "u") }).click();
    await guest.getByRole("radio", { name: "Sicher", exact: true }).check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("Antwort gespeichert", { exact: false })).toBeVisible();
    await navigation.getByRole("button", { name: new RegExp(compareTitle, "u") }).click();
    await expect(screen.getByText("Der Vergleich wartet auf Freigabe.")).toBeVisible();
    const imageApi = `${room}/images/${imageId}?view=screen`;
    expect((await screen.request.get(imageApi)).status()).toBe(404);
    const guestState = await (await guest.request.get(`${room}/state`)).json();
    expect(guestState.comparison).toBeUndefined();
    expect(guestState.acceptsAnswers).toBe(false);
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    for (const [index, title] of [before.title, after.title].entries()) {
      await expect(screen.getByRole("region", { name: `Folie ${index + 2} · ${title}`, exact: true })
        .getByText("1 Antwort", { exact: true })).toBeVisible();
    }
    expect((await screen.request.get(imageApi)).status()).toBe(200);
    const state = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(state.comparison.map((panel: { results: { options: number[] } }) => panel.results.options)).toEqual([[1, 0], [0, 1]]);
    expect(JSON.stringify(state.comparison)).not.toMatch(/Interner Gesprächsleitfaden|correctOptions|Interne Rückmeldungen|referenceId/u);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-comparison-projector.png` });
    await page.getByRole("button", { name: "Ergebnisse ausblenden", exact: true }).click();
    await expect(screen.getByText("Der Vergleich wartet auf Freigabe.")).toBeVisible();
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.getByRole("heading", { name: before.title, exact: true })).toBeVisible();
    page.once("dialog", async (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    await page.getByText("Ergebnisse teilen", { exact: true }).click();
    await expect(page.getByText("Geteilte Vergleichsfolien enthalten", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Ergebnislink erstellen", exact: true }).click();
    const link = page.getByLabel("Ergebnislink", { exact: true });
    await expect(link).toBeVisible();
    await guest.goto(await link.inputValue());
    await expect(guest.getByRole("heading", { name: after.title, exact: true })).toBeVisible();
    await expect(guest.getByRole("img", { name: "Abbildung zum Beispiel", exact: true })).toBeVisible();
    const shared = `/api/results/${roomId}`;
    expect((await guest.request.get(`${shared}?slide=1`)).status()).toBe(404);
    expect((await guest.request.get(`${shared}/images/${imageId}`)).status()).toBe(200);
    await guest.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await expect(guest.getByRole("heading", { name: before.title, exact: true })).toBeVisible();
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally { await audience.close(); await screen.close(); }
});

test("updates a comparison with a prior poll and word cloud while an audience responds at its own pace", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Richtung und Stichworte",
    settings: { pace: "survey", questions: "off", moderateQuestions: true, results: "manual" },
    slides: [
      { type: "choice", title: "Welche Richtung?", options: ["Prototyp", "Interviews"] },
      { type: "cloud", title: "Ein Wort dazu", maxWords: 1, reviewResponses: false },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  await page.goto(`/decks/${id}`);
  await page.getByRole("button", { name: "2 Ein Wort dazu", exact: true }).click();
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Vergleichsfolie", exact: true }).click();
  await page.getByRole("combobox", { name: "Erste Quellfolie", exact: true }).selectOption("0");
  await page.getByRole("combobox", { name: "Zweite Quellfolie", exact: true }).selectOption("1");
  await expect(page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true })).toHaveValue("live");
  await page.getByRole("button", { name: "Umfrage öffnen", exact: true }).click();
  await expect(page.getByText("Umfrage geöffnet", { exact: true })).toBeVisible();
  const room = new URL(page.url()).pathname.split("/").at(-1)!;
  const audience = await browser.newContext();
  const screen = await page.context().newPage();
  try {
    await screen.goto(`/screen/${room}`);
    await page.getByRole("navigation", { name: "Foliennavigation" }).getByRole("button", { name: /Ergebnisse im Vergleich/ }).click();
    const poll = screen.getByRole("region", { name: "Folie 1 · Welche Richtung?", exact: true });
    const cloud = screen.getByRole("region", { name: "Folie 2 · Ein Wort dazu", exact: true });
    await expect(poll.getByText("0 Antworten", { exact: true })).toBeVisible();
    await expect(cloud).toContainText("Es gibt noch keine freigegebenen Antworten.");

    const guest = await audience.newPage();
    await guest.goto(`/survey/${room}`);
    await guest.getByRole("button", { name: "Umfrage öffnen", exact: true }).click();
    await guest.getByRole("radio", { name: "Prototyp", exact: true }).check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(poll.getByText("1 Antwort", { exact: true })).toBeVisible();
    await guest.getByRole("link", { name: "Weiter", exact: true }).click();
    await guest.getByLabel("Deine Antwort", { exact: true }).fill("Neugier");
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(cloud.locator(".word-cloud")).toContainText("neugier");
    await guest.getByRole("link", { name: "Weiter", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Ergebnisse im Vergleich", exact: true })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Antwort senden", exact: true })).toHaveCount(0);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-comparison-with-cloud.png` });
  } finally { await audience.close(); await screen.close(); }
});

test("shares released results with participants after they answer and follows moderation", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Ergebnisse für das Publikum");
  const question = page.getByLabel("Frage", { exact: true });
  const release = page.getByRole("button", { name: "Ergebnisse freigeben", exact: true });
  const hide = page.getByRole("button", { name: "Ergebnisse ausblenden", exact: true });
  const results = (target: Page | ReturnType<Page["getByRole"]>) => target.getByRole("region", { name: "Ergebnisse", exact: true });
  const answer = async (target: Page | ReturnType<Page["getByRole"]>, label: string) => {
    await target.getByRole("radio", { name: label, exact: true }).check();
    await target.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(target.getByText("Antwort gespeichert", { exact: true })).toBeVisible();
  };
  await question.fill("Was hilft euch beim Lernen?");
  await page.getByLabel("Option 1", { exact: true }).fill("Beispiele");
  await page.getByLabel("Option 2", { exact: true }).fill("Übungen");
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  const setting = page.getByRole("checkbox", { name: "Freigegebene Ergebnisse nach eigener Antwort auf Teilnehmergeräten anzeigen" });
  await expect(setting).not.toBeChecked();
  await setting.check();

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const practice = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await expect(results(practice)).toHaveCount(0);
  await answer(practice, "Beispiele");
  await expect(results(practice)).toHaveCount(0);
  await release.click();
  await expect(results(practice)).toContainText("1 Antwort");
  await hide.click();
  await expect(results(practice)).toHaveCount(0);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  const add = async (type: string) => {
    await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
    await page.getByRole("region", { name: "Folientyp auswählen" }).getByRole("button", { name: type, exact: true }).click();
  };
  const visibility = page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true });
  await add("Wortwolke");
  await question.fill("Was nehmt ihr heute mit?");
  await visibility.selectOption("live");
  await add("Abstimmung");
  await question.fill("Was möchtet ihr vertraulich rückmelden?");
  await page.getByLabel("Option 1", { exact: true }).fill("Zu schnell");
  await page.getByLabel("Option 2", { exact: true }).fill("Passend");
  await visibility.selectOption("private");

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const next = page.getByRole("button", { name: "Nächste Folie", exact: true });
  const [mobile, desktop] = await Promise.all([
    browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), browser.newContext(),
  ]);
  const screen = await page.context().newPage();
  try {
    const [first, second] = await Promise.all([mobile.newPage(), desktop.newPage()]);
    await Promise.all([join(first, code), join(second, code), screen.goto(`/screen/${id}`)]);
    const state = async (target: Page) => (await target.request.get(`${room}/state`)).json();
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await answer(first, "Beispiele");
    expect((await state(first)).results).toBeUndefined();
    await release.click();
    await expect(results(first).getByText("1 Antwort", { exact: true })).toBeVisible();
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    expect((await state(second)).results).toBeUndefined();
    await expect(results(second)).toHaveCount(0);
    await answer(second, "Übungen");
    await expect(results(first).getByText("2 Antworten", { exact: true })).toBeVisible();
    await expect(results(second).getByText("2 Antworten", { exact: true })).toBeVisible();
    expect((await state(second)).results.options).toEqual([1, 1]);
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-released-poll.png`, animations: "disabled" });
    await page.locator("body").press("h");
    await expect(results(first)).toHaveCount(0);
    expect((await state(second)).results).toBeUndefined();
    await release.click();
    await expect(results(first)).toContainText("2 Antworten");
    await page.getByRole("button", { name: "Antworten zurücksetzen", exact: true }).click();
    await page.getByRole("button", { name: "Runde neu starten", exact: true }).click();
    await expect(results(first)).toHaveCount(0);

    await next.click();
    await first.getByLabel("Begriff 1").fill("Ideen");
    await first.getByLabel("Begriff 2").fill("Tempo");
    await first.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(results(first)).toContainText("Es gibt noch keine freigegebenen Antworten.");
    expect((await state(first)).results.words).toEqual([]);
    expect((await state(first)).moderation).toBeUndefined();
    expect((await state(second)).results).toBeUndefined();
    const moderation = page.getByRole("region", { name: "Antworten moderieren", exact: true });
    const ideas = moderation.getByRole("article", { name: "Ideen", exact: true });
    const speed = moderation.getByRole("article", { name: "Tempo", exact: true });
    await ideas.getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await speed.getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    const cloud = results(first).getByRole("list", { name: "Wortwolke", exact: true });
    await expect(cloud).toContainText("ideen");
    await expect(cloud).toContainText("tempo");
    await speed.getByRole("button", { name: "Begriff ausblenden", exact: true }).click();
    await expect(cloud).not.toContainText("tempo");
    expect((await state(first)).results.words).toEqual([{ text: "ideen", count: 1 }]);

    await next.click();
    await answer(first, "Passend");
    await expect(results(first)).toHaveCount(0);
    expect((await state(first)).results).toBeUndefined();
    expect((await page.request.get(`${room}/state?view=host`).then((response) => response.json())).results.options).toEqual([0, 1]);
  } finally { await Promise.all([screen.close(), mobile.close(), desktop.close()]); }
});

test("collects and moderates ideas, then ranks them by participant votes and archives the tally", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Freitext", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Ideen priorisieren");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Was hilft am meisten?");
  const contributions = page.getByRole("combobox", { name: "Beiträge pro Person", exact: true });
  await expect(contributions).toHaveValue("3");
  await contributions.selectOption("2");
  await page.getByRole("checkbox", { name: "Über Beiträge abstimmen" }).check();
  await page.getByLabel("Stimmen pro Person").selectOption("2");
  await page.getByRole("checkbox", { name: "Mehrere Stimmen pro Beitrag erlauben" }).check();
  const start = "Beitragsabstimmung starten";
  const finish = "Beitragsabstimmung beenden";
  const save = "Stimmen speichern";
  const add = (target: Page, response: string) => target.getByRole("button", { name: `Stimme für „${response}“ hinzufügen`, exact: true });
  const respond = async (target: Page | ReturnType<Page["getByRole"]>, text: string, count = 1) => {
    await target.getByLabel("Deine Antwort").fill(text);
    await target.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(target.getByText(`${count} von 2 Beiträgen gesendet`)).toBeVisible();
  };
  const ideaA = "Dokumentation ergänzen";
  const ideaB = "Sprechstunde anbieten";
  const secondIdea = "Ergebnisse im Wiki teilen";
  const hidden = "Noch in Prüfung";

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const practice = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await respond(practice, ideaA);
  await respond(practice, secondIdea, 2);
  await page.getByRole("button", { name: start, exact: true }).click();
  await expect(practice.getByText("Dein Beitrag", { exact: true })).toHaveCount(2);
  const example = practice.getByRole("button", { name: "Stimme für „Zeit für Rückfragen einplanen“ hinzufügen" });
  await example.click();
  await example.click();
  await expect(example).toBeDisabled();
  await practice.getByRole("button", { name: save, exact: true }).click();
  await page.getByRole("button", { name: finish, exact: true }).click();
  await expect(practice.getByRole("list", { name: "Rangliste der Beiträge" }).getByRole("listitem").first()).toContainText("2 Stimmen");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();
  const deckPath = new URL(page.url()).pathname;
  expect(await (await page.request.get(`/api${deckPath}/sessions`)).json()).toEqual([]);
  const saved = await (await page.request.get(`/api${deckPath}`)).json();
  expect(saved.slides[0].responseVoting).toEqual({ limit: 2, stack: true });
  expect(saved.slides[0].maxResponses).toBe(2);
  expect((await page.request.post("/api/decks", { data: {
    title: saved.title, slides: saved.slides, settings: { ...saved.settings, pace: "survey" },
  } })).status()).toBe(400);
  expect((await page.request.post("/api/decks", { data: {
    title: saved.title, slides: [{ ...saved.slides[0], presentation: { results: "private" } }],
  } })).status()).toBe(400);
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const groups = await Promise.all([
    browser.newContext({ viewport: { width: 390, height: 844 } }), browser.newContext(), browser.newContext(),
  ]);
  const projector = await page.context().newPage();
  try {
    const [first, second, third] = await Promise.all(groups.map((context) => context.newPage()));
    await Promise.all([join(first, code), join(second, code), join(third, code), projector.goto(`/screen/${id}`)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const starts = page.getByRole("button", { name: start, exact: true });
    await expect(starts).toBeDisabled();
    const requestAnswer = (entry: number, value: string) => first.request.post(`${room}/answers`, { data: { index: 0, entry, value } });
    expect((await requestAnswer(1, secondIdea)).status()).toBe(409);
    await Promise.all([respond(first, ideaA), respond(second, ideaB), respond(third, hidden)]);
    expect((await requestAnswer(0, ideaA)).status()).toBe(204);
    expect((await requestAnswer(0, secondIdea)).status()).toBe(409);
    await respond(first, secondIdea, 2);
    await expect(first.getByLabel("Deine Antwort")).toHaveCount(0);
    expect((await requestAnswer(2, "Ein weiterer Beitrag")).status()).toBe(409);
    await first.reload();
    await expect(first.getByText("2 von 2 Beiträgen gesendet", { exact: false })).toBeVisible();
    await expect(first.getByLabel("Deine Antwort")).toHaveCount(0);
    const review = page.locator(".moderation");
    const moderation = (text: string) => review.locator("article").filter({ hasText: text });
    await moderation(ideaA).getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await moderation(ideaB).getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await moderation(secondIdea).getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await starts.click();
    await expect(first.getByRole("button", { name: save, exact: true })).toBeVisible();
    await expect(first.getByText(hidden, { exact: true })).toHaveCount(0);
    await expect(first.getByRole("button", { name: "Antwort senden", exact: true })).toHaveCount(0);
    await expect(first.getByText("Dein Beitrag", { exact: true })).toHaveCount(2);
    await expect(projector.getByText("Das Publikum stimmt über die Beiträge ab.")).toBeVisible();
    await expect(projector.getByRole("list", { name: "Rangliste der Beiträge" })).toHaveCount(0);
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-response-voting.png` });

    const state = async (target: Page) => (await target.request.get(`${room}/state`)).json();
    const candidates = (await state(first)).responseVoting.candidates as { id: string; text: string }[];
    const idA = candidates.find(({ text }) => text === ideaA)!.id;
    const idB = candidates.find(({ text }) => text === ideaB)!.id;
    const secondId = candidates.find(({ text }) => text === secondIdea)!.id;
    const vote = (target: Page, allocation: { id: string; votes: number }[], expected: { id: string; votes: number }[] = []) =>
      target.request.patch(`${room}/response-votes`, { data: { index: 0, round: 0, expected, allocation } });
    expect((await vote(first, [{ id: idA, votes: 1 }])).status()).toBe(409);
    expect((await vote(first, [{ id: secondId, votes: 1 }])).status()).toBe(409);
    expect((await vote(first, [{ id: idB, votes: 3 }])).status()).toBe(400);
    expect((await vote(first, [{ id: randomUUID(), votes: 1 }])).status()).toBe(409);

    await add(first, ideaB).click();
    await add(first, ideaB).click();
    await expect(add(first, ideaB)).toBeDisabled();
    await first.getByRole("button", { name: save, exact: true }).click();
    await expect(first.getByText("Stimmen gespeichert.")).toBeVisible();
    expect((await vote(first, [{ id: idB, votes: 2 }])).status()).toBe(204);
    expect((await vote(first, [{ id: idB, votes: 1 }])).status()).toBe(409);
    await add(second, ideaA).click();
    await add(second, secondIdea).click();
    await second.getByRole("button", { name: save, exact: true }).click();
    await expect(second.getByText("Stimmen gespeichert.")).toBeVisible();
    await add(third, ideaB).click();
    await add(third, secondIdea).click();
    await third.getByRole("button", { name: save, exact: true }).click();
    await expect(third.getByText("Stimmen gespeichert.")).toBeVisible();

    await moderation(ideaB).getByRole("button", { name: "Antwort ausblenden", exact: true }).click();
    await expect(first.getByText(ideaB, { exact: true })).toHaveCount(0);
    await moderation(ideaB).getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await expect(first.getByText("2 von 2 Stimmen ausgewählt")).toBeVisible();
    await page.getByRole("button", { name: finish, exact: true }).click();
    const ranking = projector.getByRole("list", { name: "Rangliste der Beiträge" });
    const winner = ranking.getByRole("listitem").first();
    await expect(winner).toContainText(ideaB);
    await expect(winner).toContainText("3 Stimmen");
    const runnerUp = ranking.getByRole("listitem").nth(1);
    await expect(runnerUp).toContainText(secondIdea);
    await expect(runnerUp).toContainText("2 Stimmen");
    await expect(third.getByRole("list", { name: "Rangliste der Beiträge" })).not.toContainText(hidden);
    expect((await vote(first, [], [{ id: idB, votes: 2 }])).status()).toBe(409);
    await page.getByRole("button", { name: "Beitragsabstimmung fortsetzen", exact: true }).click();
    await expect(first.getByText("2 von 2 Stimmen ausgewählt")).toBeVisible();
    await expect(ranking).toHaveCount(0);
    await page.getByRole("button", { name: finish, exact: true }).click();
    await expect(winner).toContainText("3 Stimmen");

    await page.getByRole("button", { name: "Antworten zurücksetzen", exact: true }).click();
    await page.getByRole("button", { name: "Runde neu starten", exact: true }).click();
    await expect(first.getByLabel("Deine Antwort")).toBeVisible();
    await expect(ranking).toHaveCount(0);
    await expect(starts).toBeDisabled();
    const sessions = await (await page.request.get(`/api${deckPath}/sessions`)).json();
    const archive = sessions.find(({ archivedBeforeReset }: { archivedBeforeReset?: boolean }) => archivedBeforeReset);
    expect(archive).toBeDefined();
    const stored = await (await page.request.get(`/api/live/${archive.id}/state?view=host&slide=0`)).json();
    expect(stored.results.responseVotes).toEqual([{ text: ideaB, votes: 3 }, { text: secondIdea, votes: 2 }, { text: ideaA, votes: 1 }]);
    const report = await (await page.request.get(`/api/live/${archive.id}/results.csv`)).text();
    expect(report).toContain('"Beitragsstimme";"1";"Was hilft am meisten?";"Sprechstunde anbieten";"Freigegeben";"3"');
    expect(report).toContain('"Beitragsstimme";"1";"Was hilft am meisten?";"Ergebnisse im Wiki teilen";"Freigegeben";"2"');
  } finally { await Promise.all([projector.close(), ...groups.map((context) => context.close())]); }
});

test("keeps the next free-text contribution through a slide change and serializes retries", async ({ page, browser }) => {
  await newHost(page);
  const picture = await page.request.post("/api/images", {
    headers: { "content-type": "application/octet-stream" },
    data: await sharp({ create: { width: 120, height: 75, channels: 3, background: "#2b6b52" } }).png().toBuffer(),
  });
  expect(picture.status()).toBe(201);
  const { id: imageId } = await picture.json();
  const imageAlt = "Eine grüne Fläche zur ersten Frage";
  const saved = await page.request.post("/api/decks", { data: {
    title: "Mehrere Ideen mit Folienwechsel",
    slides: [
      { type: "open", title: "Was verbessern wir?", maxResponses: 3, reviewResponses: false, promptImage: { imageId, imageAlt } },
      { type: "open", title: "Was ergänzen wir?", reviewResponses: false },
    ],
  } });
  expect(saved.status()).toBe(201);
  const deck = await saved.json();
  const { id } = await (await page.request.post(`/api/decks/${deck.id}/rooms`)).json();
  const room = `/api/live/${id}`;
  await page.goto(`/host/${id}`);
  const code = await page.locator(".room-pill strong").innerText();
  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(guest.getByRole("heading", { name: "Was verbessern wir?" })).toBeVisible();
    const state = async () => (await guest.request.get(`${room}/state`)).json();
    const answer = (entry: number, value: string, ticket?: string, index = 0) =>
      guest.request.post(`${room}/answers`, { data: { index, entry, value, ticket } });
    const firstTicket = (await state()).answerTicket.token;
    const replies = await Promise.all([answer(0, "Erste Idee"), answer(0, "Alternative erste Idee")]);
    expect(replies.map((reply) => reply.status()).sort()).toEqual([204, 409]);
    const firstText = replies[0].ok() ? "Erste Idee" : "Alternative erste Idee";
    await guest.reload();
    await expect(guest.getByText("1 von 3 Beiträgen gesendet", { exact: false })).toBeVisible();
    const secondTicket = (await state()).answerTicket.token;
    expect(secondTicket).not.toBe(firstTicket);
    const source = new URL((await guest.getByRole("img", { name: imageAlt }).getAttribute("src"))!, guest.url());
    expect(source.searchParams.get("entry")).toBe("1");

    await guest.getByLabel("Deine Antwort").fill("Zweite Idee");
    const next = page.getByRole("button", { name: "Nächste Folie", exact: true });
    await next.click();
    await expect(guest.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    await expect(guest.getByLabel("Deine Antwort")).toHaveValue("Zweite Idee");
    const previousPicture = await guest.request.get(source.href);
    expect(previousPicture.headers()["content-type"]).toBe("image/webp");
    source.searchParams.delete("entry");
    expect((await guest.request.get(source.href)).status()).toBe(404);
    expect((await answer(1, "Zweite Idee", firstTicket)).status()).toBe(409);
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("Antwort für die vorige Frage gespeichert.")).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Was ergänzen wir?" })).toBeVisible();
    expect((await answer(2, "Zusätzliche Idee", secondTicket)).status()).toBe(409);
    expect((await answer(0, firstText)).status()).toBe(204);
    await guest.getByLabel("Deine Antwort").fill("Ein Beitrag auf der zweiten Folie");
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("Antwort gespeichert", { exact: true })).toBeVisible();
    await expect(guest.getByLabel("Deine Antwort")).toHaveCount(0);
    expect((await answer(1, "Kein zweiter Beitrag", undefined, 1)).status()).toBe(409);

    await page.getByRole("button", { name: "Vorherige Folie", exact: true }).click();
    await expect(guest.getByText("2 von 3 Beiträgen gesendet", { exact: false })).toBeVisible();
    await guest.getByLabel("Deine Antwort").fill("Dritte Idee");
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("3 von 3 Beiträgen gesendet", { exact: false })).toBeVisible();
    const recorded = await (await page.request.get(`${room}/state?view=host`)).json();
    expect(recorded.results.texts.sort()).toEqual([firstText, "Zweite Idee", "Dritte Idee"].sort());
  } finally { await context.close(); }
});

test("authors direct text responses while preserving projector visibility and the room snapshot", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByLabel("Titel der Präsentation").fill("Beiträge ohne Wartezeit");
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  const mode = page.getByRole("combobox", { name: "Textbeiträge", exact: true });
  const resultsOnScreen = page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true });
  await question.fill("Was gibt uns Energie?");
  await expect(mode).toHaveValue("review");
  await mode.selectOption("direct");
  await resultsOnScreen.selectOption("live");
  await page.getByRole("combobox", { name: "Begriffe pro Person", exact: true }).selectOption("2");

  const addOpen = async () => {
    await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
    await page.getByRole("region", { name: "Folientyp auswählen" }).getByRole("button", { name: "Freitext", exact: true }).click();
  };
  await addOpen();
  await question.fill("Was möchten wir ändern?");
  await expect(mode).toHaveValue("review");
  await mode.selectOption("direct");
  const preview = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await expect(preview.getByText("Ein Beispiel aus der Praxis")).toBeVisible();
  await preview.getByRole("button", { name: "Teilnahme testen" }).click();
  await preview.getByLabel("Deine Antwort").fill("Vorschau bleibt lokal");
  await preview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(preview.getByText("1 von 3 Beiträgen gesendet", { exact: false })).toBeVisible();
  await preview.getByLabel("Deine Antwort").fill("Zweiter Testbeitrag");
  await preview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(preview.getByText("2 von 3 Beiträgen gesendet", { exact: false })).toBeVisible();
  await preview.getByRole("button", { name: "Beispielergebnisse" }).click();
  await expect(preview.getByText("Vorschau bleibt lokal", { exact: true })).toBeVisible();
  await expect(preview.getByText("Zweiter Testbeitrag", { exact: true })).toBeVisible();

  await addOpen();
  await question.fill("Was prüfen wir vor der Freigabe?");
  await expect(mode).toHaveValue("review");
  await resultsOnScreen.selectOption("live");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/decks\/[a-f0-9-]{36}$/u);
  const deckPath = new URL(page.url()).pathname;
  const saved = await (await page.request.get(`/api${deckPath}`)).json();
  expect(saved.slides.map(({ reviewResponses }: { reviewResponses?: boolean }) => reviewResponses)).toEqual([false, false, undefined]);

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const updated = await page.request.put(`/api${deckPath}`, { data: {
    title: saved.title, slides: [{ ...saved.slides[0], reviewResponses: true }, ...saved.slides.slice(1)],
    expectedUpdatedAt: saved.updatedAt,
  } });
  expect(updated.ok()).toBe(true);

  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht", exact: true }).click();
  const screen = await screenPromise;
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const guest = await guestContext.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await guest.getByLabel("Begriff 1").fill("Austausch");
    await guest.getByLabel("Begriff 2").fill("Neue Impulse");
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    const cloud = screen.getByRole("list", { name: "Wortwolke" });
    await expect(cloud).toContainText("austausch");
    await expect(cloud).toContainText("neue impulse");
    expect((await (await page.request.get(`${room}/state?view=host`)).json()).slide.reviewResponses).toBe(false);
    expect((await guest.request.post(`${room}/answers`, { data: { index: 0, value: ["Austausch", "Neue Impulse"] } })).status()).toBe(204);
    await expect(cloud.getByRole("listitem").filter({ hasText: /neue impulse/i })).toHaveAttribute("title", "1 Stimme");
    const moderation = page.getByRole("region", { name: "Antworten moderieren", exact: true });
    await expect(moderation).toContainText("Neue Beiträge erscheinen direkt in den Ergebnissen");
    await moderation.getByRole("article", { name: "Neue Impulse", exact: true }).getByRole("button", { name: "Begriff ausblenden" }).click();
    await expect(cloud).not.toContainText("neue impulse");

    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await guest.getByLabel("Deine Antwort").fill("Mehr Zeit zum Austausch");
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(moderation.getByText("Mehr Zeit zum Austausch", { exact: true })).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).results).toBeUndefined();
    await expect(screen.getByText("Mehr Zeit zum Austausch")).toHaveCount(0);
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.getByText("Mehr Zeit zum Austausch", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Was prüfen wir vor der Freigabe?" })).toBeVisible();
    await guest.getByLabel("Deine Antwort").fill("Erst im Team besprechen");
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(moderation.getByText("Erst im Team besprechen", { exact: true })).toBeVisible();
    await expect(screen.getByRole("heading", { name: "Was prüfen wir vor der Freigabe?" })).toBeVisible();
    await expect(screen.getByText("Erst im Team besprechen", { exact: true })).toHaveCount(0);
    await moderation.getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await expect(screen.getByText("Erst im Team besprechen", { exact: true })).toBeVisible();
  } finally { await guestContext.close(); }
});

test("switches free-text layouts during a session and follows newly published responses", async ({ page }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Freitext", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Rückblick im Workshop");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Was können wir verbessern?");
  await page.getByRole("combobox", { name: "Textbeiträge", exact: true }).selectOption("direct");
  await page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true }).selectOption("live");
  const layout = page.getByRole("combobox", { name: "Darstellung der Antworten", exact: true });
  const list = (view: Page) => view.getByRole("list", { name: "Freitextantworten", exact: true });
  const follow = (view: Page) => view.getByRole("button", { name: "Neuen Beiträgen folgen", exact: true });
  await expect(layout).toHaveValue("cards");
  await expect(list(page)).toHaveAttribute("data-layout", "cards");
  await expect(list(page).getByRole("listitem")).toHaveCount(3);
  await layout.selectOption("stream");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await page.getByRole("checkbox", { name: "Beispielantworten" }).check();
  await expect(list(page)).toHaveAttribute("data-layout", "stream");
  await expect(follow(page)).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor", exact: true }).click();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  const deck = `/api${new URL(page.url()).pathname}`;

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
  const origin = new URL(page.url()).origin;
  const guests = await Promise.all(Array.from({ length: 10 }, () => request.newContext({ baseURL: origin })));
  const earlier = "Ein früherer Beitrag wird später wieder freigegeben.";
  const extra = "Dieser Beitrag wurde bei pausiertem Scrollen veröffentlicht.";
  const card = (index: number) => `Vorschlag ${index} – Plane am Ende des Workshops genug Zeit für gemeinsame Rückfragen und für die Besprechung der nächsten Schritte ein.`;
  try {
    await Promise.all(guests.map(async (guest) => expect((await guest.post("/api/live/join", { data: { code } })).ok()).toBe(true)));
    async function answer(guest: typeof guests[number], value: string, entry: number) {
      expect((await guest.post(`${room}/answers`, { data: { index: 0, value, entry } })).status()).toBe(204);
    }
    await answer(guests[0], earlier, 0);
    const state = await (await page.request.get(`${room}/state?view=host`)).json();
    const answerId = state.moderation[0].id;
    async function moderate(status: "hidden" | "visible") {
      expect((await page.request.patch(`${room}/answers/${answerId}`, { data: { index: 0, status } })).status()).toBe(204);
    }
    await moderate("hidden");
    for (let index = 0; index < 27; index++) {
      await answer(guests[Math.floor(index / 3) + 1], card(index + 1), index % 3);
    }
    const screen = await page.context().newPage();
    await screen.setViewportSize({ width: 1280, height: 720 });
    await screen.emulateMedia({ reducedMotion: "reduce" });
    await screen.goto(`/screen/${id}`);
    const answers = list(screen);
    await expect(answers.getByRole("listitem").last()).toHaveText(card(27));
    const gapToBottom = () => answers.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
    await expect.poll(gapToBottom).toBeLessThan(2);
    expect(await answers.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await screen.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
    await follow(screen).click();
    await expect(follow(screen)).toHaveAttribute("aria-pressed", "false");
    await answers.evaluate((element) => { element.scrollTop = 0; });
    await answer(guests[0], extra, 1);
    await expect(answers.getByRole("listitem").last()).toHaveText(extra);
    await moderate("visible");
    await expect(answers.getByRole("listitem").last()).toHaveText(earlier);
    expect(await answers.evaluate((element) => element.scrollTop)).toBe(0);
    await follow(screen).click();
    await expect.poll(gapToBottom).toBeLessThan(2);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/freitext-beamer.png` });

    await layout.selectOption("list");
    await expect(answers).toHaveAttribute("data-layout", "list");
    await expect(follow(screen)).toHaveCount(0);
    expect((await (await page.request.get(deck)).json()).slides[0].responseLayout).toBe("stream");
    await layout.selectOption("cards");
    await expect(answers).toHaveAttribute("data-layout", "cards");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    await page.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await page.emulateMedia({ media: "print" });
    await expect(list(page)).toHaveAttribute("data-layout", "cards");
    await expect(list(page).getByRole("listitem")).toHaveCount(29);
    await expect(list(page).getByRole("listitem").last()).toHaveText(earlier);
    await expect(follow(page)).toHaveCount(0);
  } finally { await Promise.all(guests.map((guest) => guest.dispose())); }
});

test("adds word cloud terms one at a time in the editor preview and a running session", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Begriffe sammeln");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Was hilft bei der Zusammenarbeit?");
  await page.getByRole("checkbox", { name: "Begriffe einzeln senden" }).check();
  await page.getByRole("combobox", { name: "Textbeiträge", exact: true }).selectOption("direct");
  await page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true }).selectOption("live");
  const editorPreview = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await editorPreview.getByRole("button", { name: "Teilnahme testen" }).click();
  for (const word of ["Testidee", "Testplan"]) {
    await editorPreview.getByLabel("Dein Begriff").fill(word);
    await editorPreview.getByRole("button", { name: "Antwort senden" }).click();
  }
  await expect(editorPreview.getByRole("status")).toContainText("2 von 3 Begriffen gesendet");
  await editorPreview.getByRole("button", { name: "Beispielergebnisse" }).click();
  await expect(editorPreview.getByRole("list", { name: "Wortwolke" })).toContainText("testidee");
  await expect(editorPreview.getByRole("list", { name: "Wortwolke" })).toContainText("testplan");

  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await page.getByLabel("Folientitel").fill("Auswertung");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("region", { name: "Folien", exact: true })
    .getByRole("button", { name: /Was hilft bei der Zusammenarbeit/u }).click();
  await expect(page.getByRole("checkbox", { name: "Begriffe einzeln senden" })).toBeChecked();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screen = await page.context().newPage();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await screen.goto(`/screen/${id}`);
    const guest = await mobile.newPage();
    await guest.goto(`${new URL(page.url()).origin}/join/${code}`);
    await guest.getByLabel("Raumcode").press("Enter");
    await expect(guest.getByText("Du bist im Warteraum.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const input = guest.getByLabel("Dein Begriff");
    const send = guest.getByRole("button", { name: "Antwort senden" });
    const projectorCloud = screen.getByRole("list", { name: "Wortwolke" });
    const post = (value: string | string[], entry: number) => guest.request.post(`${room}/answers`, { data: { index: 0, value, entry } });

    expect((await post("Verfrüht", 1)).status()).toBe(409);
    expect((await post(["Zu", "Viel"], 0)).status()).toBe(400);
    await input.fill("Zuhören");
    await send.click();
    await expect(guest.getByText("1 von 3 Begriffen gesendet")).toBeVisible();
    await expect(projectorCloud).toContainText("zuhören");
    await expect(projectorCloud).not.toContainText("testidee");
    expect((await post("Zuhören", 0)).status()).toBe(204);
    expect((await post("ZUHÖREN ", 1)).status()).toBe(409);
    await guest.reload();
    await expect(guest.getByText("1 von 3 Begriffen gesendet")).toBeVisible();
    await input.fill("ZUHÖREN");
    await expect(send).toBeDisabled();
    await expect(guest.getByText("Diesen Begriff hast du bereits gesendet.")).toBeVisible();
    await input.fill("Vertrauen");
    await input.press("Enter");
    await expect(guest.getByText("2 von 3 Begriffen gesendet")).toBeVisible();
    await expect(projectorCloud).toContainText("vertrauen");

    await input.fill("Zeit lassen");
    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect(guest.getByRole("button", { name: "Zur aktuellen Folie" })).toBeVisible();
    await expect(input).toHaveValue("Zeit lassen");
    await send.click();
    await expect(guest.getByText("Antwort für die vorige Frage gespeichert.")).toBeVisible();
    await page.getByRole("button", { name: "Vorherige Folie", exact: true }).click();
    await expect(guest.getByText("3 von 3 Begriffen gesendet")).toBeVisible();
    await expect(input).toHaveCount(0);
    await expect(projectorCloud).toContainText("zeit lassen");
    await expect(projectorCloud.getByRole("listitem")).toHaveCount(3);
    expect((await post("Mehr", 3)).status()).toBe(409);
    const projectorState = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(projectorState.ownCloudWords).toBeUndefined();
  } finally { await Promise.all([mobile.close(), screen.close()]); }
});

test("filters individual cloud terms and open answers before sharing them with the audience", async ({ page, browser }) => {
  const germanMatch = "Scheiße!";
  const englishMatch = "ＦＵＣＫ!";
  const openMatch = "Das ist Scheiße!";
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Rückmeldungen mit Wortfilter");
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  const responseMode = page.getByRole("combobox", { name: "Textbeiträge", exact: true });
  await question.fill("Was bringt uns weiter?");
  await responseMode.selectOption("direct");
  const filterButton = page.getByRole("button", { name: "Wortfilter einstellen", exact: true });
  const languages = page.getByRole("group", { name: "Sprachen für den Wortfilter", exact: true });
  const german = languages.getByRole("checkbox", { name: "Deutsch", exact: true });
  const english = languages.getByRole("checkbox", { name: "Englisch", exact: true });
  await filterButton.click();
  await expect(page.getByText("Wortfilter Aus", { exact: true })).toBeFocused();
  await expect(german).not.toBeChecked();
  await german.check();
  await english.check();
  await page.getByRole("combobox", { name: "Ergebnisse auf dem Beamer", exact: true }).selectOption("live");
  await page.getByRole("checkbox", { name: "Freigegebene Ergebnisse nach eigener Antwort auf Teilnehmergeräten anzeigen" }).check();
  const preview = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await preview.getByRole("button", { name: "Teilnahme testen", exact: true }).click();
  await preview.getByLabel("Begriff 1").fill(germanMatch);
  await preview.getByLabel("Begriff 2").fill(englishMatch);
  await preview.getByLabel("Begriff 3").fill("Arsenic");
  await preview.getByRole("button", { name: "Antwort senden", exact: true }).click();
  await expect(preview.getByRole("status")).toHaveText("Der Wortfilter blendet Treffer in dieser Testantwort aus.");
  await expect(preview.getByRole("list", { name: "Wortwolke" }).getByRole("listitem")).toContainText("arsenic");
  await expect(preview.getByRole("listitem")).toHaveCount(1);

  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Freitext", exact: true }).click();
  await question.fill("Was möchtest du ergänzen?");
  await responseMode.selectOption("direct");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  const deckUrl = new URL(page.url()).pathname;
  const saved = await (await page.request.get(`/api${deckUrl}`)).json();
  expect(saved.settings.textFilter).toEqual(["de", "en"]);
  await page.reload();
  await filterButton.click();
  await expect(german).toBeChecked();
  await expect(english).toBeChecked();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const changedDeck = await page.request.put(`/api${deckUrl}`, { data: { ...saved, settings: { ...saved.settings, textFilter: [] } } });
  expect(changedDeck.ok()).toBe(true);
  const screen = await page.context().newPage();
  await screen.goto(`/screen/${id}`);
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const contributor = await request.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const guest = await mobile.newPage();
    await guest.goto(`${new URL(page.url()).origin}/join/${code}`);
    await guest.getByLabel("Raumcode").press("Enter");
    await expect(guest.getByText("Du bist im Warteraum.", { exact: false })).toBeVisible();
    expect((await contributor.post("/api/live/join", { data: { code } })).ok()).toBe(true);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await guest.getByLabel("Begriff 1").fill("Zuhören");
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    const audience = guest.getByRole("region", { name: "Ergebnisse", exact: true });
    await expect(audience.getByRole("list", { name: "Wortwolke" }).getByRole("listitem").filter({ hasText: "zuhören" })).toBeVisible();
    expect((await contributor.post(`${room}/answers`, { data: { index: 0, value: [germanMatch, "Arsenic", englishMatch] } })).status()).toBe(204);
    const projectorCloud = screen.getByRole("list", { name: "Wortwolke" });
    await expect(projectorCloud).toContainText("arsenic");
    await expect(audience).toContainText("arsenic");
    await expect(projectorCloud.getByRole("listitem")).toHaveCount(2);
    for (const [view, requestContext] of [["screen", screen.request], ["guest", guest.request]] as const) {
      const state = await (await requestContext.get(`${room}/state?view=${view}`)).json();
      expect(state.results.words).toEqual([{ text: "arsenic", count: 1 }, { text: "zuhören", count: 1 }]);
      expect(state.textFilterActive).toBeUndefined();
      expect(state.moderation).toBeUndefined();
    }
    const moderation = page.getByRole("region", { name: "Antworten moderieren", exact: true });
    await expect(moderation).toContainText("Treffer des Wortfilters");
    const hidden = moderation.getByRole("article", { name: germanMatch, exact: true });
    await expect(hidden).toContainText("1 ausgeblendet");
    await expect(moderation.getByRole("article", { name: englishMatch, exact: true })).toContainText("1 ausgeblendet");
    await hidden.getByRole("button", { name: "Antwort wieder freigeben", exact: true }).click();
    await expect(projectorCloud).toContainText("scheiße!");

    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await guest.getByLabel("Deine Antwort", { exact: true }).fill(openMatch);
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("1 von 3 Beiträgen gesendet")).toBeVisible();
    await expect(moderation.getByText(openMatch, { exact: true })).toBeVisible();
    await guest.getByLabel("Deine Antwort", { exact: true }).fill("Mehr Zeit für Fragen");
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(screen.getByText("Mehr Zeit für Fragen", { exact: true })).toBeVisible();
    await expect(screen.getByText(openMatch, { exact: true })).toHaveCount(0);
    await expect(audience.getByText(openMatch, { exact: true })).toHaveCount(0);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    const report = await page.request.get(`${room}/results.csv`);
    expect(report.ok()).toBe(true);
    expect(await report.text()).toContain(`"${openMatch}";"Ausgeblendet";"1"`);
  } finally { await Promise.all([mobile.close(), contributor.dispose(), screen.close()]); }
});

test("moderates matching word cloud entries together across approval, hiding and restoration", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Wörter gemeinsam moderieren",
    slides: [
      { type: "cloud", title: "Was hilft uns?", maxWords: 2 },
      { type: "open", title: "Sonstige Hinweise" },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const opened = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(opened.ok()).toBe(true);
  const { id } = await opened.json();
  const room = `/api/live/${id}`;
  const hostState = async () => (await page.request.get(`${room}/state?view=host`)).json();
  const { code } = await hostState();
  async function control(action: string, index = 0) {
    expect((await page.request.post(`${room}/control`, { data: { action, index } })).status()).toBe(204);
  }
  const origin = new URL(page.url()).origin;
  const guests = await Promise.all(Array.from({ length: 4 }, () => request.newContext({ baseURL: origin })));
  async function submit(guest: typeof guests[number], value: string[]) {
    expect((await guest.post(`${room}/answers`, { data: { index: 0, value } })).status()).toBe(204);
  }
  try {
    for (const guest of guests) expect((await guest.post("/api/live/join", { data: { code } })).ok()).toBe(true);
    await control("next", -1);
    await control("reveal");
    await submit(guests[0], ["Gute Idee", "Tempo"]);
    await submit(guests[1], ["Fokus", "GUTE   IDEE"]);
    const entries = (await hostState()).moderation as { id: string; body: string }[];
    const example = entries.find(({ body }) => body === "GUTE   IDEE")!;
    const path = `${room}/words/${example.id}`;
    expect((await guests[0].patch(path, { data: { index: 0, action: "approve" } })).status()).toBe(401);
    const stranger = await browser.newContext();
    try {
      const strangerPage = await stranger.newPage();
      await newHost(strangerPage);
      expect((await strangerPage.request.patch(path, { data: { index: 0, action: "approve" } })).status()).toBe(404);
    } finally { await stranger.close(); }
    expect((await page.request.patch(`${room}/words/${randomUUID()}`, { data: { index: 0, action: "approve" } })).status()).toBe(404);

    await page.goto(`/host/${id}`);
    const screenPage = await page.context().newPage();
    await screenPage.goto(`/screen/${id}`);
    const area = page.getByRole("region", { name: "Antworten moderieren", exact: true });
    const term = area.getByRole("article", { name: /gute idee/i });
    const search = area.getByRole("searchbox", { name: "Begriffe suchen" });
    const cloud = screenPage.getByRole("list", { name: "Wortwolke" });
    const visibleWord = cloud.getByRole("listitem").filter({ hasText: /gute idee/i });
    await expect(term).toHaveCount(1);
    await expect(term).toContainText("2 zu prüfen");
    await page.setViewportSize({ width: 390, height: 844 });
    await search.fill("GUTE   IDEE");
    await expect(area.getByRole("article")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await term.getByRole("button", { name: "2 Antworten freigeben", exact: true }).click();
    await expect(visibleWord).toHaveAttribute("title", "2 Stimmen");
    await expect(term).toContainText("2 freigegeben");
    await expect(cloud).not.toContainText(/tempo|fokus/i);
    const filtered = area.getByRole("group", { name: "Begriffe filtern" });
    await filtered.getByRole("button", { name: "Zu prüfen 0", exact: true }).click();
    await expect(area.getByRole("status")).toHaveText("Keine passenden Begriffe.");
    await filtered.getByRole("button", { name: "Alle 1", exact: true }).click();

    await submit(guests[2], ["Gute Idee", "Pause"]);
    await expect(term).toContainText("1 zu prüfen");
    await expect(visibleWord).toHaveAttribute("title", "2 Stimmen");
    if (process.env.TEST_ARTIFACTS) await area.screenshot({ path: `${process.env.TEST_ARTIFACTS}/word-moderation-mobile.png` });
    const tools = page.getByRole("group", { name: "Wortwolke bearbeiten", exact: true });
    const toggle = tools.getByRole("button", { name: "Begriffe ausblenden", exact: true });
    const hostCloud = page.getByRole("list", { name: "Wortwolke" });
    const hide = hostCloud.getByRole("button", { name: "„gute idee“ ausblenden", exact: true });
    await expect(hide).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(cloud.getByRole("button")).toHaveCount(0);
    await hide.press("Enter");
    await expect(cloud).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(term).toContainText("3 ausgeblendet");
    await tools.getByRole("link", { name: "Antworten moderieren", exact: true }).click();
    await expect(area).toBeFocused();

    await submit(guests[3], ["Wissen", "gute idee"]);
    await expect(term).toContainText("1 zu prüfen");
    await term.getByRole("button", { name: "Antwort freigeben", exact: true }).click();
    await expect(visibleWord).toHaveAttribute("title", "1 Stimme");
    await expect(term).toContainText("1 freigegeben · 3 ausgeblendet");
    await term.getByRole("button", { name: "3 Antworten wieder freigeben", exact: true }).click();
    await expect(visibleWord).toHaveAttribute("title", "4 Stimmen");
    await expect(term).toContainText("4 freigegeben");
    await toggle.click();
    await expect(hide).toHaveCount(0);
    expect((await hostState()).results.words).toEqual([{ text: "gute idee", count: 4 }]);
    expect((await (await screenPage.request.get(`${room}/state?view=screen`)).json()).moderation).toBeUndefined();
    await control("next");
    expect((await page.request.patch(path, { data: { index: 0, action: "hide" } })).status()).toBe(409);
    await control("end", 1);
  } finally { await Promise.all(guests.map((guest) => guest.dispose())); }
});

test("packs approved words on the projector and retains every term in the result list and report", async ({ page }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Begriffe aus dem Workshop",
    slides: [{ type: "cloud", title: "Was nehmen wir mit?", maxWords: 5 }],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const opened = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(opened.ok()).toBe(true);
  const { id } = await opened.json();
  const room = `/api/live/${id}`;
  const hostState = async () => (await page.request.get(`${room}/state?view=host`)).json();
  const { code } = await hostState();
  const longWord = "verantwortungsbewusstseinundzuversicht";
  const pending = "ungeprüfter Begriff";
  const last = "zukunft der zusammenarbeit 29";
  async function control(action: string, index = 0) {
    expect((await page.request.post(`${room}/control`, { data: { action, index } })).status()).toBe(204);
  }
  async function approve(answer: { id: string }) {
    expect((await page.request.patch(`${room}/answers/${answer.id}`, { data: { index: 0, status: "visible" } })).status()).toBe(204);
  }
  await control("next", -1);
  const origin = new URL(page.url()).origin;
  await Promise.all(Array.from({ length: 30 }, async (_, i) => {
    const guest = await request.newContext({ baseURL: origin });
    try {
      expect((await guest.post("/api/live/join", { data: { code } })).ok()).toBe(true);
      expect((await guest.post(`${room}/answers`, { data: { index: 0, value: [
        "Zusammenhalt", i < 19 ? "Kreativität" : "Ideen", i < 8 ? longWord : `Impuls ${i}`,
        `Neuer Blickwinkel ${i}`, i === 0 ? pending : `Zukunft der Zusammenarbeit ${i}`,
      ] } })).status()).toBe(204);
    } finally { await guest.dispose(); }
  }));
  const moderation = (await hostState()).moderation as { id: string; body: string }[];
  const later = moderation.find(({ body }) => body === "Zusammenhalt")!;
  await Promise.all(moderation.filter(({ id, body }) => id !== later.id && body !== pending).map(approve));
  const count = (await hostState()).results.words.length as number;
  expect(count).toBeGreaterThan(80);

  await control("reveal");
  await page.goto(`/screen/${id}`);
  const cloud = page.getByRole("list", { name: "Wortwolke" });
  const leader = cloud.getByRole("listitem").filter({ hasText: /zusammenhalt/i });
  const second = cloud.getByRole("listitem").filter({ hasText: /kreativität/i });
  await expect(cloud).toHaveAttribute("data-packed", "true");
  await expect(leader).toHaveAttribute("title", "29 Stimmen");
  const pixels = (word: typeof leader) => word.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  expect(await pixels(leader)).toBeGreaterThan(await pixels(second));
  await expect(cloud.getByText(longWord, { exact: false })).toBeVisible();
  await expect(page.getByText(pending, { exact: false })).toHaveCount(0);
  await approve(later);
  await expect(leader).toHaveAttribute("title", "30 Stimmen");

  const boundsAreReadable = () => cloud.evaluate((element) => {
    const area = element.getBoundingClientRect();
    const boxes = [...element.children].map((word) => word.getBoundingClientRect());
    return boxes.length >= 5 && boxes.every((box, i) =>
      box.left >= area.left - .5 && box.right <= area.right + .5 && box.top >= area.top - .5 && box.bottom <= area.bottom + .5 &&
      boxes.slice(0, i).every((other) => box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom));
  });
  await expect.poll(boundsAreReadable).toBe(true);
  expect(await page.locator(".screen-code").evaluate((code) => code.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
  if (process.env.TEST_ARTIFACTS) await cloud.screenshot({ path: `${process.env.TEST_ARTIFACTS}/word-cloud-projector.png` });
  await page.setViewportSize({ width: 390, height: 820 });
  await expect.poll(boundsAreReadable).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByText(new RegExp(`\\d+ von ${count} Begriffen`))).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await cloud.screenshot({ path: `${process.env.TEST_ARTIFACTS}/word-cloud-mobile.png` });

  await page.goto(`/host/${id}`);
  await page.getByRole("button", { name: "Begriffe ausblenden", exact: true }).click();
  await page.getByText(`Alle ${count} Begriffe anzeigen`, { exact: true }).click();
  const termList = page.locator(".word-cloud-terms ol");
  await termList.getByRole("button", { name: `„${last}“ ausblenden`, exact: true }).click();
  await expect(termList.getByText(last, { exact: true })).toHaveCount(0);
  const hidden = page.getByRole("region", { name: "Antworten moderieren", exact: true })
    .getByRole("article", { name: new RegExp(last, "iu") });
  await hidden.getByRole("button", { name: "Antwort wieder freigeben", exact: true }).click();
  await expect(termList.getByText(last, { exact: true })).toBeVisible();

  await control("end");
  await page.goto(`/host/${id}?slide=0`);
  await page.getByText(`Alle ${count} Begriffe anzeigen`, { exact: true }).click();
  const allWords = page.locator(".word-cloud-terms ol");
  await expect(allWords.locator("li")).toHaveCount(count);
  await expect(allWords.getByText(last, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Druckansicht", exact: true }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".word-cloud li")).toHaveCount(count);
  await expect(page.locator(".word-cloud")).toContainText(last);
  await expect(page.getByText(pending, { exact: false })).toHaveCount(0);
});

test("animates changing word weights and respects reduced motion", async ({ page }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Wortwolke in Bewegung",
    slides: [{ type: "cloud", title: "Was nehmen wir mit?", maxWords: 3, reviewResponses: false }],
    settings: { questions: "off", moderateQuestions: true, results: "live" },
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const opened = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(opened.ok()).toBe(true);
  const { id } = await opened.json();
  const room = `/api/live/${id}`;
  const { code } = await (await page.request.get(`${room}/state?view=host`)).json();
  expect((await page.request.post(`${room}/control`, { data: { action: "next", index: -1 } })).status()).toBe(204);
  const origin = new URL(page.url()).origin;
  const voters = await Promise.all(Array.from({ length: 3 }, () => request.newContext({ baseURL: origin })));
  try {
    const join = async (position: number) => expect((await voters[position].post("/api/live/join", { data: { code } })).ok()).toBe(true);
    const answer = async (position: number, value: string[]) =>
      expect((await voters[position].post(`${room}/answers`, { data: { index: 0, value } })).status()).toBe(204);
    await join(0);
    await join(1);
    await answer(0, ["Austausch", "Neugier", "Praxis"]);
    await page.setViewportSize({ width: 1280, height: 720 });
    const reduced = await page.context().newPage();
    await reduced.setViewportSize({ width: 1280, height: 720 });
    await reduced.emulateMedia({ reducedMotion: "reduce" });
    await Promise.all([page.goto(`/screen/${id}`), reduced.goto(`/screen/${id}`)]);
    const cloud = (screen: Page) => screen.getByRole("list", { name: "Wortwolke", exact: true });
    const practice = (screen: Page) => cloud(screen).getByRole("listitem").filter({ hasText: "praxis" });
    const curiosity = cloud(page).getByRole("listitem").filter({ hasText: "neugier" });
    const fontSize = (word: typeof curiosity) => word.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    await expect(cloud(page)).toHaveAttribute("data-packed", "true");
    await expect(cloud(reduced)).toHaveAttribute("data-packed", "true");
    await page.evaluate(async () => { await document.fonts.ready; });
    const initialSize = await fontSize(practice(page));
    const untouchedSize = await fontSize(curiosity);
    await cloud(page).evaluate((element) => element.addEventListener("transitionrun", () => {
      for (const animation of element.getAnimations({ subtree: true })) {
        if (!(animation instanceof CSSTransition)) continue;
        animation.pause();
        animation.currentTime = 90;
      }
    }, { once: true }));

    await answer(1, ["Praxis"]);
    await expect(practice(page)).toHaveAttribute("title", "2 Stimmen");
    await expect.poll(() => cloud(page).evaluate((element) => element.getAnimations({ subtree: true })
      .some((animation) => animation.playState === "paused"))).toBe(true);
    const growingSize = await fontSize(practice(page));
    expect(await cloud(page).evaluate((element) => {
      const boxes = Array.from(element.children, (word) => word.getBoundingClientRect());
      return boxes.every((box, index) => boxes.slice(0, index).every((other) =>
        box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom));
    })).toBe(true);
    await cloud(page).evaluate((element) => {
      for (const animation of element.getAnimations({ subtree: true })) animation.finish();
    });
    const finalSize = await fontSize(practice(page));
    expect(growingSize).toBeGreaterThan(initialSize);
    expect(growingSize).toBeLessThan(finalSize);
    expect(await fontSize(curiosity)).toBeCloseTo(untouchedSize, 2);
    await expect(practice(reduced)).toHaveAttribute("title", "2 Stimmen");
    expect(await fontSize(practice(reduced))).toBeCloseTo(finalSize, 2);
    expect(await cloud(reduced).evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
    await join(2);
    await expect(page.getByText("2 von 3 haben geantwortet", { exact: true })).toBeVisible();
    expect(await cloud(page).evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  } finally { await Promise.all(voters.map((voter) => voter.dispose())); }
});

test("sharing finished results exposes selected slides and approved responses until revocation", async ({ page, browser, browserName }) => {
  await newHost(page);
  async function upload(background: string) {
    const data = await sharp({ create: { width: 360, height: 180, channels: 3, background } }).png().toBuffer();
    const response = await page.request.post("/api/images", { data, headers: { "Content-Type": "application/octet-stream" } });
    expect(response.status()).toBe(201);
    return (await response.json()).id as string;
  }
  const picture = await upload("#c5e0ed");
  const unsharedPicture = await upload("#f0c4c6");
  const title = "Auswertung zum Workshop";
  const slides = [
    { type: "choice", title: "Welche Richtung?", options: ["Konzept A", "Konzept B"], correctOptions: [0], speakerNotes: "Vertrauliche Foliennotiz",
      optionImages: [{ option: 1, imageId: picture, imageAlt: "Geteiltes blaues Bild" }] },
    { type: "cloud", title: "Eure Stichworte", maxWords: 2 },
    { type: "qa", title: "Fragen und Antworten" },
    { type: "image", title: "Internes Diagramm", imageId: unsharedPicture, imageAlt: "Internes Bild" },
    { type: "choice", title: "Private Entscheidung", options: ["Ja", "Nein"], presentation: { results: "private" } },
    { type: "text", title: "Reserve-Unterlagen", body: "Nur auf Abruf", presentation: { skip: true } },
    { type: "quiz-text", title: "Quizfrage ohne Auflösung", seconds: 30, acceptedAnswers: ["Vertrauliche Lösung"] },
    { type: "form", title: "Interne Rückmeldungen", fields: [{ kind: "text", label: "Rückmeldung", required: true }] },
  ];
  const created = await page.request.post("/api/decks", { data: { title, slides,
    settings: { results: "manual", questions: "always", moderateQuestions: true } } });
  expect(created.status(), await created.text()).toBe(201);
  const { id: deck } = await created.json();
  const opened = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(opened.ok()).toBe(true);
  const { id } = await opened.json();
  const room = `/api/live/${id}`;
  const share = `${room}/result-share`;
  const publicApi = `/api/results/${id}`;
  const state = async () => (await page.request.get(`${room}/state?view=host`)).json();
  async function control(action: string, index: number, target?: number) {
    expect((await page.request.post(`${room}/control`, { data: { action, index, target } })).status()).toBe(204);
  }
  expect((await page.request.put(share, { data: { indices: [0] } })).status()).toBe(409);
  expect((await page.request.get(`${room}/print`)).status()).toBe(409);
  const guest = await browser.newContext();
  const viewer = await browser.newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
  const otherHost = await browser.newContext();
  try {
    expect((await guest.request.post("/api/live/join", { data: { code: (await state()).code } })).ok()).toBe(true);
    await control("jump", -1, 0);
    expect((await guest.request.post(`${room}/answers`, { data: { index: 0, value: 1 } })).status()).toBe(204);
    await control("reveal", 0);
    await control("jump", 0, 1);
    expect((await guest.request.post(`${room}/answers`, { data: { index: 1, value: ["Sichtbarer Begriff", "Ungeprüfter Begriff"] } })).status()).toBe(204);
    const approvedWord = (await state()).moderation.find(({ body }: { body: string }) => body === "Sichtbarer Begriff");
    expect((await page.request.patch(`${room}/answers/${approvedWord.id}`, { data: { index: 1, status: "visible" } })).status()).toBe(204);
    await control("reveal", 1);
    await control("jump", 1, 2);
    for (const body of ["Wer schickt die Unterlagen?", "Ungeprüfte Frage"]) {
      expect((await guest.request.post(`${room}/questions`, { data: { submission: randomUUID(), body } })).status()).toBe(204);
    }
    const approvedQuestion = (await state()).questions.find(({ body }: { body: string }) => body.startsWith("Wer schickt"));
    expect((await page.request.patch(`${room}/questions/${approvedQuestion.id}`, { data: { status: "visible" } })).status()).toBe(204);
    expect((await page.request.patch(`${room}/questions/${approvedQuestion.id}`, { data: { status: "answered" } })).status()).toBe(204);
    await control("end", 2);

    expect((await page.request.put(`/api/decks/${deck}`, { data: { title: "Änderung nach der Sitzung", slides } })).ok()).toBe(true);
    await page.goto(`/decks/${deck}/sessions`);
    await page.getByRole("link", { name: "Ergebnisse ansehen" }).click();
    await page.getByText("Ergebnisse teilen", { exact: true }).click();
    const selection = page.getByRole("group", { name: "Folien zum Teilen" });
    await expect(selection.getByRole("checkbox", { name: /Welche Richtung/ })).toBeChecked();
    await expect(selection.getByRole("checkbox", { name: /Internes Diagramm/ })).not.toBeChecked();
    await expect(selection.getByText(/Private Entscheidung|Reserve-Unterlagen|Interne Rückmeldungen/)).toHaveCount(0);
    for (const index of [4, 5, 7]) expect((await page.request.put(share, { data: { indices: [0, index] } })).status()).toBe(409);
    await selection.getByRole("checkbox", { name: /Quizfrage ohne Auflösung/ }).check();
    await page.getByRole("button", { name: "Ergebnislink erstellen" }).click();
    const linkInput = page.getByLabel("Ergebnislink", { exact: true });
    const link = await linkInput.inputValue();
    const token = new URL(link).hash.slice(1);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    if (process.env.TEST_ARTIFACTS) await selection.screenshot({ path: `${process.env.TEST_ARTIFACTS}/share-selection.png` });
    expect((await viewer.request.get(share)).status()).toBe(401);
    expect((await viewer.request.get(publicApi)).status()).toBe(404);
    expect((await viewer.request.get(`${publicApi}/print`)).status()).toBe(404);
    expect((await viewer.request.get(`${publicApi}/images/${picture}`)).status()).toBe(404);

    const outsider = await otherHost.newPage();
    await newHost(outsider);
    expect((await outsider.request.get(share)).status()).toBe(404);
    expect((await outsider.request.delete(share)).status()).toBe(404);
    expect((await outsider.request.get(`${room}/print`)).status()).toBe(404);

    const results = await viewer.newPage();
    expect((await results.goto(link))?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    await expect(results.getByRole("heading", { name: title })).toBeVisible();
    await expect(results).not.toHaveURL(/#/);
    await expect(results.getByRole("heading", { name: "Welche Richtung?" })).toBeVisible();
    await expect(results.getByText("1 Antwort", { exact: true })).toBeVisible();
    expect(await results.getByRole("img", { name: "Geteiltes blaues Bild" }).evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);
    expect(await results.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await results.screenshot({ path: `${process.env.TEST_ARTIFACTS}/shared-results-mobile.png`, fullPage: true });
    const response = await viewer.request.get(publicApi);
    expect(response.headers()["cache-control"]).toBe("no-store");
    const publicState = await response.json();
    expect(publicState.slide.correctOptions).toBeUndefined();
    expect(publicState.slide.speakerNotes).toBeUndefined();
    expect(publicState.slides.map(({ index }: { index: number }) => index)).toEqual([0, 1, 2, 6]);
    expect((await viewer.request.get(`${publicApi}/images/${unsharedPicture}`)).status()).toBe(404);
    expect((await viewer.request.get(`${room}/results.csv`)).status()).toBe(401);
    expect((await viewer.request.get(`${publicApi}?slide=4`)).status()).toBe(404);
    expect((await viewer.request.get(`${publicApi}?slide=6`).then((row) => row.json())).slide.solution).toBeUndefined();

    await results.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(results.getByRole("heading", { name: "Eure Stichworte" })).toBeFocused();
    await expect(results.locator(".word-cloud")).toContainText("sichtbarer begriff");
    await expect(results.getByText(/ungeprüfter begriff/i)).toHaveCount(0);
    await results.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(results.getByText("Wer schickt die Unterlagen?", { exact: true })).toBeVisible();
    await expect(results.getByText("Ungeprüfte Frage", { exact: true })).toHaveCount(0);

    const ownerReport = await page.context().newPage();
    await ownerReport.goto(page.url());
    await ownerReport.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await expect(ownerReport).toHaveURL(new RegExp(`/host/${id}/print$`, "u"));
    const ownerSheets = ownerReport.locator(".result-report-sheets");
    const privateChoice = ownerReport.getByRole("checkbox", { name: /Private Entscheidung/ });
    await expect(privateChoice).not.toBeChecked();
    await expect(ownerReport.getByRole("checkbox", { name: /Reserve-Unterlagen/ })).not.toBeChecked();
    await expect(ownerSheets.getByRole("heading", { name: "Private Entscheidung" })).toHaveCount(0);
    await privateChoice.check();
    await expect(ownerSheets.getByRole("heading", { name: "Private Entscheidung" })).toBeVisible();
    await privateChoice.uncheck();
    const hostReport = await (await page.request.get(`${room}/print`)).json();
    expect(JSON.stringify(hostReport)).not.toContain("Vertrauliche Foliennotiz");
    expect(hostReport.slides[7].formTotal).toBe(0);
    await ownerReport.close();

    await results.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await expect(results).toHaveURL(new RegExp(`/results/${id}/print$`, "u"));
    const publicReport = await (await viewer.request.get(`${publicApi}/print`)).json();
    expect(publicReport.slides.map(({ index }: { index: number }) => index)).toEqual([0, 1, 2, 6]);
    expect(JSON.stringify(publicReport)).not.toMatch(/Private Entscheidung|Vertrauliche Foliennotiz|Vertrauliche Lösung|Ungeprüfte Frage/u);
    await expect(results.getByRole("checkbox", { name: /Private Entscheidung|Internes Diagramm|Interne Rückmeldungen/ })).toHaveCount(0);
    await results.getByRole("checkbox", { name: /Fragen und Antworten/ }).uncheck();
    await results.getByRole("checkbox", { name: /Quizfrage ohne Auflösung/ }).uncheck();
    const publicSheets = results.locator(".result-report-sheet");
    await expect(publicSheets).toHaveCount(2);
    expect(await results.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await results.evaluate(() => { window.print = () => { document.documentElement.dataset.printRequested = "true"; }; });
    await results.getByRole("button", { name: "Drucken / PDF speichern" }).click();
    await expect(results.locator("html")).toHaveAttribute("data-print-requested", "true");
    if (browserName === "chromium") {
      const bytes = await results.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true,
        path: process.env.TEST_ARTIFACTS ? `${process.env.TEST_ARTIFACTS}/ergebnisbericht.pdf` : undefined });
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const loading = getDocument({ data: new Uint8Array(bytes) });
      try {
        const pdf = await loading.promise;
        expect(pdf.numPages).toBe(2);
        const text = [];
        for (const index of [1, 2]) {
          const sheet = await pdf.getPage(index);
          expect(sheet.view[2]).toBeGreaterThan(sheet.view[3]);
          text.push((await sheet.getTextContent()).items.flatMap((item) => "str" in item ? [item.str] : []).join(" "));
        }
        expect(text[0]).toContain("Welche Richtung?");
        expect(text[0]).toContain("Konzept B");
        expect(text[1]).toContain("sichtbarer begriff");
        expect(text.join(" ")).not.toMatch(/Fragen und Antworten|Private Entscheidung|Drucken \/ PDF speichern/u);
      } finally { await loading.destroy(); }
    }

    await page.reload();
    await page.getByText("Ergebnisse teilen", { exact: true }).click();
    await expect(linkInput).toHaveValue(link);
    await selection.getByRole("checkbox", { name: /Fragen und Antworten/ }).uncheck();
    await page.getByRole("button", { name: "Freigabe aktualisieren" }).click();
    await expect(page.getByText("Freigabe aktualisiert.")).toBeVisible();
    await expect(linkInput).toHaveValue(link);
    expect((await viewer.request.get(`${publicApi}?slide=2`)).status()).toBe(404);
    await page.getByRole("button", { name: "Link widerrufen" }).click();
    await expect(page.getByText("Ergebnislink widerrufen.")).toBeVisible();
    expect((await viewer.request.get(publicApi)).status()).toBe(404);
    expect((await viewer.request.get(`${publicApi}/print`)).status()).toBe(404);
    expect((await viewer.request.get(`${publicApi}/images/${picture}`)).status()).toBe(404);
    await page.getByRole("button", { name: "Ergebnislink erstellen" }).click();
    await expect(linkInput).toBeVisible();
    expect(await linkInput.inputValue()).not.toBe(link);
    await results.goto(link);
    await expect(results.getByRole("alert")).toContainText("ungültig oder wurde widerrufen");
  } finally { await Promise.all([guest.close(), viewer.close(), otherHost.close()]); }
});

test("previews and freezes the presentation design across devices and shared results", async ({ page, browser }) => {
  await newHost(page);
  const options = ["Norden", "Süden", "Osten", "Westen"];
  const slides = [
    { type: "choice", title: "Welche Richtung wählen wir?", options, chart: "donut" },
    { type: "cloud", title: "Welche Ideen habt ihr?" },
  ];
  const settings = { results: "live", questions: "off", moderateQuestions: true };
  const title = "Kompass";
  const invalid = await page.request.post("/api/decks", { data: { title, slides,
    settings: { ...settings, design: { palette: "night", accent: "url(https://example.test/)" } } } });
  expect(invalid.status()).toBe(400);
  const created = await page.request.post("/api/decks", { data: { title, slides, settings } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  await page.goto(`/decks/${deck}`);

  const canvas = page.getByRole("region", { name: "Aktuelle Folie bearbeiten" });
  await expect(canvas).toBeVisible();
  expect(await canvas.getAttribute("data-presentation-design")).toBeNull();
  await page.getByRole("button", { name: "Design", exact: true }).click();
  await page.getByRole("radio", { name: "Pergament" }).check();
  await expect(canvas).toHaveCSS("background-color", "rgb(255, 248, 237)");
  const accent = page.getByLabel("Akzentfarbe");
  await accent.fill("#ffffff");
  await expect(page.getByText(/für besseren Kontrast angepasst/)).toBeVisible();
  await page.getByRole("button", { name: "Standardfarbe verwenden" }).click();
  await expect(accent).toHaveValue("#9a3412");

  await page.getByRole("radio", { name: "Nachtblau" }).check();
  await page.getByLabel("Schrift der Überschriften").selectOption("serif");
  await accent.fill("#fbbf24");
  const canvasTitle = canvas.getByRole("textbox", { name: "Frage", exact: true });
  await expect(canvas).toHaveCSS("background-color", "rgb(23, 35, 57)");
  await expect(canvasTitle).toHaveCSS("font-family", /Georgia/);
  const normalSize = await canvasTitle.evaluate((field) => Number.parseFloat(getComputedStyle(field).fontSize));
  await page.getByRole("complementary", { name: "Folieneinstellungen" }).getByText("Layout", { exact: true }).click();
  await page.getByLabel("Titel ausrichten").selectOption("center");
  await page.getByLabel("Titelgröße").selectOption("large");
  await expect(canvasTitle).toHaveCSS("text-align", "center");
  await expect.poll(() => canvasTitle.evaluate((field) => Number.parseFloat(getComputedStyle(field).fontSize))).toBeCloseTo(normalSize * 1.2, 1);
  await canvas.getByRole("button", { name: "Beispielergebnisse" }).click();
  await expect(canvas.locator(".choice-swatch").first()).toHaveCSS("background-color", "rgb(251, 191, 36)");
  const colors = await canvas.locator(".choice-swatch").evaluateAll((swatches) => swatches.map((swatch) => getComputedStyle(swatch).backgroundColor));
  expect(new Set(colors).size).toBe(options.length);
  const sequence = page.getByRole("region", { name: "Folien", exact: true });
  await sequence.getByRole("button", { name: /^2 Welche Ideen habt ihr/ }).click();
  await expect(canvasTitle).toHaveCSS("text-align", "start");
  await page.getByRole("complementary", { name: "Folieneinstellungen" }).getByText("Layout", { exact: true }).click();
  await page.getByLabel("Titel ausrichten").selectOption("end");
  await page.getByLabel("Titelgröße").selectOption("small");
  await sequence.getByRole("button", { name: /^1 Welche Richtung wählen wir/ }).click();
  await expect(canvasTitle).toHaveCSS("text-align", "center");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/presentation-design-editor.png`, fullPage: true });
  await page.reload();
  await expect(canvas).toHaveAttribute("data-presentation-design", "night");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const projector = page.getByRole("region", { name: "Beamer-Vorschau" });
  const participant = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await expect(projector).toHaveCSS("background-color", "rgb(23, 35, 57)");
  await expect(participant.getByRole("heading")).toHaveCSS("font-family", /Georgia/);
  await expect(projector.getByRole("heading")).toHaveCSS("text-align", "center");
  await expect(participant.getByRole("button", { name: "Antwort senden" })).toHaveCSS("background-color", "rgb(251, 191, 36)");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);

  const id = new URL(page.url()).pathname.split("/").at(-1);
  const participantContext = await browser.newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
  const resultContext = await browser.newContext();
  try {
    const expectTheme = { palette: "night", heading: "serif", accent: "#fbbf24" };
    const screen = await page.context().newPage();
    await screen.goto(`/screen/${id}`);
    const guest = await participantContext.newPage();
    await join(guest, await page.locator(".room-pill strong").innerText());
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(guest.getByRole("heading", { name: slides[0].title })).toHaveCSS("font-family", /Georgia/);
    await expect(guest.getByRole("heading", { name: slides[0].title })).toHaveCSS("text-align", "center");
    await expect(guest.locator(".live-panel[data-presentation-design]").first()).toHaveCSS("background-color", "rgb(23, 35, 57)");
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await guest.getByRole("radio", { name: "Norden" }).check();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(screen.locator(".choice-swatch").first()).toHaveCSS("background-color", "rgb(251, 191, 36)");
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    await expect(screen.getByRole("main")).toHaveCSS("background-color", "rgb(23, 35, 57)");
    const deckRequest = await page.request.put(`/api/decks/${deck}`, { data: { title, slides, settings: { ...settings, design: { palette: "coast" } } } });
    expect(deckRequest.ok()).toBe(true);
    expect((await (await screen.request.get(`/api/live/${id}/state?view=screen`)).json()).design).toEqual(expectTheme);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/presentation-design-projector.png`, fullPage: true });
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: slides[1].title })).toHaveCSS("text-align", "end");
    await expect(guest.locator("[data-title-size='small']").getByRole("heading", { name: slides[1].title })).toBeVisible();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await page.getByText("Ergebnisse teilen", { exact: true }).click();
    await page.getByRole("button", { name: "Ergebnislink erstellen" }).click();
    const result = await resultContext.newPage();
    await result.goto(await page.getByLabel("Ergebnislink", { exact: true }).inputValue());
    const publicSlide = result.getByRole("region", { name: slides[0].title });
    await expect(publicSlide).toHaveCSS("background-color", "rgb(23, 35, 57)");
    await expect(publicSlide.getByRole("heading")).toHaveCSS("font-family", /Georgia/);
    await expect(publicSlide.getByRole("heading")).toHaveCSS("text-align", "center");
    await expect(publicSlide).toHaveAttribute("data-title-size", "large");
    await expect(result.locator(".choice-swatch").first()).toHaveCSS("background-color", "rgb(251, 191, 36)");
    await expect(result.locator(".site-header")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  } finally { await Promise.all([participantContext.close(), resultContext.close()]); }
});

test("keeps individual chart colors with their options and applies a slide accent through presentation and sharing", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation", exact: true }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Farben im Workshop");
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  const firstOption = page.getByRole("textbox", { name: "Option 1", exact: true });
  const secondOption = page.getByRole("textbox", { name: "Option 2", exact: true });
  await question.fill("Welche Methode?");
  await question.press("Tab");
  await expect(firstOption).toBeFocused();
  const sample = page.getByRole("region", { name: "Folienvorschau im Editor" });
  const chart = (kind: string) => sample.getByRole("figure", { name: `Abstimmungsergebnisse · ${kind}` });
  await expect(chart("Balken")).toHaveCount(0);
  await firstOption.fill("Interview");
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(secondOption).toBeFocused();
  await secondOption.fill("Prototyp");
  await expect(chart("Balken")).toBeVisible();
  await page.getByRole("button", { name: "Option hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Option 3", exact: true }).fill("Beobachtung");
  const color = (option: number) => page.getByLabel(`Farbe für Option ${option}`, { exact: true });
  const copper = "#c2410c";
  const copperDisplay = "rgb(194, 65, 12)";
  const accent = "#0f766e";
  const accentDisplay = "rgb(15, 118, 110)";
  await color(2).fill(copper);
  await color(3).fill("#6d28d9");
  const chartControls = page.getByRole("group", { name: "Diagramm", exact: true });
  for (const [kind, part, property] of [
    ["Balken", ".result-track > div", "background-color"],
    ["Säulen", ".choice-column-track > span", "background-color"],
    ["Punkte", ".choice-dot-track > span", "color"],
    ["Kreis", ".choice-swatch", "background-color"],
    ["Ring", ".choice-swatch", "background-color"],
  ]) {
    await chartControls.getByRole("button", { name: kind, exact: true }).click();
    await expect(chart(kind).getByRole("listitem").filter({ hasText: "Prototyp" }).locator(part)).toHaveCSS(property, copperDisplay);
    await chart(kind).getByRole("button", { name: "Prototyp bearbeiten", exact: true }).press("Enter");
    await expect(secondOption).toBeFocused();
  }
  const order = page.getByRole("combobox", { name: "Reihenfolge der Ergebnisse", exact: true });
  await order.selectOption("votes");
  const top = chart("Ring").getByRole("listitem").first();
  await expect(top).toContainText("Beobachtung");
  await expect(top.locator(".choice-swatch")).toHaveCSS("background-color", "rgb(109, 40, 217)");
  await top.getByRole("button", { name: "Beobachtung bearbeiten", exact: true }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Option 3", exact: true })).toBeFocused();
  await order.selectOption("options");
  const actions = async (option: number) => {
    const name = `Aktionen für Option ${option}`;
    await page.getByRole("button", { name, exact: true }).click();
    return page.getByRole("group", { name, exact: true });
  };
  await (await actions(2)).getByRole("button", { name: "Option 2 nach oben", exact: true }).click();
  await expect(color(1)).toHaveValue(copper);
  await expect(page.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Prototyp");
  await (await actions(3)).getByRole("button", { name: "Standardfarbe", exact: true }).click();
  await expect(color(3)).not.toHaveValue("#6d28d9");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(color(3)).toHaveValue("#6d28d9");
  await (await actions(3)).getByRole("button", { name: "Option 3 löschen", exact: true }).click();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/poll-option-colors.png` });

  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Ein Wort zum Projekt");
  await page.getByRole("combobox", { name: "Begriffe pro Person", exact: true }).selectOption("1");
  await page.getByRole("combobox", { name: "Textbeiträge", exact: true }).selectOption("direct");
  const slideColor = page.getByRole("region", { name: "Aktuelle Folie bearbeiten" }).getByLabel("Folienakzent", { exact: true });
  const sampleWord = sample.locator(".word-cloud li").first();
  await slideColor.fill("#ffffff");
  await expect(page.getByText("Die Anzeige passt die Farbe für besseren Kontrast an.", { exact: true })).toBeVisible();
  await expect(sampleWord).not.toHaveCSS("color", "rgb(255, 255, 255)");
  await slideColor.fill(accent);
  await expect(sampleWord).toHaveCSS("color", accentDisplay);
  await page.getByRole("button", { name: "Akzent der Präsentation übernehmen", exact: true }).click();
  await expect(sampleWord).not.toHaveCSS("color", accentDisplay);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(sampleWord).toHaveCSS("color", accentDisplay);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/cloud-slide-accent-mobile.png`, fullPage: true, animations: "disabled" });
  await expect(page).toHaveURL(/\/decks\/[a-f0-9-]{36}$/u);
  const deckPath = new URL(page.url()).pathname;
  const stored = async () => (await (await page.request.get(`/api${deckPath}`)).json()).slides;
  await expect.poll(async () => (await stored())[1]?.presentation?.accent).toBe(accent);
  expect((await stored())[0].optionColors).toEqual([{ option: 0, color: copper }]);
  expect(slideSchema.safeParse({ type: "choice", title: "Test", options: ["A", "B"],
    optionColors: [{ option: 2, color: copper }] }).success).toBe(false);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const code = await page.locator(".room-pill strong").innerText();
  const room = new URL(page.url()).pathname.split("/").at(-1)!;
  const screen = await page.context().newPage();
  const audience = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await screen.goto(`/screen/${room}`);
    const guest = await audience.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen", exact: true }).click();
    await guest.getByRole("radio", { name: "Prototyp", exact: true }).check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.locator(".choice-swatch").first()).toHaveCSS("background-color", copperDisplay);
    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    const send = guest.getByRole("button", { name: "Antwort senden", exact: true });
    await expect(send).toHaveCSS("background-color", accentDisplay);
    await guest.getByLabel("Deine Antwort", { exact: true }).fill("Ideen");
    await send.click();
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.locator(".word-cloud li").first()).toHaveCSS("color", accentDisplay);
    page.once("dialog", async (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    await page.getByText("Ergebnisse teilen", { exact: true }).click();
    await page.getByRole("button", { name: "Ergebnislink erstellen", exact: true }).click();
    const link = page.getByLabel("Ergebnislink", { exact: true });
    await expect(link).toBeVisible();
    await guest.goto(await link.inputValue());
    await expect(guest.locator(".choice-swatch").first()).toHaveCSS("background-color", copperDisplay);
    await guest.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect(guest.locator(".word-cloud li").first()).toHaveCSS("color", accentDisplay);
    await guest.getByRole("link", { name: "Druckansicht", exact: true }).click();
    const printed = guest.locator(".result-report-sheets");
    await expect(printed.locator(".choice-swatch").first()).toHaveCSS("background-color", copperDisplay);
    await expect(printed.locator(".word-cloud li").first()).toHaveCSS("color", accentDisplay);
  } finally { await audience.close(); await screen.close(); }
});

test("host isolation, single-use password reset and confirmed account deletion", async ({ page, browser }) => {
  const email = await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByLabel("Titel der Präsentation").fill("Geschützte Präsentation");
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await page.getByLabel("Folientitel").fill("Hallo");
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Frage", { exact: true }).fill("Bereit?");
  await page.getByLabel("Option 1", { exact: true }).fill("Ja");
  await page.getByLabel("Option 2", { exact: true }).fill("Nein");
  await page.getByRole("button", { name: "Folie nach oben" }).click();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page).not.toHaveURL(/\/decks\/new$/);
  const deck = new URL(page.url()).pathname.split("/").at(-1)!;
  const detail = await (await page.request.get(`/api/decks/${deck}`)).json();
  expect(detail.slides.map(({ title }: { title: string }) => title)).toEqual(["Bereit?", "Hallo"]);
  const roomResult = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(roomResult.ok()).toBe(true);
  const { id } = await roomResult.json();

  const outsider = await browser.newContext();
  try {
    const other = await outsider.newPage();
    await newHost(other);
    expect((await other.request.get(`/api/decks/${deck}`)).status()).toBe(404);
    expect((await other.request.get(`/api/live/${id}/state?view=host`)).status()).toBe(404);
    expect((await other.request.post(`/api/live/${id}/control`, { data: { action: "next", index: -1 } })).status()).toBe(404);
    expect((await other.request.get(`/api/live/${id}/state`)).status()).toBe(401);
  } finally {
    await outsider.close();
  }

  await page.goto("/forgot");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByRole("button", { name: "Link anfordern" }).click();
  await page.goto(await newestLink(email, "reset-password"));
  const token = new URL(page.url()).searchParams.get("token");
  expect(token).toBeTruthy();
  await page.getByLabel("Neues Passwort", { exact: true }).fill("a-new-workshop-password");
  await page.getByRole("button", { name: "Passwort speichern" }).click();
  await expect(page.getByText("Dein Passwort wurde geändert.")).toBeVisible();
  expect((await page.request.get("/api/decks")).status()).toBe(401);
  expect((await page.request.post("/api/auth/reset-password", { data: { token, newPassword: "unused-repeat-password" } })).status()).toBe(400);
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill("a-new-workshop-password");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Meine Präsentationen" })).toBeVisible();

  await page.getByText("Lehrperson", { exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Konto löschen" }).click();
  await expect(page.getByText("Prüfe dein Postfach und bestätige die Löschung über den Link.")).toBeVisible();
  expect((await page.request.get(`/api/decks/${deck}`)).status()).toBe(200);
  await page.goto(await newestLink(email, "delete-user"));
  await expect(page.getByRole("heading", { name: "Deine Folien. Ihre Stimmen." })).toBeVisible();
  expect((await page.request.get(`/api/decks/${deck}`)).status()).toBe(401);
});

test("live settings drive Q&A visibility, countdown controls and the projector", async ({ page, browser }) => {
  await newHost(page);
  const emptyIcon = page.locator(".empty-panel > svg");
  await expect(emptyIcon).toBeVisible();
  await expect(emptyIcon).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  const liveSettings = page.getByRole("button", { name: "Live-Einstellungen", exact: true });
  const settings = page.getByRole("region", { name: "Live-Einstellungen der Präsentation" });
  const design = page.getByRole("button", { name: "Design", exact: true });
  await liveSettings.press("Enter");
  await expect(settings.getByRole("combobox", { name: "Teilnahmetempo" })).toBeFocused();
  await expect(liveSettings).toHaveAttribute("aria-expanded", "true");
  await design.click();
  await expect(liveSettings).toHaveAttribute("aria-expanded", "false");
  await expect(settings).toBeHidden();
  await expect(page.getByRole("region", { name: "Design der Präsentation" })).toBeVisible();
  await design.click();
  await page.getByLabel("Titel der Präsentation").fill("Fragerunde");
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await page.getByLabel("Folientitel").fill("Begrüßung");
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Frage", { exact: true }).fill("Bereit zum Start?");
  await page.getByLabel("Option 1", { exact: true }).fill("Ja");
  await page.getByLabel("Option 2", { exact: true }).fill("Nein");
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Q&A", exact: true }).click();
  await page.getByLabel("Frage", { exact: true }).fill("Abschlussrunde");

  await liveSettings.click();
  await page.getByRole("combobox", { name: "Publikumsfragen", exact: true }).selectOption("slides");
  await page.getByRole("combobox", { name: "Ergebnisse auf dem Beamer", exact: true }).selectOption("live");
  await page.getByRole("checkbox", { name: "Fragen vor dem Veröffentlichen prüfen" }).uncheck();
  const overview = page.getByRole("button", { name: "Folienübersicht", exact: true });
  await overview.click();
  await expect(settings.getByRole("combobox", { name: "Publikumsfragen" })).toHaveValue("slides");
  await overview.click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();

  const code = await page.locator(".room-pill strong").innerText();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;

  const participants = await browser.newContext();
  try {
    const guest = await participants.newPage();
    await join(guest, code);
    await expect(guest.getByRole("region", { name: "Publikumsfragen" })).toHaveCount(0);
    const room = `/api/live/${id}`;
    expect((await guest.request.post(`${room}/questions`, { data: { submission: randomUUID(), body: "Zu früh?" } })).status()).toBe(409);
    await page.locator("body").press("ArrowRight");
    await expect(guest.getByRole("heading", { name: "Begrüßung" })).toBeVisible();
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await guest.getByRole("radio", { name: "Ja", exact: true }).check();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    expect((await (await guest.request.get(`${room}/state`)).json()).results).toBeUndefined();
    await page.getByRole("button", { name: "Countdown starten", exact: true }).click();
    await expect(guest.locator("[role=timer]")).toBeVisible();
    await page.getByText("Teilnahmelink und QR-Code", { exact: true }).click();
    await page.getByRole("button", { name: "Raumcode auf dem Beamer ausblenden" }).click();
    await expect(screen.getByText(code, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("img", { name: new RegExp(code) })).toBeVisible();

    await page.getByRole("navigation", { name: "Foliennavigation" }).getByRole("button", { name: /Abschlussrunde/ }).click();
    await expect(guest.getByRole("heading", { name: "Abschlussrunde" })).toBeVisible();
    for (const body of ["Frage A", "Frage B"]) {
      await guest.getByLabel("Deine Frage").fill(body);
      await guest.getByRole("button", { name: "Frage einreichen" }).click();
      await expect(guest.getByText("Die Frage wurde veröffentlicht.")).toBeVisible();
    }
    await expect(screen.getByRole("heading", { name: "Frage A" })).toBeVisible();
    const questionB = guest.locator("article").filter({ hasText: "Frage B" });
    await questionB.getByRole("button", { name: /Frage hochstimmen/ }).click();
    await expect(screen.getByRole("heading", { name: "Frage B" })).toBeVisible();
    await page.getByRole("main").focus();
    await page.keyboard.press("Enter");
    await expect(screen.getByRole("heading", { name: "Frage A" })).toBeVisible();
    if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/host-moderation.png`, fullPage: true });
    const csv = await page.request.get(`${room}/results.csv`);
    expect(csv.status()).toBe(409);
  } finally { await participants.close(); }
});

test("builds a multi-select poll and a word cloud from the first-slide picker", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  const picker = page.getByRole("region", { name: "Folientyp auswählen" });
  await expect(picker.getByRole("heading", { name: "Erste Folie auswählen" })).toBeVisible();
  for (const name of ["Abstimmung", "Mehrfachauswahl", "Wortwolke", "Freitext"]) {
    await expect(picker.getByRole("button", { name, exact: true }).locator(".slide-type-preview")).toBeVisible();
  }

  await page.getByLabel("Titel der Präsentation").fill("Sprint-Rückblick");
  const search = picker.getByRole("searchbox", { name: "Folientyp suchen" });
  await search.fill("Mehrfachauswahl");
  await expect(picker.getByRole("button", { name: "Mehrfachauswahl", exact: true })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Abstimmung", exact: true })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "Wortwolke", exact: true })).toHaveCount(0);
  await search.press("Enter");
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  await expect(question).toBeFocused();
  await question.fill("Welche Themen nehmen wir mit?");
  const answerLimit = page.getByRole("combobox", { name: "Antworten pro Person", exact: true });
  await expect(answerLimit).toHaveValue("2");
  const firstOption = page.getByRole("textbox", { name: "Option 1", exact: true });
  await firstOption.evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, "Zusammenarbeit\nWerkzeuge\nZeitplanung");
  await expect(firstOption).toHaveValue("Zusammenarbeit");
  await expect(page.getByRole("textbox", { name: "Option 3", exact: true })).toHaveValue("Zeitplanung");
  const resultsVisibility = page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true });
  await resultsVisibility.selectOption("private");
  await page.getByRole("checkbox", { name: "Raumcode auf dem Beamer anzeigen", exact: true }).uncheck();
  const changeType = page.getByRole("button", { name: "Folientyp ändern", exact: true });
  await changeType.click();
  await expect(picker.getByRole("button", { name: "Mehrfachauswahl", exact: true })).toBeDisabled();
  await picker.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await expect(answerLimit).toHaveValue("1");
  await expect(question).toHaveValue("Welche Themen nehmen wir mit?");
  await expect(firstOption).toHaveValue("Zusammenarbeit");
  await expect(resultsVisibility).toHaveValue("private");
  await changeType.click();
  await picker.getByRole("button", { name: "Mehrfachauswahl", exact: true }).click();
  await expect(answerLimit).toHaveValue("2");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Option 3", exact: true })).toHaveValue("Zeitplanung");
  await expect(answerLimit).toHaveValue("2");
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/new-poll-editor.png`, fullPage: true });
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const editorPreview = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await editorPreview.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(editorPreview.getByRole("heading", { name: "Welche Themen nehmen wir mit?" })).toBeVisible();
  await editorPreview.getByRole("checkbox", { name: "Werkzeuge" }).check();
  await editorPreview.getByRole("checkbox", { name: "Zeitplanung" }).check();
  await expect(editorPreview.getByRole("checkbox", { name: "Zusammenarbeit" })).toBeDisabled();
  await editorPreview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(editorPreview.getByRole("status")).toHaveText("Ergebnis deiner Testantwort");
  await expect(editorPreview.getByRole("button", { name: "Beispielergebnisse" })).toBeFocused();
  await expect(editorPreview.getByText("1 Antwort · Mehrfachauswahl", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/new-poll-editor-mobile.png`, fullPage: true });
  await page.setViewportSize(desktopViewport);

  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await expect(search).toBeFocused();
  await search.fill("ungeeigneterSuchbegriff");
  await expect(picker.getByRole("status")).toHaveText("Keine passenden Folientypen.");
  await search.press("Enter");
  await expect(search).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.fill("Word Cloud");
  await search.press("ArrowDown");
  await expect(picker.getByRole("button", { name: "Wortwolke", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByLabel("Frage", { exact: true }).fill("Welches Wort beschreibt den Sprint?");
  await expect(page.getByRole("combobox", { name: "Begriffe pro Person", exact: true })).toHaveValue("3");
  await page.getByRole("button", { name: "Folientyp ändern", exact: true }).click();
  await picker.getByRole("button", { name: "Freitext", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Frage", exact: true })).toHaveValue("Welches Wort beschreibt den Sprint?");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await page.getByRole("combobox", { name: "Begriffe pro Person", exact: true }).selectOption("2");

  await editorPreview.getByRole("button", { name: "Teilnahme testen" }).click();
  await editorPreview.getByLabel("Begriff 1").fill("Teamgeist");
  await editorPreview.getByLabel("Begriff 2").fill("Tempo");
  await editorPreview.getByLabel("Begriff 2").press("Enter");
  await expect(editorPreview.getByRole("listitem").filter({ hasText: "teamgeist" })).toBeVisible();
  await expect(editorPreview.getByRole("listitem").filter({ hasText: "tempo" })).toBeVisible();
  await editorPreview.getByRole("button", { name: "Beispieldaten anzeigen" }).click();
  await expect(editorPreview.getByRole("listitem").filter({ hasText: "teamgeist" })).toHaveCount(0);
  await expect(editorPreview.getByRole("listitem").filter({ hasText: "austausch" })).toBeVisible();
  await expect(page).toHaveURL(/\/decks\/[a-f0-9-]{36}$/u);
  const deckPath = new URL(page.url()).pathname;
  expect(await (await page.request.get(`/api${deckPath}/sessions`)).json()).toEqual([]);

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const mobilePreview = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await expect(mobilePreview.getByLabel("Begriff 2")).toBeVisible();
  await mobilePreview.getByLabel("Begriff 1").fill("Fokus");
  await mobilePreview.getByLabel("Begriff 2").fill("Austausch");
  await mobilePreview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.getByRole("region", { name: "Beamer-Vorschau" }).locator(".word-cloud")).toContainText("austausch");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  await expect(page.getByText("Live", { exact: true })).toHaveCount(0);
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const guest = await guestContext.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const publicChoices = guest.getByRole("group", { name: "Wähle bis zu 2 Optionen" });
    await publicChoices.getByRole("checkbox", { name: "Zusammenarbeit" }).check();
    await publicChoices.getByRole("checkbox", { name: "Werkzeuge" }).check();
    await expect(publicChoices.getByRole("checkbox", { name: "Zeitplanung" })).toBeDisabled();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    const response = await (await page.request.get(`${room}/state?view=host`)).json();
    expect(response.results).toMatchObject({ total: 1, options: [1, 1, 0] });
    expect(response.resultsPrivate).toBe(true);
    expect((await page.request.post(`${room}/control`, { data: { action: "reveal", index: 0 } })).status()).toBe(409);
    const privateScreen = await (await page.request.get(`${room}/state?view=screen`)).json();
    expect(privateScreen.results).toBeUndefined();
    expect(privateScreen.code).toBeNull();
    expect((await guest.request.post(`${room}/answers`, { data: { index: 0, value: [1, 0] } })).status()).toBe(204);

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await guest.getByLabel("Begriff 1").fill("Fokus");
    await guest.getByLabel("Begriff 2").fill("Austausch");
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    const moderation = page.locator(".moderation");
    await expect(moderation.getByText("Austausch", { exact: true })).toBeVisible();
    await moderation.locator("article").filter({ hasText: "Austausch" })
      .getByRole("button", { name: "Antwort freigeben" }).click();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(page.getByRole("button", { name: "Ergebnisse ausblenden", exact: true })).toBeVisible();
    const screen = await (await page.request.get(`${room}/state?view=screen`)).json();
    expect(screen.results.words).toEqual([{ text: "austausch", count: 1 }]);
    expect(screen.moderation).toBeUndefined();
  } finally { await guestContext.close(); }
});

test("moves ranked options continuously on the projector as live votes change", async ({ page }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Rangfolge bei Abstimmungen",
    slides: [{ type: "choice", title: "Welche Idee zuerst?", options: ["Interview", "Skizze", "Test"], resultOrder: "votes" }],
    settings: { questions: "off", moderateQuestions: true, results: "live" },
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  const opened = await page.request.post(`/api/decks/${deck}/rooms`);
  expect(opened.ok()).toBe(true);
  const { id } = await opened.json();
  const room = `/api/live/${id}`;
  const { code } = await (await page.request.get(`${room}/state?view=host`)).json();
  expect((await page.request.post(`${room}/control`, { data: { action: "next", index: -1 } })).status()).toBe(204);
  const origin = new URL(page.url()).origin;
  const voters = await Promise.all(Array.from({ length: 4 }, () => request.newContext({ baseURL: origin })));
  const reduced = await page.context().newPage();
  try {
    await reduced.emulateMedia({ reducedMotion: "reduce" });
    await Promise.all([page.goto(`/screen/${id}`), reduced.goto(`/screen/${id}`)]);
    const chart = (screen: Page) => screen.getByRole("figure", { name: "Abstimmungsergebnisse · Balken" });
    const labels = (screen: Page) => chart(screen).locator(".choice-result-label");
    const testRow = chart(page).getByRole("listitem").filter({ hasText: "Test" });
    const displayedTop = () => testRow.evaluate((element) => element.getBoundingClientRect().top);
    await expect(labels(page)).toHaveText(["Interview", "Skizze", "Test"]);
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.evaluate(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const animation = animate.call(this, frames, options);
        if (typeof options === "object" && options.id === "choice-rank") {
          animation.pause();
          animation.currentTime = 0;
        }
        return animation;
      };
    });
    const vote = async (position: number, value: number) => {
      expect((await voters[position].post("/api/live/join", { data: { code } })).ok()).toBe(true);
      expect((await voters[position].post(`${room}/answers`, { data: { index: 0, value } })).status()).toBe(204);
    };
    await vote(0, 0);
    await vote(1, 2);
    await expect(chart(page).getByText("2 Antworten", { exact: true })).toBeVisible();
    const before = await displayedTop();
    await vote(2, 2);
    await expect(labels(page)).toHaveText(["Test", "Interview", "Skizze"]);
    await expect(labels(reduced)).toHaveText(["Test", "Interview", "Skizze"]);
    expect(Math.abs(await displayedTop() - before)).toBeLessThan(1.1);
    expect(await chart(reduced).evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
    const halfway = await testRow.evaluate((element) => {
      const animation = element.getAnimations().find(({ id }) => id === "choice-rank");
      if (!animation) throw new Error("Expected a rank movement on the option");
      animation.currentTime = 120;
      return element.getBoundingClientRect().top;
    });
    expect(halfway).toBeLessThan(before - 5);
    await vote(3, 0);
    await expect(labels(page)).toHaveText(["Interview", "Test", "Skizze"]);
    expect(Math.abs(await displayedTop() - halfway)).toBeLessThan(1.1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => testRow.evaluate((element) => element.getAnimations().some(({ id }) => id === "choice-rank"))).toBe(false);
    await expect(testRow).toHaveCSS("transform", "none");
    await expect(chart(page).getByText("4 Antworten", { exact: true })).toBeVisible();
  } finally { await Promise.all([reduced.close(), ...voters.map((voter) => voter.dispose())]); }
});

test("previews and updates choice chart settings in a live session without editing the presentation", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Auswertung der Ideen");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Ideen sollen wir vertiefen?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Idee A");
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill("Idee B");
  await page.getByRole("button", { name: "Option hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Option 3", exact: true }).fill("Idee C");
  await page.getByRole("combobox", { name: "Antworten pro Person", exact: true }).selectOption("2");
  const styles = page.getByRole("group", { name: "Diagramm", exact: true });
  const values = page.getByRole("combobox", { name: "Ergebniswerte", exact: true });
  const chart = (kind: string) => page.getByRole("figure", { name: `Abstimmungsergebnisse · ${kind}` });
  await page.getByText("Beispielergebnisse", { exact: true }).click();
  await expect(chart("Balken").getByText("2 · 17 %", { exact: true })).toBeVisible();
  for (const kind of ["Säulen", "Kreis", "Punkte", "Ring"]) {
    await styles.getByRole("button", { name: kind, exact: true }).click();
    await expect(chart(kind)).toBeVisible();
    if (process.env.TEST_ARTIFACTS && (kind === "Säulen" || kind === "Punkte")) {
      await chart(kind).screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-chart-${kind === "Säulen" ? "columns" : "dots"}.png` });
    }
  }
  await values.selectOption("count");
  await expect(chart("Ring").getByText("2", { exact: true })).toBeVisible();
  await expect(chart("Ring").getByText("17 %", { exact: true })).toHaveCount(0);
  await values.selectOption("percent");
  await expect(chart("Ring").getByText("17 %", { exact: true })).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-chart-editor.png`, fullPage: true });
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  const deckPath = new URL(page.url()).pathname;
  expect(deckPath).not.toBe("/decks/new");
  const saved = await (await page.request.get(`/api${deckPath}`)).json();
  expect(saved.slides[0]).toMatchObject({ chart: "donut", valueLabels: "percent", maxSelections: 2 });
  await page.reload();
  await expect(styles.getByRole("button", { name: "Ring", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(values).toHaveValue("percent");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await page.getByRole("checkbox", { name: "Beispielantworten" }).check();
  await expect(chart("Ring").getByText("33 %", { exact: true })).toBeVisible();
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("group", { name: "Vorschauansicht" }).getByRole("button", { name: "Beamer" }).click();
  await expect(chart("Ring")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-chart-mobile.png`, fullPage: true });
  await page.setViewportSize(size);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const roomPath = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const guests = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [alice, bob] = await Promise.all(guests.map((context) => context.newPage()));
    await Promise.all([join(alice, code), join(bob, code)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await alice.getByRole("checkbox", { name: "Idee A" }).check();
    await alice.getByRole("checkbox", { name: "Idee C" }).check();
    await bob.getByRole("checkbox", { name: "Idee C" }).check();
    await Promise.all([alice, bob].map((guest) => guest.getByRole("button", { name: "Antwort senden" }).click()));
    await expect(alice.getByText("Antwort gespeichert")).toBeVisible();
    await expect(bob.getByText("Antwort gespeichert")).toBeVisible();
    const projectorChart = screen.getByRole("figure", { name: "Abstimmungsergebnisse · Ring" });
    await expect(projectorChart).toHaveCount(0);
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(projectorChart.getByText("2 Antworten · 3 Stimmen · Anteile nach Stimmen", { exact: true })).toBeVisible();
    const row = (label: string) => projectorChart.getByRole("listitem").filter({ hasText: label });
    await expect(row("Idee A")).toContainText("33 %");
    await expect(row("Idee B")).toContainText("0 %");
    await expect(row("Idee C")).toContainText("67 %");
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-chart-projector.png` });
    const current = await (await screen.request.get(`${roomPath}/state?view=screen`)).json();
    expect(current).toMatchObject({ slide: { chart: "donut", valueLabels: "percent" }, results: { total: 2, options: [1, 0, 2] } });

    const update = await page.request.put(`/api${deckPath}`, { data: {
      expectedUpdatedAt: saved.updatedAt, title: saved.title, slides: [{ ...saved.slides[0], chart: "columns" }],
    } });
    expect(update.ok()).toBe(true);
    const frozen = await (await screen.request.get(`${roomPath}/state?view=screen`)).json();
    expect(frozen.slide.chart).toBe("donut");
    await expect(projectorChart).toBeVisible();

    const change = { action: "set-choice-results", index: 0, choiceResults: { chart: "bars" } };
    expect((await alice.request.post(`${roomPath}/control`, { data: change })).status()).toBe(401);
    expect((await page.request.post(`${roomPath}/control`, { data: { ...change, choiceResults: {} } })).status()).toBe(400);
    await page.getByText("Diagramm und Werte", { exact: true }).click();
    const liveSettings = page.locator(".choice-live-settings");
    const bars = screen.getByRole("figure", { name: "Abstimmungsergebnisse · Balken" });
    await liveSettings.getByRole("button", { name: "Balken", exact: true }).click();
    await expect(bars).toBeVisible();
    await expect(bars.getByRole("listitem").filter({ hasText: "Idee C" })).toContainText("100 %");
    await liveSettings.getByRole("combobox", { name: "Ergebniswerte", exact: true }).selectOption("count");
    await expect(bars.getByRole("listitem").filter({ hasText: "Idee C" }).getByText("2", { exact: true })).toBeVisible();
    await liveSettings.getByRole("combobox", { name: "Reihenfolge der Ergebnisse", exact: true }).selectOption("votes");
    await expect(bars.getByRole("listitem").first()).toContainText("Idee C");
    await expect(bars.getByRole("listitem").last()).toContainText("Idee B");
    expect((await (await screen.request.get(`${roomPath}/state?view=screen`)).json()).results.options).toEqual([1, 0, 2]);
    const original = (await (await page.request.get(`/api${deckPath}`)).json()).slides[0];
    expect(original).toMatchObject({ chart: "columns", valueLabels: "percent" });
    expect(original.resultOrder).toBeUndefined();
    await expect(screen.getByText("Diagramm und Werte", { exact: true })).toHaveCount(0);
    if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-chart-host-controls.png` });

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    await page.getByRole("link", { name: "Druckansicht", exact: true }).click();
    const printed = page.getByRole("figure", { name: "Abstimmungsergebnisse · Balken" });
    await expect(printed.getByRole("listitem").first()).toContainText("Idee C");
    await expect(printed.getByRole("listitem").first().getByText("2", { exact: true })).toBeVisible();
  } finally { await Promise.all(guests.map((context) => context.close())); }
});

test("pastes and presents a poll with thirty options, including votes for the last option", async ({ page, browser }) => {
  const options = Array.from({ length: 30 }, (_, index) => `Thema ${String(index + 1).padStart(2, "0")}`);
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Mehrfachauswahl", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Themensammlung");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Themen interessieren euch?");
  const paste = (lines: string[]) => page.getByRole("textbox", { name: "Option 1", exact: true }).evaluate((input, lines) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", lines.join("\n"));
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, lines);
  await paste([...options, "Eine Option zu viel"]);
  await expect(page.getByRole("alert")).toHaveText("Bis zu 30 Optionen mit je 100 Zeichen sind möglich.");
  await paste(options);
  const last = page.getByRole("textbox", { name: "Option 30", exact: true });
  await expect(last).toBeFocused();
  await expect(last).toHaveValue("Thema 30");
  await expect(page.getByRole("button", { name: "Option hinzufügen", exact: true })).toBeDisabled();
  const limit = page.getByRole("combobox", { name: "Antworten pro Person", exact: true });
  await limit.selectOption("30");
  await page.getByRole("checkbox", { name: "Richtige Antworten markieren", exact: true }).check();
  await page.getByRole("checkbox", { name: "Option 30 ist richtig", exact: true }).check();
  await page.getByLabel("Farbe für Option 30", { exact: true }).fill("#0f766e");
  await page.getByRole("button", { name: "Säulen", exact: true }).click();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(limit).toHaveValue("30");
  await expect(last).toHaveValue("Thema 30");
  await expect(page.getByLabel("Farbe für Option 30", { exact: true })).toHaveValue("#0f766e");
  await expect(page.getByRole("checkbox", { name: "Option 30 ist richtig", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = new URL(page.url()).pathname.split("/").at(-1);
  const api = `/api/live/${room}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screen = await page.context().newPage();
  await screen.setViewportSize({ width: 1280, height: 720 });
  await screen.goto(`/screen/${room}`);
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const guest = await mobile.newPage();
    await guest.goto(`${new URL(page.url()).origin}/join/${code}`);
    await guest.getByLabel("Raumcode").press("Enter");
    await expect(guest.getByText("Du bist im Warteraum.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const ballots = guest.getByRole("checkbox", { name: /^Thema \d{2}$/u });
    await expect(ballots).toHaveCount(30);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect((await guest.request.post(`${api}/answers`, { data: { index: 0, value: [30] } })).status()).toBe(400);
    for (const ballot of await ballots.all()) await ballot.check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    const chart = screen.getByRole("figure", { name: "Abstimmungsergebnisse · Säulen" });
    await expect(chart.getByRole("listitem")).toHaveCount(30);
    await expect(chart.getByRole("listitem").last()).toContainText("1 · 100 %");
    const columns = chart.getByRole("list", { name: "Antwortoptionen" });
    expect(await columns.evaluate((list) => list.scrollWidth)).toBe(await columns.evaluate((list) => list.clientWidth));
    const lastColumn = (await chart.getByRole("listitem").last().boundingBox())!;
    expect(lastColumn.y + lastColumn.height).toBeLessThanOrEqual(720);
    const state = await (await screen.request.get(`${api}/state?view=screen`)).json();
    expect(state.results).toMatchObject({ total: 1, options: options.map(() => 1) });
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/long-choice-projector.png` });
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    const csv = await page.request.get(`${api}/results.csv`);
    expect(csv.ok()).toBe(true);
    expect(await csv.text()).toContain('"Thema 30";"Freigegeben";"1"');
  } finally { await mobile.close(); }
});

test("keeps poll images with their options and serves them in the editor, results and active room", async ({ page, browser }) => {
  const graphic = (background: string) => sharp({ create: { width: 420, height: 240, channels: 3, background } }).png().toBuffer();
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Bildauswahl");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welches Motiv passt?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Nord");
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill("Süd");
  await page.getByRole("button", { name: "Option hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Option 3", exact: true }).fill("Keines der Motive");
  await page.getByRole("checkbox", { name: "Richtige Antworten markieren" }).check();
  await page.getByRole("checkbox", { name: "Option 1 ist richtig" }).check();
  const photoPanel = (option: number) => page.getByRole("region", { name: `Bild für Option ${option} bearbeiten` });
  const openPhoto = async (option: number) => {
    const name = `Aktionen für Option ${option}`;
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("group", { name, exact: true }).getByRole("button", { name: /Bild (hinzufügen|bearbeiten)/ }).click();
  };
  const attach = async (option: number, color: string) => {
    await openPhoto(option);
    await photoPanel(option).locator("input[type=file]").setInputFiles({
      name: "motiv.png", mimeType: "image/png", buffer: await graphic(color),
    });
    await expect(photoPanel(option).getByLabel("Bildbeschreibung")).toBeVisible();
  };
  await attach(1, "#2762be");
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Beschreibe das Bild für Option 1.");
  await photoPanel(1).getByLabel("Bildbeschreibung").fill("Blaues Motiv");
  await attach(2, "#c16142");
  await photoPanel(2).getByLabel("Bildbeschreibung").fill("Kupferfarbenes Motiv");
  const optionRows = page.getByRole("group", { name: "Antwortoptionen", exact: true }).locator(".canvas-option");
  await optionRows.first().locator(".option-grip").dragTo(optionRows.nth(2));
  await expect(page.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Süd");
  await expect(page.getByRole("textbox", { name: "Option 2", exact: true })).toHaveValue("Keines der Motive");
  await expect(page.getByRole("textbox", { name: "Option 3", exact: true })).toBeFocused();
  await expect(page.getByRole("checkbox", { name: "Option 3 ist richtig" })).toBeChecked();
  await openPhoto(3);
  await expect(photoPanel(3).getByRole("img", { name: "Blaues Motiv" })).toBeVisible();
  await page.getByLabel("Farbe für Option 3", { exact: true }).fill("#0f766e");
  const listButton = page.getByRole("button", { name: "Antwortoptionen als Liste bearbeiten" });
  const listDialog = page.getByRole("dialog", { name: "Antwortoptionen bearbeiten" });
  const listText = listDialog.getByRole("textbox", { name: "Antwortoptionen, eine pro Zeile" });
  const applyList = listDialog.getByRole("button", { name: "Optionen übernehmen" });
  await listButton.click();
  await expect(listText).toBeFocused();
  await expect(listText).toHaveValue("Süd\nKeines der Motive\nNord");
  await listText.fill("Nur eine Option");
  await expect(applyList).toBeDisabled();
  await listText.fill("Keines der Motive\nNord");
  await expect(listDialog.getByText(/Bei geänderten oder entfernten Optionen/u)).toBeVisible();
  await listText.press("Escape");
  await expect(listDialog).toBeHidden();
  await expect(listButton).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Süd");
  await listButton.click();
  await listText.fill("Nord\n\nKeines der Motive\n  West  \nSüd");
  await applyList.click();
  await expect(listButton).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Nord");
  await expect(page.getByRole("checkbox", { name: "Option 1 ist richtig" })).toBeChecked();
  await expect(page.getByLabel("Farbe für Option 1", { exact: true })).toHaveValue("#0f766e");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Süd");
  await page.getByRole("button", { name: "Wiederholen", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Nord");
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-images-editor.png`, fullPage: true });

  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await page.getByRole("textbox", { name: "Folientitel", exact: true }).fill("Nächster Abschnitt");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  const path = new URL(page.url()).pathname;
  const saved = await (await page.request.get(`/api${path}`)).json();
  const [north, south] = saved.slides[0].optionImages;
  expect(saved.slides[0].options).toEqual(["Nord", "Keines der Motive", "West", "Süd"]);
  expect(saved.slides[0].correctOptions).toEqual([0]);
  expect(saved.slides[0].optionColors).toEqual([{ option: 0, color: "#0f766e" }]);
  expect([north, south]).toMatchObject([
    { option: 0, imageAlt: "Blaues Motiv" }, { option: 3, imageAlt: "Kupferfarbenes Motiv" },
  ]);
  const outsider = await browser.newContext();
  try {
    const other = await outsider.newPage();
    await newHost(other);
    expect((await other.request.post("/api/decks", { data: { title: "Test", slides: [saved.slides[0]] } })).status()).toBe(400);
  } finally { await outsider.close(); }

  async function triggerStorageCleanup(color: string) {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try {
      await pool.query("UPDATE images SET created_at = now() - interval '25 hours' WHERE id = $1", [north.imageId]);
    } finally { await pool.end(); }
    const upload = await page.request.post("/api/images", {
      data: await graphic(color), headers: { "Content-Type": "application/octet-stream" },
    });
    expect(upload.status()).toBe(201);
  }
  await triggerStorageCleanup("#6b3b83");
  expect((await page.request.get(`/api/images/${north.imageId}`)).status()).toBe(200);
  await page.getByRole("region", { name: "Folien", exact: true }).getByRole("button", { name: "1 Welches Motiv passt?" }).click();
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  for (const region of ["Beamer-Vorschau", "Teilnahme-Vorschau"]) {
    await expect(page.getByRole("region", { name: region }).getByRole("img", { name: "Blaues Motiv" })).toBeVisible();
  }
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const code = await page.locator(".room-pill strong").innerText();
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const guest = await phone.newPage();
    await join(guest, code);
    const liveImage = `${room}/images/${north.imageId}`;
    expect((await guest.request.get(liveImage)).status()).toBe(404);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const imageOnPhone = guest.getByRole("img", { name: "Blaues Motiv" });
    await expect.poll(() => imageOnPhone.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(420);
    await expect(screen.getByRole("list", { name: "Antwortoptionen", exact: true }).getByRole("img", { name: "Blaues Motiv" })).toBeVisible();
    const payload = { data: { title: saved.title, slides: [{ ...saved.slides[0], optionImages: undefined }, saved.slides[1]], expectedUpdatedAt: saved.updatedAt } };
    expect((await page.request.put(`/api${path}`, payload)).status()).toBe(200);
    await triggerStorageCleanup("#588c31");
    expect((await guest.request.get(liveImage)).headers()["content-type"]).toContain("image/webp");
    expect((await guest.request.get(`/api/images/${north.imageId}`)).status()).toBe(401);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await guest.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-images-guest.png`, fullPage: true });
    await guest.getByRole("radio", { name: /Nord/ }).check();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    const chart = screen.getByRole("figure", { name: "Abstimmungsergebnisse · Balken" });
    await expect(chart.getByRole("img", { name: "Blaues Motiv" })).toBeVisible();
    await expect(chart.getByText("1 · 100 %", { exact: true })).toBeVisible();
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/choice-images-projector.png` });
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Nächster Abschnitt" })).toBeVisible();
    expect((await guest.request.get(liveImage)).status()).toBe(404);
  } finally { await phone.close(); }
});

test("adds a picture to a question and keeps it through editing, presenting and sharing", async ({ page, browser }) => {
  await newHost(page);
  const firstTitle = "Was fällt euch auf dem Foto auf?";
  const secondTitle = "Welche Begriffe passen zur Szene?";
  const firstDescription = "Blick auf eine Felswand am Ufer";
  const secondDescription = "Eine Bank unter gelben Bäumen";
  const makeImage = (color: string) => sharp({ create: { width: 420, height: 240, channels: 3, background: color } }).png().toBuffer();
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Fragen mit Bild");
  await page.getByLabel("Frage", { exact: true }).fill(firstTitle);
  await page.getByLabel("Option 1", { exact: true }).fill("Die Form");
  await page.getByLabel("Option 2", { exact: true }).fill("Das Licht");
  const pictureFields = page.locator(".prompt-image-editor");
  const describe = pictureFields.getByRole("textbox", { name: "Bildbeschreibung" });
  const position = pictureFields.getByRole("combobox", { name: "Bildposition" });
  const upload = async (name: string, color: string) => {
    await pictureFields.locator("input[type=file]").setInputFiles({ name, mimeType: "image/png", buffer: await makeImage(color) });
    await expect(pictureFields.getByRole("button", { name: "Bild ersetzen" })).toBeVisible();
  };
  await page.getByText("Bild zur Frage", { exact: true }).click();
  await upload("ufer.png", "#a9c5d6");
  await page.getByText("Bild zur Frage", { exact: true }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Beschreibe kurz, was auf dem Bild zu sehen ist.");
  await expect(describe).toBeFocused();
  await describe.fill(firstDescription);
  await expect(position).toHaveValue("side");
  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(inline.getByRole("img", { name: firstDescription })).toBeVisible();

  await page.getByRole("button", { name: "Folie duplizieren", exact: true }).click();
  await page.getByRole("button", { name: "Folientyp ändern", exact: true }).click();
  await page.getByRole("region", { name: "Folientyp auswählen" }).getByRole("button", { name: "Wortwolke", exact: true }).click();
  await expect(describe).toHaveValue(firstDescription);
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill(secondTitle);
  await upload("park.png", "#d9b463");
  await expect(describe).toHaveValue("");
  await describe.fill(secondDescription);
  await position.selectOption("below");
  await pictureFields.getByRole("button", { name: "Bild entfernen" }).click();
  await expect(describe).toHaveCount(0);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(describe).toHaveValue(secondDescription);
  await expect(position).toHaveValue("below");

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const projector = page.getByRole("region", { name: "Beamer-Vorschau" });
  const participant = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await expect(projector.getByRole("img", { name: secondDescription })).toBeVisible();
  const slideSelect = page.getByRole("combobox", { name: "Folie", exact: true });
  await slideSelect.selectOption("0");
  await expect(projector.getByRole("img", { name: firstDescription })).toBeVisible();
  await expect(participant.getByRole("img", { name: firstDescription })).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();
  const deckApi = `/api${new URL(page.url()).pathname}`;
  const saved = await (await page.request.get(deckApi)).json();
  const ids = saved.slides.map(({ promptImage }: { promptImage: { imageId: string } }) => promptImage.imageId) as string[];
  expect(new Set(ids).size).toBe(2);
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const screen = await page.context().newPage();
  try {
    const guest = await phone.newPage();
    await join(guest, code);
    await screen.goto(`/screen/${id}`);
    const guestImage = (index: number) => `${room}/images/${ids[index]}`;
    expect((await guest.request.get(guestImage(0))).status()).toBe(404);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(screen.getByRole("img", { name: firstDescription })).toBeVisible();
    const mobileImage = guest.getByRole("img", { name: firstDescription });
    expect(await mobileImage.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBe(420);
    const columns = (target: Page) => target.locator(".question-with-picture")
      .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length);
    expect(await columns(guest)).toBe(1);
    expect(await columns(screen)).toBe(2);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const pictureBounds = (await mobileImage.boundingBox())!;
    const optionsBounds = (await guest.getByRole("group", { name: "Wähle deine Antwort" }).boundingBox())!;
    expect(optionsBounds.y - pictureBounds.y - pictureBounds.height).toBeGreaterThanOrEqual(12);
    expect((await guest.request.get(`/api/images/${ids[0]}`)).status()).toBe(401);
    expect((await guest.request.get(guestImage(1))).status()).toBe(404);
    if (process.env.TEST_ARTIFACTS) await guest.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-question-image-mobile.png` });
    await guest.getByRole("radio", { name: "Die Form" }).check();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-question-image.png` });

    const detached = await page.request.put(deckApi, { data: { title: saved.title, expectedUpdatedAt: saved.updatedAt,
      slides: saved.slides.map(({ promptImage, ...slide }: { promptImage?: object }) => slide) } });
    expect(detached.ok()).toBe(true);
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try { await pool.query("UPDATE images SET created_at = now() - interval '25 hours' WHERE id = ANY($1)", [ids]); }
    finally { await pool.end(); }
    const cleanup = await page.request.post("/api/images", {
      headers: { "content-type": "application/octet-stream" }, data: await makeImage("#592924"),
    });
    expect(cleanup.status()).toBe(201);
    expect((await guest.request.get(guestImage(0))).status()).toBe(200);
    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect(guest.getByRole("img", { name: secondDescription })).toBeVisible();
    await expect(screen.getByRole("img", { name: secondDescription })).toBeVisible();
    expect(await columns(screen)).toBe(1);
    expect((await guest.request.get(guestImage(0))).status()).toBe(404);
    expect((await guest.request.get(guestImage(1))).status()).toBe(200);

    page.once("dialog", async (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    const share = await page.request.put(`${room}/result-share`, { data: { indices: [0] } });
    expect(share.ok()).toBe(true);
    const { link } = await share.json();
    await guest.goto(`/results/${id}#${link.token}`);
    await expect(guest.getByRole("img", { name: firstDescription })).toBeVisible();
    expect((await guest.request.get(`/api/results/${id}/images/${ids[1]}`)).status()).toBe(404);
    await guest.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await expect(guest.getByRole("img", { name: firstDescription })).toBeVisible();
    await newHost(guest);
    const foreign = await guest.request.post("/api/decks", { data: { title: "Fremdes Bild", slides: [{
      type: "cloud", title: "Fremde Grafik", promptImage: { imageId: ids[0], imageAlt: firstDescription },
    }] } });
    expect(foreign.status()).toBe(400);
  } finally { await Promise.all([screen.close(), phone.close()]); }
});

test("reveals correct poll options independently of results and remembers them across slide changes", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Wissen im Workshop");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Maßnahmen sparen Energie?");
  const firstOption = page.getByRole("textbox", { name: "Option 1", exact: true });
  const paste = (lines: string) => firstOption.evaluate((element, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, lines);
  await paste("Licht ausschalten\nFenster im Winter offen lassen\nHeizung nachts absenken");
  await page.getByRole("combobox", { name: "Antworten pro Person", exact: true }).selectOption("2");
  await page.getByRole("checkbox", { name: "Richtige Antworten markieren" }).check();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Markiere mindestens eine richtige Option");
  const correct = (position: number) => page.getByRole("checkbox", { name: `Option ${position} ist richtig`, exact: true });
  await correct(1).check();
  await correct(3).check();
  const optionActions = page.getByRole("button", { name: "Aktionen für Option 3", exact: true });
  await optionActions.press("Enter");
  await page.getByRole("button", { name: "Option 3 nach oben" }).press("Escape");
  await expect(optionActions).toBeFocused();
  await expect(optionActions).toHaveAttribute("aria-expanded", "false");
  await optionActions.press("Enter");
  await page.getByRole("button", { name: "Option 3 nach oben" }).click();
  await expect(correct(2)).toBeChecked();
  await expect(correct(3)).not.toBeChecked();
  await paste("Licht ausschalten\nZusätzliche Beleuchtung einschalten");
  await expect(correct(2)).not.toBeChecked();
  await expect(correct(3)).toBeChecked();
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Aktionen für Option 2", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.locator(".canvas-options").screenshot({ path: `${process.env.TEST_ARTIFACTS}/poll-option-actions-mobile.png` });
  await page.getByRole("button", { name: "Option 2 löschen" }).click();
  await expect(correct(2)).toBeChecked();
  await expect(page.getByRole("textbox", { name: "Option 2", exact: true })).toHaveValue("Heizung nachts absenken");
  await page.setViewportSize(desktopViewport);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/poll-solution-editor.png`, fullPage: true });

  const resultsPolicy = page.getByRole("combobox", { name: "Ergebnisse auf dieser Folie", exact: true });
  await resultsPolicy.selectOption("live");
  await page.getByRole("button", { name: "Folie duplizieren" }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Vorschläge würdet ihr ausprobieren?");
  await resultsPolicy.selectOption("private");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  const deckPath = new URL(page.url()).pathname;
  const stored = await (await page.request.get(`/api${deckPath}`)).json();
  expect(stored.slides.map(({ correctOptions }: { correctOptions: number[] }) => correctOptions)).toEqual([[0, 1], [0, 1]]);
  for (const invalid of [[0, 0], [3]]) {
    expect((await page.request.post("/api/decks", { data: { title: "Test", slides: [{ ...stored.slides[0], correctOptions: invalid }] } })).status()).toBe(400);
  }

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const preview = page.getByRole("region", { name: "Beamer-Vorschau" });
  await expect(preview.getByRole("region", { name: "Auflösung" })).toHaveCount(0);
  await page.getByRole("button", { name: "Richtige Antworten zeigen" }).click();
  await expect(preview.getByRole("region", { name: "Auflösung" })).toContainText("Heizung nachts absenken");
  await expect(preview.getByRole("figure")).toHaveCount(0);
  const previewGuest = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await expect(previewGuest.getByRole("region", { name: "Auflösung" })).toContainText("Heizung nachts absenken");
  await page.getByRole("button", { name: "Richtige Antworten ausblenden" }).click();
  await expect(previewGuest.getByText("Die Abstimmung ist geschlossen.")).toBeVisible();
  await expect(previewGuest.getByRole("region", { name: "Auflösung" })).toHaveCount(0);
  await page.getByRole("button", { name: "Abstimmung öffnen", exact: true }).click();
  await expect(previewGuest.getByRole("checkbox", { name: "Licht ausschalten" })).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const controls = page.getByRole("region", { name: "Präsentation steuern" });
  const contexts = await Promise.all([browser.newContext(), browser.newContext({ viewport: { width: 390, height: 844 } })]);
  try {
    const [alice, bob] = await Promise.all(contexts.map((context) => context.newPage()));
    await Promise.all([join(alice, code), join(bob, code)]);
    await controls.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await alice.getByRole("checkbox", { name: "Fenster im Winter offen lassen" }).check();
    await alice.getByRole("button", { name: "Antwort senden" }).click();
    const chart = screen.getByRole("figure", { name: "Abstimmungsergebnisse · Balken" });
    await expect(chart.getByText("1 Antwort · Mehrfachauswahl", { exact: true })).toBeVisible();
    await expect(chart.locator(".choice-option-correct")).toHaveCount(0);
    const publicScreen = await (await screen.request.get(`${room}/state?view=screen`)).json();
    const publicGuest = await (await bob.request.get(`${room}/state`)).json();
    expect(publicScreen.revealed).toBe(true);
    expect(publicScreen.slide).not.toHaveProperty("correctOptions");
    expect(publicGuest.slide).not.toHaveProperty("correctOptions");

    await controls.getByRole("button", { name: "Richtige Antworten zeigen" }).click();
    const marked = chart.locator(".choice-option-correct");
    await expect(marked).toHaveCount(2);
    await expect(marked.first()).toContainText("Licht ausschalten");
    await expect(marked.last()).toContainText("Heizung nachts absenken");
    await expect(alice.getByRole("region", { name: "Auflösung" })).toContainText("Licht ausschalten");
    await expect(bob.getByRole("region", { name: "Auflösung" })).toContainText("Heizung nachts absenken");
    expect((await bob.request.post(`${room}/answers`, { data: { index: 0, value: [0] } })).status()).toBe(409);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/poll-solution-projector.png` });

    await controls.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Welche Vorschläge würdet ihr ausprobieren?" })).toBeVisible();
    const privateBefore = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(privateBefore.slide).not.toHaveProperty("correctOptions");
    expect(privateBefore).not.toHaveProperty("results");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Enter");
    await expect(screen.getByRole("region", { name: "Auflösung" })).toContainText("Licht ausschalten");
    const privateAfter = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(privateAfter).toMatchObject({ choiceSolutionRevealed: true, slide: { correctOptions: [0, 1] } });
    expect(privateAfter).not.toHaveProperty("results");
    await page.reload();
    await controls.getByRole("button", { name: "Richtige Antworten ausblenden" }).click();
    await expect(screen.getByRole("region", { name: "Auflösung" })).toHaveCount(0);
    await expect(bob.getByText("Die Abstimmung ist geschlossen.")).toBeVisible();

    await controls.getByRole("button", { name: "Vorherige Folie" }).click();
    await expect(marked).toHaveCount(2);
    await controls.getByRole("button", { name: "Abstimmung öffnen", exact: true }).click();
    await expect(marked).toHaveCount(0);
    await expect(bob.getByRole("checkbox", { name: "Licht ausschalten" })).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).slide).not.toHaveProperty("correctOptions");
    page.once("dialog", (dialog) => void dialog.accept());
    await controls.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).leaderboard).toBeUndefined();
  } finally { await Promise.all(contexts.map((context) => context.close())); }
});

test("starts from editable presentation and slide templates without duplicating a retried copy", async ({ page }) => {
  for (const { deck } of presentationTemplates) expect(deckSchema.safeParse(deck).success).toBe(true);
  for (const { slide } of slideTemplates) expect(slideSchema.safeParse(slide).success).toBe(true);
  await newHost(page);
  await page.getByRole("link", { name: "Vorlagen", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Präsentationsvorlagen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Vorlagen", exact: true })).toHaveAttribute("aria-current", "page");
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/presentation-templates.png` });
  const workshop = page.getByRole("article", { name: "Workshop-Einstieg" });
  await expect(workshop.getByRole("listitem")).toHaveCount(3);
  const useTemplate = workshop.getByRole("button", { name: "Vorlage verwenden" });
  let createdId = "";
  await page.route(/\/api\/decks$/, async (route) => {
    const saved = await route.fetch();
    expect(saved.status()).toBe(201);
    createdId = (await saved.json()).id;
    await route.abort();
  }, { times: 1 });
  await useTemplate.click();
  await expect(page.getByRole("alert")).toContainText("Versuche es erneut");
  const retry = page.waitForResponse((response) => response.url().endsWith("/api/decks") && response.request().method() === "POST");
  await useTemplate.click();
  expect((await retry).status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`/decks/${createdId}$`));
  await expect(page.getByLabel("Titel der Präsentation")).toHaveValue("Workshop-Einstieg");
  const copies = await (await page.request.get("/api/decks")).json();
  expect(copies).toHaveLength(1);
  expect(copies[0]).toMatchObject({ title: "Workshop-Einstieg", ready: true, slideCount: 3 });
  await expect(page.getByRole("textbox", { name: "Frage", exact: true })).toHaveValue("Mit welchen Begriffen startet ihr heute?");

  await page.setViewportSize({ width: 390, height: 844 });
  const picker = page.getByRole("region", { name: "Folientyp auswählen" });
  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await expect(picker.getByRole("searchbox", { name: "Folientyp suchen" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Folientypen" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Vorlagen", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker.getByRole("list", { name: "Folienvorlagen" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-templates-mobile.png`, fullPage: true });
  const templateSearch = picker.getByRole("searchbox", { name: "Folienvorlage suchen" });
  await templateSearch.fill("Themenauswahl");
  await expect(picker.getByRole("list", { name: "Folienvorlagen" }).getByRole("button")).toHaveCount(1);
  await templateSearch.press("Enter");
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  await expect(question).toBeFocused();
  await expect(question).toHaveValue("Welche Themen sollen heute im Mittelpunkt stehen?");
  await expect(page.getByRole("combobox", { name: "Antworten pro Person", exact: true })).toHaveValue("2");
  await question.fill("Welche Beispiele brauchen wir?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Berechnungen");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  const saved = await (await page.request.get(`/api/decks/${createdId}`)).json();
  expect(saved.slides).toHaveLength(4);
  expect(saved.slides[1]).toMatchObject({ type: "choice", title: "Welche Beispiele brauchen wir?", options: ["Berechnungen", "Praxisbeispiele", "Offene Fragen"] });
  expect(saved.slides[2]).toMatchObject({ title: "Welche Themen sollen heute im Mittelpunkt stehen?", options: ["Grundlagen", "Praxisbeispiele", "Offene Fragen"] });

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const participant = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await participant.getByRole("checkbox", { name: "Berechnungen" }).check();
  await participant.getByRole("button", { name: "Antwort senden" }).click();
  await expect(participant.getByText("Antwort gespeichert")).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Folientyp ändern" }).click();
  await expect(picker.getByRole("button", { name: "Vorlagen", exact: true })).toHaveCount(0);

  await page.getByRole("link", { name: "Präsentationen", exact: true }).click();
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await picker.getByRole("button", { name: "Vorlagen", exact: true }).click();
  await picker.getByRole("button", { name: "Stimmungsbild" }).click();
  await expect(question).toHaveValue("Mit welchen Begriffen startet ihr heute?");
  await expect(page.getByRole("combobox", { name: "Begriffe pro Person" })).toHaveValue("3");
  await expect(page.getByText("Entwurf gespeichert", { exact: true })).toBeVisible();
});

test("imports selected PDF pages as ordered picture slides while preserving concurrent editor changes", async ({ page, browser, browserName }) => {
  const printer = browserName === "chromium" ? browser : await chromium.launch();
  const printPage = await printer.newPage();
  let bytes: Buffer;
  try {
    await printPage.setContent(`<style>@page { size: 720px 405px; margin: 0; }
      body { margin: 0; font: 20px sans-serif; } article { padding: 45px; }
      article:not(:last-child) { break-after: page; }</style>${Array.from({ length: 11 }, (_, i) =>
      `<article><h1>Seiteninhalt ${i + 1}</h1><p>Unterlagen für den Workshop</p></article>`).join("")}`);
    bytes = await printPage.pdf({ preferCSSPageSize: true });
  } finally {
    await printPage.close();
    if (printer !== browser) await printer.close();
  }

  await newHost(page);
  const created = await page.request.post("/api/decks", { data: { title: "Workshop vor dem Import",
    slides: [{ type: "choice", title: "Welche Richtung?", options: ["A", "B"] }] } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  await page.goto(`/decks/${id}`);
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "PDF importieren" }).click();
  const importer = page.getByRole("region", { name: "PDF-Folien übernehmen" });
  const input = importer.getByLabel("PDF-Datei", { exact: true });
  await input.setInputFiles({ name: "kaputt.pdf", mimeType: "application/pdf", buffer: Buffer.from("keine PDF") });
  await expect(importer.getByRole("alert")).toHaveText("Öffne eine gültige PDF-Datei.");
  await input.setInputFiles({ name: "Workshop-Unterlagen.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(importer.getByText("Workshop-Unterlagen · 11 Seiten")).toBeVisible();
  const range = importer.getByLabel("Seiten für den Import");
  await range.fill("12");
  await expect(importer.getByRole("alert")).toHaveText("Wähle Seiten zwischen 1 und 11.");
  await expect(importer.getByRole("button", { name: "Bildfolien übernehmen" })).toBeDisabled();
  await range.fill("11, 1–8");
  await importer.getByRole("button", { name: "Nächste PDF-Seite" }).click();
  const thumbnail = importer.getByRole("img", { name: "Vorschau der PDF-Seite 2" });
  await expect.poll(() => thumbnail.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBe(500);
  if (process.env.TEST_ARTIFACTS) await importer.screenshot({ path: `${process.env.TEST_ARTIFACTS}/pdf-import-picker.png` });

  let releaseBatch!: () => void;
  let startBatch!: () => void;
  let batches = 0;
  const blocked = new Promise<void>((resolve) => { startBatch = resolve; });
  const resume = new Promise<void>((resolve) => { releaseBatch = resolve; });
  await page.route("**/api/images/batch", async (route) => {
    const request = route.request();
    expect(request.headers()["content-type"]).toMatch(/^multipart\/form-data/u);
    if (browserName === "chromium") {
      expect(request.postDataBuffer()?.includes(bytes)).toBe(false);
      expect(request.postDataBuffer()?.includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
    }
    if (++batches === 1) { startBatch(); await resume; }
    await route.continue();
  });
  try {
    await importer.getByRole("button", { name: "9 Bildfolien übernehmen" }).click();
    await blocked;
    await page.getByLabel("Titel der Präsentation").fill("Workshop während des Imports");
  } finally { releaseBatch(); }
  await expect(page.getByText("9 Folien übernommen.")).toBeVisible();
  expect(batches).toBe(2);
  await expect(page.getByLabel("Titel der Präsentation")).toHaveValue("Workshop während des Imports");
  const canvas = page.getByRole("region", { name: "Aktuelle Folie bearbeiten" });
  await expect(canvas.getByLabel("Folientitel")).toHaveValue("Workshop-Unterlagen · Seite 1");
  await expect(canvas.getByLabel("Bildbeschreibung")).toHaveValue(/Seiteninhalt 1 Unterlagen für den Workshop/u);
  const image = canvas.getByRole("img", { name: /Seiteninhalt 1/ });
  const [width, height] = await image.evaluate((img: HTMLImageElement) => img.decode().then(() => [img.naturalWidth, img.naturalHeight]));
  expect(width).toBe(1920);
  expect(Math.abs(height - width * 9 / 16)).toBeLessThanOrEqual(2);
  await expect.poll(async () => (await (await page.request.get(`/api/decks/${id}`)).json()).slides.length).toBe(10);
  const saved = await (await page.request.get(`/api/decks/${id}`)).json();
  expect(saved.title).toBe("Workshop während des Imports");
  expect(saved.slides.map(({ title }: { title: string }) => title)).toEqual([
    "Welche Richtung?", ...[1, 2, 3, 4, 5, 6, 7, 8, 11].map((page) => `Workshop-Unterlagen · Seite ${page}`),
  ]);
  expect(saved.slides.slice(1).every(({ layout }: { layout: string }) => layout === "full")).toBe(true);
  await page.getByRole("button", { name: "3 Workshop-Unterlagen · Seite 2", exact: true }).click();
  await page.getByRole("complementary", { name: "Folieneinstellungen" }).getByText("Layout", { exact: true }).click();
  await expect(page.getByLabel("Bildlayout")).toHaveValue("full");
  await page.getByLabel("Bildlayout").selectOption("side");
  await page.getByLabel("Bildtext", { exact: true }).fill("Gruppenarbeit: fünf Minuten");

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
  try {
    const screen = await page.context().newPage();
    await screen.goto(page.url().replace("/host/", "/screen/"));
    const guest = await guestContext.newPage();
    await join(guest, await page.locator(".room-pill strong").innerText());
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(guest.getByRole("heading", { name: "Welche Richtung?" })).toBeVisible();
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    const imported = guest.getByRole("img", { name: /Seiteninhalt 1/ });
    expect(await imported.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBe(1920);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const projectorImage = screen.getByRole("img", { name: /Seiteninhalt 1/ });
    await expect(projectorImage).toHaveCSS("object-fit", "contain");
    await expect(screen.getByRole("heading", { name: "Workshop-Unterlagen · Seite 1" })).toHaveClass(/sr-only/u);
    await expect(screen.getByRole("main")).toHaveAttribute("data-projector-image", "full");
    expect(await screen.evaluate(() => document.documentElement.scrollHeight)).toBe(screen.viewportSize()!.height);
    const frame = await projectorImage.boundingBox();
    expect(frame?.width).toBe(screen.viewportSize()!.width);
    expect(frame?.height).toBeGreaterThan(screen.viewportSize()!.height * .8);
    if (process.env.TEST_ARTIFACTS) await guest.screenshot({ path: `${process.env.TEST_ARTIFACTS}/pdf-import-guest.png` });
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/pdf-layout-projector.png` });
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    const sideText = screen.getByText("Gruppenarbeit: fünf Minuten", { exact: true });
    await expect(sideText).toBeVisible();
    const sideImage = screen.getByRole("img", { name: /Seiteninhalt 2/ });
    expect((await sideImage.boundingBox())!.x).toBeGreaterThan((await sideText.boundingBox())!.x);
    const mobileText = guest.getByText("Gruppenarbeit: fünf Minuten", { exact: true });
    await expect(mobileText).toBeVisible();
    expect((await guest.getByRole("img", { name: /Seiteninhalt 2/ }).boundingBox())!.y).toBeGreaterThan((await mobileText.boundingBox())!.y);
  } finally { await guestContext.close(); }
});

test("reuses selected slides in source order with image references, undo and the deck limit", async ({ page }) => {
  await newHost(page);
  const image = await sharp({ create: { width: 360, height: 180, channels: 3, background: "#c5e0ed" } }).png().toBuffer();
  const upload = await page.request.post("/api/images", { data: image, headers: { "Content-Type": "application/octet-stream" } });
  expect(upload.status()).toBe(201);
  const imageId = (await upload.json()).id;
  const earlySlides = [
    { type: "cloud", title: "Wie startet ihr in den Tag?", maxWords: 2 },
    { type: "open", title: "Welche Fragen habt ihr?" },
    { type: "image", title: "Bild für den Einstieg", imageId, imageAlt: "Hellblaue Fläche" },
  ];
  const response = await page.request.post("/api/decks", { data: { title: "Früherer Workshop", slides: earlySlides } });
  expect(response.status()).toBe(201);
  const { id: sourceId } = await response.json();
  expect((await page.request.post(`/api/decks/${sourceId}/rooms`)).ok()).toBe(true);

  const draftResponse = await page.request.post("/api/decks", { data: { allowIncomplete: true, title: "Andere Entwürfe",
    slides: [{ type: "choice", title: "Noch keine Optionen", options: ["", ""] }],
  } });
  expect(draftResponse.status()).toBe(201);
  const { id: draftSourceId } = await draftResponse.json();
  const slides = Array.from({ length: 48 }, (_, index) => ({ type: "text", title: `Teil ${index + 1}`, body: "" }));
  const targetResponse = await page.request.post("/api/decks", { data: { title: "Aktueller Workshop", slides } });
  expect(targetResponse.status()).toBe(201);
  const { id } = await targetResponse.json();
  const targetPath = `/api/decks/${id}`;
  const readTarget = async () => (await page.request.get(targetPath)).json();
  await page.goto(`/decks/${id}`);

  const picker = page.getByRole("region", { name: "Folientyp auswählen" });
  const open = page.getByRole("button", { name: "Folie hinzufügen" });
  const importButton = picker.getByRole("button", { name: "Eigene Folien", exact: true });
  const source = picker.getByRole("combobox", { name: "Quellpräsentation" });
  const words = picker.getByRole("checkbox", { name: /Wie startet ihr in den Tag/ });
  const picture = picker.getByRole("checkbox", { name: /Bild für den Einstieg/ });
  const take = picker.getByRole("button", { name: "2 Folien übernehmen" });
  await open.click();
  await importButton.click();
  await expect(source.getByRole("option", { name: /Früherer Workshop/ })).toBeAttached();
  await expect(source.getByRole("option", { name: /Aktueller Workshop/ })).toHaveCount(0);
  await source.selectOption(sourceId);
  await picture.check();
  await source.selectOption(draftSourceId);
  await expect(picker.getByRole("checkbox", { name: /Noch keine Optionen.*Entwurf/ })).toBeVisible();
  await source.selectOption(sourceId);
  await expect(picture).not.toBeChecked();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-reuse-desktop.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await picture.check();
  await words.check();
  await expect(picker.getByRole("checkbox", { name: /Welche Fragen habt ihr/ })).toBeDisabled();
  await expect(picker.getByText("Es ist noch Platz für 2 Folien.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-reuse-mobile.png`, fullPage: true });
  await take.click();
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  await expect(question).toBeFocused();
  await expect(question).toHaveValue(earlySlides[0].title);
  await expect(open).toBeDisabled();
  await expect.poll(async () => (await readTarget()).slides.length).toBe(50);
  expect((await readTarget()).slides.slice(1, 3)).toEqual([earlySlides[0], earlySlides[2]]);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect.poll(async () => (await readTarget()).slides.length).toBe(48);

  await open.click();
  await importButton.click();
  await source.selectOption(sourceId);
  await words.check();
  await picture.check();
  await take.click();
  await question.fill("Wie startet unser Team in den Tag?");
  await expect.poll(async () => (await readTarget()).slides[1].title).toBe("Wie startet unser Team in den Tag?");
  expect((await (await page.request.get(`/api/decks/${sourceId}`)).json()).slides).toEqual(earlySlides);
  expect(await (await page.request.get(`${targetPath}/sessions`)).json()).toEqual([]);
  expect(await (await page.request.get(`/api/decks/${sourceId}/sessions`)).json()).toHaveLength(1);
  expect((await page.request.delete(`/api/decks/${sourceId}`)).status()).toBe(204);

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await page.getByRole("combobox", { name: "Folie", exact: true }).selectOption("2");
  const reusedImage = page.getByRole("region", { name: "Teilnahme-Vorschau" }).getByRole("img", { name: "Hellblaue Fläche" });
  await expect.poll(() => reusedImage.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(360);

  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("link", { name: "Präsentationen", exact: true }).click();
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await importButton.click();
  await source.selectOption(draftSourceId);
  await picker.getByRole("button", { name: "Alle auswählen", exact: true }).click();
  await picker.getByRole("button", { name: "1 Folie übernehmen", exact: true }).click();
  await expect(question).toHaveValue("Noch keine Optionen");
  await expect(page.getByRole("status")).toContainText("Eine Folie übernommen.");
  await expect(page).not.toHaveURL(/\/decks\/new$/);
  const newPath = new URL(page.url()).pathname;
  expect(newPath).not.toBe("/decks/new");
  expect((await (await page.request.get(`/api${newPath}`)).json()).slides).toEqual([
    { type: "choice", title: "Noch keine Optionen", options: ["", ""] },
  ]);
});

test("restores editor changes across slides while autosave is in flight", async ({ page }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Änderungen ausprobieren",
    slides: [
      { type: "choice", title: "Welche Idee?", options: ["Eine Frage", "Ein Beispiel"] },
      { type: "cloud", title: "Was bleibt?", maxWords: 2 },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const readDeck = async () => (await page.request.get(`/api/decks/${id}`)).json();
  const undo = page.getByRole("button", { name: "Rückgängig", exact: true });
  const redo = page.getByRole("button", { name: "Wiederholen", exact: true });
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  const option = page.getByRole("textbox", { name: "Option 1", exact: true });
  const sequence = page.getByRole("region", { name: "Folien", exact: true });

  let markStarted!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const suspended = new Promise<void>((resolve) => { release = resolve; });
  let paused = false;
  await page.route(`**/api/decks/${id}`, async (route) => {
    if (!paused && route.request().method() === "PUT" && route.request().postDataJSON().slides[0].type === "cloud") {
      paused = true;
      markStarted();
      await suspended;
    }
    await route.continue();
  });

  await page.goto(`/decks/${id}`);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await question.fill("");
  await question.pressSequentially("Welche Idee nehmen wir mit?");
  await option.fill("");
  await option.pressSequentially("Eine Skizze");
  await page.getByRole("button", { name: "Ring", exact: true }).click();
  await page.getByRole("button", { name: "Folientyp ändern", exact: true }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  try {
    await started;
    await sequence.getByRole("button", { name: "2 Was bleibt?" }).click();
    await undo.click();
    await expect(question).toHaveValue("Welche Idee nehmen wir mit?");
    await expect(option).toHaveValue("Eine Skizze");
    await expect(page.getByRole("button", { name: "Ring", exact: true })).toHaveAttribute("aria-pressed", "true");

    await undo.click();
    await expect(page.getByRole("button", { name: "Balken", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+z");
    await expect(option).toHaveValue("Eine Frage");
    await page.keyboard.press("Control+z");
    await expect(question).toHaveValue("Welche Idee?");
    await expect(undo).toBeDisabled();

    await redo.click();
    await expect(question).toHaveValue("Welche Idee nehmen wir mit?");
    await page.keyboard.press("Control+Shift+z");
    await expect(option).toHaveValue("Eine Skizze");
    await sequence.getByRole("button", { name: "2 Was bleibt?" }).click();
    await page.keyboard.press("Control+y");
    await expect(question).toHaveValue("Welche Idee nehmen wir mit?");
    await expect(page.getByRole("button", { name: "Ring", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(redo).toBeEnabled();
  } finally { release(); }

  await expect.poll(async () => (await readDeck()).slides[0]).toMatchObject({
    type: "choice", chart: "donut", title: "Welche Idee nehmen wir mit?", options: ["Eine Skizze", "Ein Beispiel"],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Option hinzufügen", exact: true }).click();
  await page.getByRole("textbox", { name: "Option 3", exact: true }).fill("Eine Abstimmung");
  await expect(redo).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Option 3", exact: true })).toHaveValue("Eine Abstimmung");
  await expect(undo).toBeDisabled();
});

test("autosaves the editor without losing focus, reorders copies and protects newer versions", async ({ page }) => {
  await newHost(page);

  let intercepted = false;
  let markStarted!: () => void;
  let releaseCreate!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const suspended = new Promise<void>((resolve) => { releaseCreate = resolve; });
  await page.route("**/api/decks", async (route) => {
    if (!intercepted && route.request().method() === "POST") {
      intercepted = true;
      expect(route.request().postDataJSON().slides[0].title).toBe("");
      markStarted();
      await suspended;
      const response = await route.fetch();
      const saved = await response.json();
      const replay = await page.request.post("/api/decks", { data: route.request().postDataJSON() });
      expect(response.status()).toBe(201);
      expect(replay.status()).toBe(200);
      expect((await replay.json()).id).toBe(saved.id);
      await route.fulfill({ response });
      return;
    }
    await route.continue();
  });
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  try {
    await started;
    await page.getByLabel("Titel der Präsentation").fill("Workshop-Entwurf");
    await question.fill("Welche Idee nehmen wir mit?");
  } finally { releaseCreate(); }
  await expect(page).not.toHaveURL(/\/decks\/new$/);
  await expect(question).toBeFocused();
  await expect(question).toHaveValue("Welche Idee nehmen wir mit?");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  const path = new URL(page.url()).pathname;
  const readDeck = async () => (await page.request.get(`/api${path}`)).json();
  expect((await readDeck()).slides[0].title).toBe("Welche Idee nehmen wir mit?");
  expect((await (await page.request.get("/api/decks")).json())).toHaveLength(1);

  await page.getByRole("button", { name: "Folie duplizieren" }).click();
  await question.fill("Welche Frage bleibt offen?");
  const sequence = page.getByRole("region", { name: "Folien", exact: true });
  const copied = sequence.getByRole("button", { name: "2 Welche Frage bleibt offen?" });
  const original = sequence.getByRole("button", { name: "1 Welche Idee nehmen wir mit?" });
  await copied.dragTo(original);
  await expect(sequence.getByRole("button", { name: "1 Welche Frage bleibt offen?" })).toHaveAttribute("aria-current", "step");
  const titles = ["Welche Frage bleibt offen?", "Welche Idee nehmen wir mit?"];
  await expect.poll(async () => (await readDeck()).slides.map(({ title }: { title: string }) => title)).toEqual(titles);
  if (process.env.TEST_ARTIFACTS) {
    await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor-autosave-desktop.png`, fullPage: true });
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor-autosave-mobile.png`, fullPage: true });
    await page.setViewportSize(viewport);
  }

  const other = await page.context().newPage();
  try {
    await other.goto(path);
    const otherQuestion = other.getByRole("textbox", { name: "Frage", exact: true });
    await expect(otherQuestion).toHaveValue(titles[0]);
    await question.fill("Neueste Fassung");
    await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
    await otherQuestion.fill("Paralleler Entwurf");
    await expect(other.getByRole("alert")).toContainText("in einem anderen Tab geändert");
    expect((await readDeck()).slides[0].title).toBe("Neueste Fassung");
    await other.reload();
    await expect(otherQuestion).toHaveValue("Paralleler Entwurf");
    await other.getByRole("button", { name: "Als Kopie speichern" }).click();
    await expect(other).not.toHaveURL(new RegExp(`${path}$`));
    const newPath = new URL(other.url()).pathname;
    const copy = await (await other.request.get(`/api${newPath}`)).json();
    expect(copy.slides[0].title).toBe("Paralleler Entwurf");
    expect((await readDeck()).slides[0].title).toBe("Neueste Fassung");
  } finally { await other.close(); }
});

test("copies draft slides across tabs for the same host and respects the insertion point and deck limit", async ({ page, browser }) => {
  await newHost(page);
  const uploaded = await page.request.post("/api/images", {
    data: await sharp({ create: { width: 180, height: 110, channels: 3, background: "#77a7ca" } }).png().toBuffer(),
    headers: { "Content-Type": "application/octet-stream" },
  });
  expect(uploaded.status()).toBe(201);
  const { id: imageId } = await uploaded.json();
  const choice = { type: "choice", title: "Welche Methode?", options: ["Diskutieren", "Testen"], speakerNotes: "Zwei Minuten einplanen",
    optionImages: [{ option: 1, imageId, imageAlt: "Blaue Illustration" }] };
  const cloud = { type: "cloud", title: "", maxWords: 2, reviewResponses: false };
  async function create(title: string, slides: unknown[]) {
    const response = await page.request.post("/api/decks", { data: { title, slides, allowIncomplete: true } });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id as string;
  }
  const source = await create("Quelle", [choice, { type: "text", title: "Nur in der Quelle", body: "" }, cloud]);
  const target = await create("Ziel", [
    { type: "text", title: "Einfügepunkt", body: "" }, { type: "text", title: "Abschluss", body: "" },
  ]);
  const readSlides = async (id: string) => (await (await page.request.get(`/api/decks/${id}`)).json()).slides;
  const destination = await page.context().newPage();
  let markStarted!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const suspended = new Promise<void>((resolve) => { release = resolve; });
  let paused = false;
  await page.route(`**/api/decks/${source}`, async (route) => {
    if (!paused && route.request().method() === "PUT") {
      paused = true;
      markStarted();
      await suspended;
    }
    await route.continue();
  });
  try {
    await destination.goto(`/decks/${target}`);
    const paste = destination.getByRole("button", { name: "Folien einfügen", exact: true });
    await expect(paste).toHaveCount(0);
    await page.goto(`/decks/${source}`);
    await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Methode passt zum Team?");
    await started;
    const rail = page.getByRole("region", { name: "Folien", exact: true });
    await rail.getByRole("button", { name: "3 Wortwolke", exact: true }).click({ modifiers: ["ControlOrMeta"] });
    await page.keyboard.press("ControlOrMeta+c");
    await expect(paste).toBeVisible();
    expect((await readSlides(source))[0].title).toBe(choice.title);

    const textKeptItsShortcut = await destination.getByLabel("Titel der Präsentation").evaluate((input) =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "v", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(textKeptItsShortcut).toBe(true);
    await destination.getByRole("button", { name: "1 Einfügepunkt", exact: true }).press("ControlOrMeta+v");
    const copiedChoice = { ...choice, title: "Welche Methode passt zum Team?" };
    await expect.poll(() => readSlides(target)).toEqual([
      { type: "text", title: "Einfügepunkt", body: "" }, copiedChoice, cloud, { type: "text", title: "Abschluss", body: "" },
    ]);
    release();
    await expect.poll(async () => (await readSlides(source))[0].title).toBe(copiedChoice.title);
    await destination.getByRole("button", { name: "Teilnahme testen", exact: true }).click();
    await expect(destination.getByRole("img", { name: "Blaue Illustration" }).first()).toBeVisible();
    await destination.getByRole("button", { name: "Rückgängig", exact: true }).click();
    await expect.poll(async () => (await readSlides(target)).length).toBe(2);
    await expect(paste).toBeEnabled();

    await destination.goto("/decks/new");
    await destination.getByRole("button", { name: "2 Folien einfügen", exact: true }).click();
    await expect(destination).toHaveURL(/\/decks\/[a-f0-9-]{36}$/u);
    expect(await readSlides(new URL(destination.url()).pathname.split("/").at(-1)!)).toEqual([copiedChoice, cloud]);

    const almostFull = await create("Fast voll", Array.from({ length: 49 }, (_, i) => ({ type: "text", title: `Teil ${i + 1}`, body: "" })));
    await destination.goto(`/decks/${almostFull}`);
    await paste.click();
    await expect(destination.getByRole("alert")).toContainText("Platz für eine Folie");
    expect((await readSlides(almostFull)).length).toBe(49);

    const raw = await page.evaluate(() => localStorage.getItem("openlivepoll:slide-clipboard"));
    expect(raw).not.toBeNull();
    await destination.evaluate((stored) => {
      localStorage.setItem("openmeter:slide-clipboard", stored!);
      localStorage.removeItem("openlivepoll:slide-clipboard");
    }, raw);
    await destination.goto("/decks/new");
    await expect(destination.getByRole("button", { name: "2 Folien einfügen", exact: true })).toBeVisible();
    const other = await browser.newContext();
    try {
      const stranger = await other.newPage();
      await stranger.addInitScript((stored) => { if (stored) localStorage.setItem("openlivepoll:slide-clipboard", stored); }, raw);
      await newHost(stranger);
      await stranger.goto("/decks/new");
      await expect(stranger.getByRole("heading", { name: "Erste Folie auswählen", exact: true })).toBeVisible();
      await expect(stranger.getByRole("button", { name: /Folien einfügen/ })).toHaveCount(0);
    } finally { await other.close(); }
  } finally {
    release();
    await destination.close();
  }
});

test("edits groups of slides with mouse, keyboard and touch-sized controls", async ({ page }) => {
  await newHost(page);
  const slides = [
    { type: "text", title: "Einstieg", body: "Willkommen" },
    { type: "choice", title: "Nächste Schritte", options: ["Diskutieren", "Ausprobieren"], speakerNotes: "Zeit im Blick behalten" },
    { type: "open", title: "Zwischenfrage" },
    { type: "cloud", title: "Ein Wort zum Projekt", maxWords: 2, reviewResponses: false },
    { type: "text", title: "Abschluss", body: "Vielen Dank" },
  ];
  const created = await page.request.post("/api/decks", { data: { title: "Folien im Block bearbeiten", slides } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const readSlides = async () => (await (await page.request.get(`/api/decks/${id}`)).json()).slides;
  const readOrder = async () => (await readSlides()).map(({ title }: { title: string }) => title);
  await page.goto(`/decks/${id}`);
  const rail = page.getByRole("region", { name: "Folien", exact: true });
  const tools = page.getByRole("group", { name: "Ausgewählte Folien verwalten" });
  const select = rail.getByRole("button", { name: "Folien auswählen", exact: true });
  const row = (position: number, title: string) => rail.getByRole("button", { name: `${position} ${title}`, exact: true });
  await row(1, "Einstieg").focus();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(tools.getByText("2 Folien ausgewählt")).toBeVisible();
  await expect(row(1, "Einstieg")).toHaveAttribute("aria-pressed", "true");
  await expect(row(2, "Nächste Schritte")).toHaveAttribute("aria-pressed", "true");
  await row(1, "Einstieg").click({ modifiers: ["ControlOrMeta"] });
  await row(4, "Ein Wort zum Projekt").click({ modifiers: ["ControlOrMeta"] });
  await expect(row(1, "Einstieg")).toHaveAttribute("aria-pressed", "false");
  await expect(tools.getByText("2 Folien ausgewählt")).toBeVisible();

  await tools.getByRole("button", { name: "Folien nach oben", exact: true }).click();
  await expect.poll(readOrder).toEqual(["Nächste Schritte", "Einstieg", "Ein Wort zum Projekt", "Zwischenfrage", "Abschluss"]);
  await row(1, "Nächste Schritte").dragTo(row(5, "Abschluss"));
  await expect.poll(readOrder).toEqual(["Einstieg", "Zwischenfrage", "Abschluss", "Nächste Schritte", "Ein Wort zum Projekt"]);
  await expect(row(4, "Nächste Schritte")).toHaveAttribute("aria-pressed", "true");
  await expect(row(5, "Ein Wort zum Projekt")).toHaveAttribute("aria-pressed", "true");

  await tools.getByRole("button", { name: "Folien duplizieren", exact: true }).click();
  await expect(row(6, "Nächste Schritte")).toHaveAttribute("aria-pressed", "true");
  await expect(row(7, "Ein Wort zum Projekt")).toHaveAttribute("aria-pressed", "true");
  await tools.getByRole("button", { name: "Folien überspringen", exact: true }).click();
  await expect.poll(async () => (await readSlides()).slice(-2)).toEqual([
    { ...slides[1], presentation: { skip: true } }, { ...slides[3], presentation: { skip: true } },
  ]);
  expect((await readSlides()).slice(3, 5)).toEqual([slides[1], slides[3]]);
  await tools.getByRole("button", { name: "Folien wieder zeigen", exact: true }).click();
  await expect.poll(async () => (await readSlides()).slice(-2).map((slide: { presentation?: { skip?: boolean } }) =>
    Boolean(slide.presentation?.skip))).toEqual([false, false]);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(select).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await readSlides())[6].presentation.skip).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await select.click();
  await expect(tools.getByText("0 Folien ausgewählt")).toBeVisible();
  await row(6, "Nächste Schritte").click();
  await row(7, "Ein Wort zum Projekt").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-selection-mobile.png`, fullPage: true });
  await tools.getByRole("button", { name: "Folien löschen", exact: true }).click();
  await expect.poll(readOrder).toEqual(["Einstieg", "Zwischenfrage", "Abschluss", "Nächste Schritte", "Ein Wort zum Projekt"]);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect.poll(async () => (await readSlides()).slice(-2)).toEqual([
    { ...slides[1], presentation: { skip: true } }, { ...slides[3], presentation: { skip: true } },
  ]);

  const nearLimit = await page.request.post("/api/decks", { data: {
    title: "Fast vollständige Präsentation",
    slides: Array.from({ length: 49 }, (_, i) => ({ type: "text", title: `Teil ${i + 1}`, body: "" })),
  } });
  expect(nearLimit.status()).toBe(201);
  await page.goto(`/decks/${(await nearLimit.json()).id}`);
  await select.click();
  await tools.getByRole("button", { name: "Alle auswählen", exact: true }).click();
  await expect(tools.getByText("49 Folien ausgewählt")).toBeVisible();
  await expect(tools.getByRole("button", { name: "Folien duplizieren", exact: true })).toBeDisabled();
  await row(1, "Teil 1").press("Escape");
  await expect(select).toHaveAttribute("aria-pressed", "false");
});

test("runs contextual slide actions from a right click, keyboard or touch without affecting other slides", async ({ page, browser }) => {
  await newHost(page);
  const slides = [
    { type: "choice", title: "Methode wählen", options: ["Interview", "Test"] },
    { type: "cloud", title: "Stichworte sammeln" },
    { type: "text", title: "Abschluss", body: "" },
  ];
  const created = await page.request.post("/api/decks", { data: { title: "Folienaktionen im Workshop", slides } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const read = async () => (await (await page.request.get(`/api/decks/${id}`)).json()).slides;
  await page.goto(`/decks/${id}`);
  const list = page.getByRole("region", { name: "Folien", exact: true });
  const row = list.getByRole("button", { name: "2 Stichworte sammeln", exact: true });
  const single = page.getByRole("menu", { name: "Folienaktionen", exact: true });
  await row.click({ button: "right" });
  await expect(single.getByRole("menuitem", { name: "Folie danach hinzufügen", exact: true })).toBeFocused();
  await expect(single.getByRole("menuitem", { name: "Folien einfügen", exact: true })).toBeDisabled();
  await page.keyboard.press("ArrowDown");
  await expect(single.getByRole("menuitem", { name: "Folie kopieren", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(single).toHaveCount(0);
  await expect(row).toBeFocused();
  await row.press("Shift+F10");
  await expect(single.getByRole("menuitem", { name: "Folie einfügen", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(single).toHaveCount(0);
  await expect(row).toBeFocused();
  await row.press("ControlOrMeta+d");
  await expect.poll(read).toEqual([slides[0], slides[1], slides[1], slides[2]]);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect.poll(read).toEqual(slides);

  await page.getByRole("button", { name: "Folienübersicht", exact: true }).click();
  const grid = page.getByRole("region", { name: "Folienübersicht", exact: true });
  const tile = (name: string) => grid.getByRole("button", { name, exact: true });
  const select = grid.getByRole("button", { name: "Folien auswählen", exact: true });
  async function markFirstPair() {
    await select.click();
    await tile("1 Methode wählen").click();
    await tile("2 Stichworte sammeln").click();
  }
  await markFirstPair();
  await tile("3 Abschluss").click({ button: "right" });
  await expect(single).toBeVisible();
  await expect(select).toHaveAttribute("aria-pressed", "false");
  const title = page.getByRole("textbox", { name: "Titel der Präsentation", exact: true });
  await title.click();
  await expect(single).toHaveCount(0);
  await expect(title).toBeFocused();
  expect(await read()).toEqual(slides);

  await markFirstPair();
  await tile("2 Stichworte sammeln").click({ button: "right" });
  const group = page.getByRole("menu", { name: "Aktionen für 2 ausgewählte Folien", exact: true });
  await expect(group.getByRole("menuitem", { name: "Vergleichsfolie erstellen", exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(group).toHaveCount(0);
  await expect(tile("3 Methode wählen")).toBeFocused();
  await expect(tile("4 Stichworte sammeln")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(read).toEqual([slides[0], slides[1], slides[0], slides[1], slides[2]]);
  await page.keyboard.press("Delete");
  await expect.poll(read).toEqual(slides);
  await expect(tile("2 Stichworte sammeln")).toBeFocused();

  const touch = await browser.newContext({
    storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  try {
    const phone = await touch.newPage();
    await phone.goto(`/decks/${id}`);
    const menuButton = phone.getByRole("button", { name: "Aktionen für Folie 2", exact: true });
    await menuButton.tap();
    const menu = phone.getByRole("menu", { name: "Folienaktionen", exact: true });
    const bounds = await menu.boundingBox();
    expect(bounds).toBeTruthy();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    if (process.env.TEST_ARTIFACTS) await phone.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-actions-mobile.png` });
    await menu.getByRole("menuitem", { name: "Folie danach hinzufügen", exact: true }).tap();
    await expect(menu).toHaveCount(0);
    await expect(phone.getByText("Wird nach Folie 2 eingefügt.", { exact: true })).toBeVisible();
    await phone.getByRole("button", { name: "Textfolie", exact: true }).tap();
    const field = phone.getByRole("textbox", { name: "Folientitel", exact: true });
    await expect(field).toBeFocused();
    await field.fill("Ergänzung");
    await expect.poll(async () => (await read()).map(({ title }: { title: string }) => title))
      .toEqual(["Methode wählen", "Stichworte sammeln", "Ergänzung", "Abschluss"]);
  } finally { await touch.close(); }
});

test("opens and arranges slide thumbnails in the editor overview", async ({ page }) => {
  await newHost(page);
  const slides = [
    { type: "choice", title: "Welchen Ansatz testen wir?", options: ["Entwurf", "Rollenspiel"] },
    { type: "cloud", title: "Ein Wort zum Projekt", maxWords: 2 },
    ...Array.from({ length: 10 }, (_, index) => ({ type: "text", title: `Teil ${index + 3}`, body: "Hinweise für den Workshop" })),
  ];
  const created = await page.request.post("/api/decks", { data: {
    title: "Workshop mit Folienübersicht", slides, settings: {
      questions: "always", moderateQuestions: true, results: "manual", design: { palette: "coast", heading: "serif" },
    },
  } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const savedSlides = async () => (await (await page.request.get(`/api/decks/${id}`)).json()).slides;
  await page.goto(`/decks/${id}`);
  const toggle = page.getByRole("button", { name: "Folienübersicht", exact: true });
  const grid = page.getByRole("region", { name: "Folienübersicht", exact: true });
  const tile = (name: string) => grid.getByRole("button", { name, exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Aktuelle Folie bearbeiten" })).toHaveCount(0);
  const poll = tile("1 Welchen Ansatz testen wir?");
  const cloud = tile("2 Ein Wort zum Projekt");
  await expect(poll).toHaveAccessibleDescription(/Abstimmung.*Entwurf.*Rollenspiel/u);
  await expect(poll).toHaveAttribute("data-presentation-design", "coast");
  await expect(cloud).toContainText("Bis zu 2 Begriffe");
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-overview-desktop.png` });
  const width = (await poll.boundingBox())!.width;
  await grid.getByRole("button", { name: "Größere Vorschau", exact: true }).click();
  expect((await poll.boundingBox())!.width).toBeGreaterThan(width);
  await grid.getByRole("button", { name: "Kleinere Vorschau", exact: true }).click();
  const columns = await grid.getByRole("list").evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(" ").length);
  await cloud.press("ArrowUp");
  await expect(cloud).toBeFocused();
  await poll.press("ArrowDown");
  await expect(tile(`${columns + 1} Teil ${columns + 1}`)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(poll).toBeFocused();
  await page.keyboard.press("Shift+ArrowRight");
  const tools = grid.getByRole("group", { name: "Ausgewählte Folien verwalten" });
  await expect(tools.getByText("2 Folien ausgewählt")).toBeVisible();
  await poll.dragTo(tile("3 Teil 3"));
  await expect.poll(async () => (await savedSlides()).slice(0, 3)).toEqual([slides[2], slides[0], slides[1]]);
  await tools.getByRole("button", { name: "Folien überspringen", exact: true }).click();
  await expect(tile("3 Ein Wort zum Projekt")).toHaveAccessibleDescription(/Reservefolie/u);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(tile("3 Ein Wort zum Projekt")).not.toHaveAccessibleDescription(/Reservefolie/u);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(grid).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await grid.getByRole("list").evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(" ").length)).toBe(2);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/slide-overview-mobile.png` });
  const movedCloud = tile("3 Ein Wort zum Projekt");
  await movedCloud.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  await expect(question).toHaveValue("Ein Wort zum Projekt");
  await expect(question).toBeFocused();
  await toggle.click();
  await expect(movedCloud).toHaveAttribute("aria-current", "step");
  await grid.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await expect(page.getByText("Wird nach Folie 3 eingefügt.")).toBeVisible();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await expect(question).toBeFocused();
  await question.fill("Ergänzende Abstimmung");
  await expect.poll(async () => (await savedSlides())[3]?.title).toBe("Ergänzende Abstimmung");
});

test("navigates and adds slides in a long presentation on desktop and mobile", async ({ page }) => {
  await newHost(page);
  const slides = Array.from({ length: 48 }, (_, number) => {
    const position = number + 1;
    if (number % 3 === 0) return { type: "text", title: `Teil ${position}: Einführung in die Gruppenarbeit`, body: "Hinweise für die Gruppen." };
    if (number % 3 === 1) return { type: "cloud", title: `Teil ${position}: Welches Wort passt zur Diskussion?` };
    return { type: "choice", title: `Teil ${position}: Welche Idee setzen wir um?`, options: ["Eine Skizze erstellen", "Die Idee diskutieren"] };
  });
  const response = await page.request.post("/api/decks", { data: { title: "Langer Workshop", slides } });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  await page.goto(`/decks/${id}`);

  const rail = page.getByRole("region", { name: "Folien", exact: true });
  const first = rail.getByRole("button", { name: /^1 Teil 1:/ });
  const last = rail.getByRole("button", { name: /^48 Teil 48:/ });
  const add = rail.getByRole("button", { name: "Folie hinzufügen" });
  await expect(first).toHaveAttribute("aria-current", "step");
  const designButton = page.getByRole("button", { name: "Design", exact: true });
  await designButton.click();
  await expect(page.getByRole("region", { name: "Design der Präsentation" })).toBeVisible();
  await add.focus();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("End");
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole("textbox", { name: "Frage", exact: true })).toHaveValue(slides[47].title);
  await expect(add).toBeInViewport({ ratio: 0.99 });
  await expect(rail.locator("ol")).toHaveJSProperty("scrollLeft", 0);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/long-editor-desktop.png` });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(add).toBeInViewport({ ratio: 0.99 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await designButton.click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(last).toBeInViewport({ ratio: 0.99 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await last.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(rail.getByRole("button", { name: /^47 Teil 47:/ })).toHaveAttribute("aria-current", "step");
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/long-editor-mobile.png` });
  await add.click();
  await expect(page.getByText("Wird nach Folie 47 eingefügt.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  await expect(question).toBeFocused();
  await question.fill("Was nehmt ihr aus dem Workshop mit?");
  await expect(rail.getByRole("button", { name: "48 Was nehmt ihr aus dem Workshop mit?" })).toHaveAttribute("aria-current", "step");
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  const saved = await (await page.request.get(`/api/decks/${id}`)).json();
  expect(saved.slides).toHaveLength(49);
  expect(saved.slides[47]).toMatchObject({ type: "cloud", title: "Was nehmt ihr aus dem Workshop mit?" });
  expect(saved.slides[48].title).toBe(slides[47].title);
});

test("skips reserve slides during sequential navigation and opens them on request", async ({ page, browser }) => {
  await newHost(page);
  const slides = [
    { type: "text", title: "Begrüßung in Reserve", body: "", presentation: { skip: true } },
    { type: "choice", title: "Womit starten wir?", options: ["Diskussion", "Übung"] },
    { type: "text", title: "Optionen im Detail", body: "Zusätzliche Erläuterungen zum Einstieg." },
    { type: "cloud", title: "Was nehmt ihr mit?" },
    { type: "text", title: "Weitere Beispiele", body: "", presentation: { skip: true } },
  ];
  const saved = await page.request.post("/api/decks", { data: { title: "Präsentation mit Reserve", slides } });
  expect(saved.status()).toBe(201);
  const { id } = await saved.json();
  await page.goto(`/decks/${id}`);
  const rail = page.getByRole("region", { name: "Folien", exact: true });
  await expect(rail.getByRole("button", { name: "1 Begrüßung in Reserve" })).toHaveAccessibleDescription("Textfolie · Reservefolie");
  await rail.getByRole("button", { name: "3 Optionen im Detail" }).click();
  await page.getByRole("button", { name: "Folie überspringen", exact: true }).click();
  await expect(rail.getByRole("button", { name: "3 Optionen im Detail" })).toHaveAccessibleDescription("Textfolie · Reservefolie");
  await page.getByRole("button", { name: "Folie wieder zeigen", exact: true }).click();
  await expect(rail.getByRole("button", { name: "3 Optionen im Detail" })).toHaveAccessibleDescription("Textfolie");
  await page.getByRole("button", { name: "Folie überspringen", exact: true }).click();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/reserve-slides-editor.png`, fullPage: true });
  const deckPath = `/api/decks/${id}`;
  const getDeck = async () => (await page.request.get(deckPath)).json();
  await expect.poll(async () => (await getDeck()).slides.map((slide: { presentation?: { skip?: boolean } }) => Boolean(slide.presentation?.skip)))
    .toEqual([true, false, true, false, true]);

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const select = page.getByRole("combobox", { name: "Folie", exact: true });
  await expect(page.getByText("Diese Reservefolie wird beim Weiterblättern übersprungen.")).toBeVisible();
  await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
  await expect(select).toHaveValue("3");
  await expect(page.getByRole("button", { name: "Nächste Folie", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Vorherige Folie", exact: true }).click();
  await expect(select).toHaveValue("1");
  await expect(page.getByRole("button", { name: "Vorherige Folie", exact: true })).toBeDisabled();
  await select.selectOption("4");
  await expect(page.getByRole("region", { name: "Beamer-Vorschau" }).getByRole("heading", { name: "Weitere Beispiele" })).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const controls = page.getByRole("region", { name: "Präsentation steuern" });
  const liveSlides = page.getByRole("navigation", { name: "Foliennavigation" });
  const participant = await browser.newContext();
  try {
    const guest = await participant.newPage();
    await join(guest, code);
    await controls.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(screen.getByRole("heading", { name: "Womit starten wir?" })).toBeVisible();
    await expect(controls.getByRole("button", { name: "Vorherige Folie" })).toHaveCount(0);
    const state = await (await guest.request.get(`${room}/state`)).json();
    expect(state.index).toBe(1);
    expect(state).not.toHaveProperty("slideList");
    await guest.getByRole("radio", { name: "Übung" }).check();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();

    const latest = await getDeck();
    latest.slides[2].presentation.skip = false;
    expect((await page.request.put(deckPath, { data: { ...latest, expectedUpdatedAt: latest.updatedAt } })).status()).toBe(200);
    await page.keyboard.press("ArrowRight");
    await expect(screen.getByRole("heading", { name: "Was nehmt ihr mit?" })).toBeVisible();
    await expect(controls.getByRole("button", { name: "Nächste Folie" })).toHaveCount(0);
    expect((await page.request.post(`${room}/control`, { data: { action: "next", index: 3 } })).status()).toBe(409);

    await liveSlides.getByRole("button", { name: "Reservefolie 3 anzeigen · Optionen im Detail" }).click();
    await expect(guest.getByRole("heading", { name: "Optionen im Detail" })).toBeVisible();
    await expect(screen.getByText("Zusätzliche Erläuterungen zum Einstieg.")).toBeVisible();
    if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/reserve-slides-host.png`, fullPage: true });
    await controls.getByRole("button", { name: "Vorherige Folie" }).click();
    await expect(guest.getByRole("heading", { name: "Womit starten wir?" })).toBeVisible();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    await liveSlides.getByRole("button", { name: "Reservefolie 5 anzeigen · Weitere Beispiele" }).click();
    await expect(screen.getByRole("heading", { name: "Weitere Beispiele" })).toBeVisible();
    page.once("dialog", (dialog) => void dialog.accept());
    await controls.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
  } finally { await participant.close(); }

  const reserved = { title: "Nur Reservefolien", slides: [slides[0]] };
  expect((await page.request.post("/api/decks", { data: reserved })).status()).toBe(400);
  const draft = await page.request.post("/api/decks", { data: { ...reserved, allowIncomplete: true } });
  expect(draft.status()).toBe(201);
  const { id: reservedId } = await draft.json();
  expect((await page.request.post(`/api/decks/${reservedId}/rooms`)).status()).toBe(409);
  await page.goto(`/decks/${reservedId}`);
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Plane mindestens eine Folie für die Präsentation ein.");
});

test("rehearses a mixed draft on desktop and switches perspectives on mobile", async ({ page }) => {
  await newHost(page);
  const prompt = "Welches Wort beschreibt eure Erwartungen an die nächste Phase der Zusammenarbeit?";
  const slides = [
    { type: "choice", title: "Welches Format passt?", options: ["Diskussion", ""] },
    { type: "cloud", title: prompt, maxWords: 1 },
    { type: "choice", title: "Vertrauliche Abstimmung", options: ["Ja", "Nein"], presentation: { results: "private" } },
    { type: "quiz", title: "Welche Antwort stimmt?", options: ["Die erste", "Die zweite"], correctIndex: 1, seconds: 30 },
  ];
  const saved = await page.request.post("/api/decks", { data: { title: "", slides, allowIncomplete: true } });
  expect(saved.status()).toBe(201);
  const { id } = await saved.json();
  await page.goto(`/decks/${id}`);
  const open = page.getByRole("button", { name: "Vorschau", exact: true });
  const back = page.getByRole("button", { name: "Zurück zum Editor" });
  const select = page.getByRole("combobox", { name: "Folie", exact: true });
  const screen = page.getByRole("region", { name: "Beamer-Vorschau" });
  const audience = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const view = page.getByRole("group", { name: "Vorschauansicht" });

  await open.click();
  await expect(page.getByRole("heading", { name: "Unbenannte Präsentation" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Unfertige Folie" })).toContainText("Leere Optionen");
  await expect(select.getByRole("option", { name: "1. Welches Format passt? (Entwurf)" })).toBeAttached();
  await expect(back).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(screen.getByRole("heading", { name: prompt })).toBeVisible();
  await expect(audience.getByRole("heading", { name: prompt })).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/draft-preview-desktop.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(screen).toBeHidden();
  await expect(audience).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await audience.getByLabel("Deine Antwort").fill("Neugier");
  await view.getByRole("button", { name: "Beamer" }).click();
  await expect(audience).toBeHidden();
  await view.getByRole("button", { name: "Teilnahme" }).click();
  await expect(audience.getByLabel("Deine Antwort")).toHaveValue("Neugier");
  await audience.getByRole("button", { name: "Antwort senden" }).click();
  await view.getByRole("button", { name: "Beamer" }).click();
  await expect(screen.locator(".word-cloud")).toContainText("neugier");
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/draft-preview-mobile.png` });

  await select.selectOption("2");
  await expect(screen.getByText("Die Ergebnisse sind nur für den Host sichtbar.")).toBeVisible();
  await view.getByRole("button", { name: "Teilnahme" }).click();
  await audience.getByRole("radio", { name: "Ja", exact: true }).check();
  await audience.getByRole("button", { name: "Antwort senden" }).click();
  await view.getByRole("button", { name: "Beamer" }).click();
  await expect(screen.locator(".result-track")).toHaveCount(0);

  await select.selectOption("3");
  await view.getByRole("button", { name: "Teilnahme" }).click();
  await audience.getByRole("radio", { name: "Die zweite" }).check();
  await audience.getByRole("button", { name: "Antwort senden" }).click();
  await expect(audience.getByText("Richtige Antwort")).toHaveCount(0);
  await page.getByRole("button", { name: "Lösung freigeben" }).click();
  await expect(audience.getByText("Richtige Antwort")).toContainText("Die zweite");

  await back.focus();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Frage", exact: true })).toHaveValue(slides[3].title);
  await open.click();
  await expect(audience.getByRole("button", { name: "Antwort senden" })).toBeDisabled();
  await expect(audience.getByText("Antwort gespeichert")).toHaveCount(0);
  expect(await (await page.request.get(`/api/decks/${id}/sessions`)).json()).toEqual([]);
  expect(await (await page.request.get(`/api/decks/${id}`)).json()).toMatchObject({ title: "", slides });
  expect((await page.request.post(`/api/decks/${id}/rooms`)).status()).toBe(409);
});

test("resolves unfinished questions from the presentation checklist before opening a room", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  const question = page.getByRole("textbox", { name: "Frage", exact: true });
  const title = page.getByLabel("Titel der Präsentation", { exact: true });
  await question.fill("Was wollen wir ausprobieren?");
  await page.getByLabel("Option 1", { exact: true }).fill("Interview");
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Wortwolke", exact: true }).click();
  const start = page.getByRole("button", { name: "Präsentieren", exact: true });
  const checklist = page.getByRole("region", { name: "Präsentation vervollständigen" });
  await start.click();
  await expect(checklist.getByRole("heading")).toBeFocused();
  await expect(checklist.getByRole("listitem")).toHaveCount(3);
  await expect(checklist.getByRole("listitem").filter({ hasText: "Was wollen wir ausprobieren?" })).toContainText("Leere Optionen");
  await checklist.getByRole("button", { name: "Übersicht schließen", exact: true }).click();
  await expect(start).toBeFocused();
  await expect(checklist).toBeHidden();

  await start.press("Enter");
  await checklist.getByRole("button", { name: /1\. Was wollen wir ausprobieren/u }).click();
  const secondOption = page.getByLabel("Option 2", { exact: true });
  await expect(secondOption).toBeFocused();
  await secondOption.fill("Beobachtung");
  await expect(checklist.getByRole("listitem")).toHaveCount(2);
  await checklist.getByRole("button", { name: /Titel der Präsentation/u }).click();
  await expect(title).toBeFocused();
  await title.fill("Methoden im Workshop");
  await expect(checklist.getByRole("listitem")).toHaveCount(1);
  await checklist.getByRole("button", { name: /2\. Wortwolke/u }).click();
  await expect(question).toBeFocused();
  await question.fill("Welcher Begriff passt?");
  await expect(checklist).toBeHidden();
  await start.click();
  await page.waitForURL(/\/host\//);
  const room = new URL(page.url()).pathname.split("/").at(-1)!;
  const code = await page.locator(".room-pill strong").innerText();
  const audience = await browser.newContext();
  const screen = await page.context().newPage();
  try {
    await screen.goto(`/screen/${room}`);
    const guest = await audience.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen", exact: true }).click();
    await guest.getByRole("radio", { name: "Beobachtung", exact: true }).check();
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.getByRole("figure", { name: /Abstimmungsergebnisse/u })).toContainText("1 Antwort");
    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Welcher Begriff passt?" })).toBeVisible();
  } finally { await Promise.all([screen.close(), audience.close()]); }
});

test("reopens unfinished decks after the authoring tab closes and gates new rooms", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welcher Schwerpunkt passt?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Zusammenarbeit");
  await expect(page.getByText("Entwurf gespeichert", { exact: true })).toBeVisible();
  const path = new URL(page.url()).pathname;
  expect(path).not.toBe("/decks/new");
  const draft = await (await page.request.get(`/api${path}`)).json();
  expect(draft).toMatchObject({ title: "", slides: [{ title: "Welcher Schwerpunkt passt?", options: ["Zusammenarbeit", ""] }] });
  expect((await page.request.post(`/api${path}/rooms`)).status()).toBe(409);
  expect((await page.request.post("/api/decks", { data: { title: "Zu früh", slides: draft.slides } })).status()).toBe(400);

  const next = await browser.newContext({ storageState: await page.context().storageState() });
  await page.close();
  try {
    const reopened = await next.newPage();
    await reopened.goto("/decks");
    const card = reopened.locator("article").filter({ has: reopened.getByRole("heading", { name: "Unbenannte Präsentation" }) });
    await expect(card).toContainText("Entwurf · 1 Folie");
    await expect(card.getByRole("button", { name: "Präsentieren" })).toHaveCount(0);
    if (process.env.TEST_ARTIFACTS) await reopened.screenshot({ path: `${process.env.TEST_ARTIFACTS}/draft-dashboard.png`, fullPage: true });
    await card.getByRole("link", { name: "Weiter bearbeiten" }).click();
    await expect(reopened).toHaveURL(new RegExp(`${path}$`));
    await expect(reopened.getByRole("textbox", { name: "Frage", exact: true })).toHaveValue("Welcher Schwerpunkt passt?");
    await expect(reopened.getByRole("textbox", { name: "Option 1", exact: true })).toHaveValue("Zusammenarbeit");
    await expect(reopened.getByRole("textbox", { name: "Option 2", exact: true })).toHaveValue("");
    await reopened.getByLabel("Titel der Präsentation").fill("Schwerpunkte");
    await reopened.getByRole("button", { name: "Vorschau", exact: true }).click();
    const incomplete = reopened.getByRole("region", { name: "Unfertige Folie" });
    await expect(incomplete).toContainText("Leere Optionen");
    await incomplete.getByRole("button", { name: "Folie bearbeiten" }).click();
    await expect(reopened.getByRole("alert")).toContainText("Leere Optionen");
    await reopened.getByRole("textbox", { name: "Option 2", exact: true }).fill("Planung");
    await expect(reopened.getByText("Gespeichert", { exact: true })).toBeVisible();
    const ready = (await (await reopened.request.get("/api/decks")).json())[0];
    expect(ready).toMatchObject({ ready: true, title: "Schwerpunkte" });
    await reopened.getByRole("button", { name: "Präsentieren", exact: true }).click();
    await reopened.waitForURL(/\/host\//);
    const roomUrl = reopened.url();
    const room = `/api/live/${new URL(roomUrl).pathname.split("/").at(-1)}`;
    await reopened.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const edit = await next.newPage();
    await edit.goto(path);
    await edit.getByRole("button", { name: "Folie löschen" }).click();
    await expect(edit.getByRole("heading", { name: "Erste Folie auswählen" })).toBeVisible();
    await expect.poll(async () => (await (await edit.request.get("/api/decks")).json())[0].ready).toBe(false);
    await edit.goto("/decks");
    await expect(edit.getByText("Entwurf · 0 Folien", { exact: false })).toBeVisible();
    await expect(edit.getByRole("button", { name: "Sitzung öffnen" })).toBeVisible();
    const state = await (await reopened.request.get(`${room}/state?view=host`)).json();
    expect(state.slide).toMatchObject({ title: "Welcher Schwerpunkt passt?", options: ["Zusammenarbeit", "Planung"] });
    reopened.once("dialog", (dialog) => void dialog.accept());
    await reopened.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(reopened.getByRole("heading", { name: "Sitzung beendet", exact: true })).toBeVisible();
    expect((await edit.request.post(`/api${path}/rooms`, { data: { expectedUpdatedAt: ready.updatedAt } })).status()).toBe(412);
    expect((await edit.request.post(`/api${path}/rooms`)).status()).toBe(409);
  } finally { await next.close(); }
});

test("publishes custom rating scales and partial rankings from authoring to projector and CSV", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Skala", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Workshop-Auswertung");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Wie lief die Zusammenarbeit?");
  await page.getByRole("textbox", { name: "Aussage 1", exact: true }).fill("Absprachen");
  await page.getByRole("button", { name: "Aussage hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Aussage 2", exact: true }).fill("Feedback");
  await page.getByLabel("Kleinster Wert").selectOption("-2");
  await page.getByLabel("Größter Wert").selectOption("8");
  await page.getByRole("textbox", { name: "Beschriftung für -2" }).fill("Wenig hilfreich");
  await page.getByRole("textbox", { name: "Beschriftung für 8" }).fill("Sehr hilfreich");
  await page.getByRole("checkbox", { name: "Überspringen erlauben" }).check();
  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await inline.getByRole("group", { name: "Absprachen" }).getByRole("radio", { name: "8", exact: true }).check();
  await inline.getByRole("group", { name: "Feedback" }).getByRole("button", { name: "Überspringen" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.TEST_ARTIFACTS) await inline.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor-scale-preview-mobile.png` });
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByText("0 Bewertungen · 1 übersprungen")).toBeVisible();
  await expect(inline.getByRole("button", { name: "Beispielergebnisse" })).toBeFocused();
  await page.setViewportSize(desktop);
  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Rangfolge", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Was tun wir zuerst?");
  await page.getByRole("textbox", { name: "Eintrag 1", exact: true }).fill("Dokumentation");
  await page.getByRole("textbox", { name: "Eintrag 2", exact: true }).fill("Feedbackrunde");
  await page.getByRole("button", { name: "Eintrag hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Eintrag 3", exact: true }).fill("Prototyp");
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await inline.getByRole("button", { name: "Feedbackrunde", exact: true }).click();
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByRole("list", { name: "Gemeinsame Rangfolge" }).locator("li").first()).toContainText("Feedbackrunde");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const preview = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const previewScreen = page.getByRole("region", { name: "Beamer-Vorschau" });
  await preview.getByRole("button", { name: "Prototyp", exact: true }).click();
  await preview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(previewScreen.getByRole("list", { name: "Gemeinsame Rangfolge" }).locator("li").first()).toContainText("Prototyp");
  await page.getByRole("combobox", { name: "Folie", exact: true }).selectOption("0");
  await preview.getByRole("group", { name: "Absprachen" }).getByRole("radio", { name: "-2", exact: true }).check();
  await preview.getByRole("group", { name: "Feedback" }).getByRole("button", { name: "Überspringen" }).click();
  await preview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(previewScreen.getByText("0 Bewertungen · 1 übersprungen")).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const alice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const bob = await browser.newContext();
  try {
    const first = await alice.newPage();
    const second = await bob.newPage();
    await Promise.all([join(first, code), join(second, code)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const absprachen = (target: Page) => target.getByRole("group", { name: "Absprachen" });
    const feedback = (target: Page) => target.getByRole("group", { name: "Feedback" });
    await expect(first.getByRole("button", { name: "Antwort senden" })).toBeDisabled();
    await expect(absprachen(first).getByRole("radio")).toHaveCount(11);
    await absprachen(first).getByRole("radio", { name: "2", exact: true }).check();
    await expect(first.getByRole("button", { name: "Antwort senden" })).toBeDisabled();
    await expect(first.getByText("-2 · Wenig hilfreich", { exact: true }).first()).toBeVisible();
    await feedback(first).getByRole("button", { name: "Überspringen" }).click();
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-scale.png`, fullPage: true });
    await first.getByRole("button", { name: "Antwort senden" }).click();
    expect((await second.request.post(`${room}/answers`, { data: { index: 0, value: [2, 9] } })).status()).toBe(400);
    await absprachen(second).getByRole("radio", { name: "-1", exact: true }).check();
    await feedback(second).getByRole("radio", { name: "0", exact: true }).check();
    await second.getByRole("button", { name: "Antwort senden" }).click();
    await expect(second.getByText("Antwort gespeichert")).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).results).toBeUndefined();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByText("1 Bewertung · 1 übersprungen")).toBeVisible();
    const scaled = (await (await screen.request.get(`${room}/state?view=screen`)).json()).results;
    expect(scaled.scales).toEqual([
      { average: 0.5, rated: 2, skipped: 0, counts: [0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0] },
      { average: 0, rated: 1, skipped: 1, counts: [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0] },
    ]);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-scale.png`, fullPage: true });

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(first.getByRole("heading", { name: "Was tun wir zuerst?" })).toBeVisible();
    const ranking = first.getByRole("list", { name: "Deine Rangfolge" });
    await first.getByRole("button", { name: "Prototyp", exact: true }).click();
    await first.getByRole("button", { name: "Feedbackrunde", exact: true }).click();
    await ranking.getByRole("button", { name: "Feedbackrunde nach oben" }).click();
    await expect(ranking.locator("li").first()).toContainText("Feedbackrunde");
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-ranking.png`, fullPage: true });
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: [2, 2] } })).status()).toBe(400);
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: [1, 2] } })).status()).toBe(204);
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: [2, 1] } })).status()).toBe(409);
    await second.getByRole("button", { name: "Prototyp", exact: true }).click();
    await second.getByRole("button", { name: "Feedbackrunde", exact: true }).click();
    await second.getByRole("button", { name: "Antwort senden" }).click();
    await expect(second.getByText("Antwort gespeichert")).toBeVisible();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByRole("list", { name: "Gemeinsame Rangfolge" })).toBeVisible();
    const ranked = (await (await screen.request.get(`${room}/state?view=screen`)).json()).results;
    expect(ranked.ranking).toEqual([
      { option: 1, place: 1, points: 5, counts: [1, 1, 0] },
      { option: 2, place: 1, points: 5, counts: [1, 1, 0] },
      { option: 0, place: null, points: 0, counts: [0, 0, 0] },
    ]);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-ranking.png`, fullPage: true });

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    const response = await page.request.get(`${room}/results.csv`);
    expect(response.ok()).toBe(true);
    const csv = await response.text();
    expect(csv).toContain('"Absprachen";"Wert -1";"1"');
    expect(csv).toContain('"Feedback";"Übersprungen";"1"');
    expect(csv).toContain('"Prototyp";"Platz 2";"1"');
    expect(csv).not.toContain('"Dokumentation";"Platz');
  } finally { await Promise.all([alice.close(), bob.close()]); }
});

test("enforces point budgets and keeps numeric solutions private until the host reveals them", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "100 Punkte", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Budget und Schätzung");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Wie investieren wir?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Prototyp");
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill("Dokumentation");
  await page.getByRole("button", { name: "Option hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Option 3", exact: true }).fill("Recherche");
  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await inline.getByRole("spinbutton", { name: "Punkte für Recherche" }).fill("100");
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByText("1 Antwort", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Zahl schätzen", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Wie schwer ist die Probe?");
  await page.getByLabel("Kleinster Wert").fill("-10");
  await page.getByLabel("Größter Wert").fill("25");
  await page.getByLabel("Richtige Zahl").fill("10,25");
  await page.getByLabel("Toleranz (±)").fill("0,10");
  await page.getByLabel("Einheit", { exact: true }).fill("kg");
  await page.locator(".participant-info-editor summary").click();
  await page.getByRole("textbox", { name: "Hinweis für Teilnehmende" }).fill("Schätze ohne Waage.");
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(inline.getByText("Schätze ohne Waage.", { exact: true })).toBeVisible();
  await expect(inline.getByText("10,25 kg", { exact: true })).toHaveCount(0);
  await inline.getByLabel("Deine Schätzung").fill("10,15");
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByText("10,25 kg", { exact: true })).toBeVisible();
  await expect(inline.getByText("1 Antwort · 1 im Lösungsbereich")).toBeVisible();
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  await page.getByLabel("Ergebnisse auf dem Beamer").selectOption("live");

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const guestPreview = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const screenPreview = page.getByRole("region", { name: "Beamer-Vorschau" });
  await guestPreview.getByLabel("Deine Schätzung").fill("10,15");
  await guestPreview.getByRole("button", { name: "Antwort senden" }).click();
  await expect(screenPreview.getByText("Richtige Zahl", { exact: false })).toHaveCount(0);
  await expect(screenPreview.getByText("Die Ergebnisse sind verborgen.")).toBeVisible();
  await page.getByRole("button", { name: "Lösung freigeben" }).click();
  await expect(screenPreview.getByText("10,25 kg", { exact: true })).toBeVisible();
  await expect(screenPreview.getByText("1 Antwort · 1 im Lösungsbereich")).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const alice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const bob = await browser.newContext();
  try {
    const first = await alice.newPage();
    const second = await bob.newPage();
    const submit = (target: Page) => target.getByRole("button", { name: "Antwort senden" });
    await Promise.all([join(first, code), join(second, code)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await first.getByRole("spinbutton", { name: "Punkte für Prototyp" }).fill("60");
    await first.getByRole("button", { name: "10 Punkte für Dokumentation hinzufügen" }).click();
    await expect(first.getByText("Noch 30 von 100 Punkten")).toBeVisible();
    await expect(submit(first)).toBeDisabled();
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-points.png`, fullPage: true });
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: [60, 10, 0] } })).status()).toBe(400);
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: [60, 41, -1] } })).status()).toBe(400);
    await first.getByRole("spinbutton", { name: "Punkte für Dokumentation" }).fill("40");
    await submit(first).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    await second.getByRole("spinbutton", { name: "Punkte für Prototyp" }).fill("20");
    await second.getByRole("spinbutton", { name: "Punkte für Recherche" }).fill("80");
    await submit(second).click();
    await expect(screen.getByText("2 Antworten", { exact: true })).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).results.points).toEqual([
      { option: 0, points: 80, voters: 2 }, { option: 2, points: 80, voters: 1 }, { option: 1, points: 40, voters: 1 },
    ]);

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Wie schwer ist die Probe?" })).toBeVisible();
    const before = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(before.revealed).toBe(false);
    expect(before.slide).not.toHaveProperty("solution");
    expect(before.slide).not.toHaveProperty("tolerance");
    expect(before.results).toBeUndefined();
    const publicSlide = await (await first.request.get(`${room}/state`)).json();
    expect(publicSlide.slide).not.toHaveProperty("solution");
    expect(publicSlide.slide).not.toHaveProperty("tolerance");
    expect(publicSlide.slide.participantInfo).toBe("Schätze ohne Waage.");
    await expect(first.getByText("Schätze ohne Waage.", { exact: true })).toBeVisible();
    await first.getByLabel("Deine Schätzung").fill("26");
    await expect(submit(first)).toBeDisabled();
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: 10.157 } })).status()).toBe(400);
    await first.getByLabel("Deine Schätzung").fill("10,15");
    await submit(first).click();
    await second.getByLabel("Deine Schätzung").fill("-2,35");
    await submit(second).click();
    await expect(second.getByText("Antwort gespeichert")).toBeVisible();
    await page.getByRole("button", { name: "Lösung freigeben" }).click();
    await expect(screen.getByText("10,25 kg", { exact: true })).toBeVisible();
    await expect(first.getByText("10,25 kg", { exact: true })).toBeVisible();
    await expect(screen.getByText("2 Antworten · 1 im Lösungsbereich")).toBeVisible();
    const after = await (await screen.request.get(`${room}/state?view=screen`)).json();
    expect(after.acceptsAnswers).toBe(false);
    expect(after.results.guess).toEqual({ values: [{ value: -2.35, count: 1 }, { value: 10.15, count: 1 }], matched: 1 });
    expect((await page.request.post(`${room}/control`, { data: { action: "open", index: 1 } })).status()).toBe(409);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-guess.png`, fullPage: true });

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain('"Prototyp";"80 Punkte insgesamt";"2"');
    expect(csv).toContain('"10.15";"Innerhalb des Lösungsbereichs";"1"');
    expect(csv).toContain('"-2.35";"Außerhalb des Lösungsbereichs";"1"');
  } finally { await Promise.all([alice.close(), bob.close()]); }
});

test("combines independent grid ratings, shows vote distributions and exports the coordinates", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "2×2-Raster", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Workshop-Prioritäten");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Maßnahmen bringen uns weiter?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Kurzdemo");
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill("Praxisleitfaden");
  const horizontal = page.getByRole("group", { name: "Horizontale Achse" });
  const vertical = page.getByRole("group", { name: "Vertikale Achse" });
  await horizontal.getByLabel("Name", { exact: true }).fill("Umsetzungsaufwand");
  await horizontal.getByLabel("Kleinster Wert").selectOption("0");
  await horizontal.getByLabel("Größter Wert").selectOption("4");
  await vertical.getByLabel("Name", { exact: true }).fill("Nutzen");
  await vertical.getByLabel("Kleinster Wert").selectOption("-2");
  await vertical.getByLabel("Größter Wert").selectOption("8");
  await page.getByRole("checkbox", { name: "Überspringen erlauben" }).check();
  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inline.getByRole("button", { name: "Beispielergebnisse" }).click();
  await expect(inline.getByRole("list", { name: "Mittelwerte je Option" })).toContainText("4 Bewertungen");
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  const demo = inline.getByRole("group", { name: "Kurzdemo", exact: true });
  await demo.getByRole("group", { name: "Umsetzungsaufwand" }).getByRole("radio", { name: "1", exact: true }).check();
  await demo.getByRole("group", { name: "Nutzen" }).getByRole("radio", { name: "7", exact: true }).check();
  await inline.getByRole("group", { name: "Praxisleitfaden", exact: true }).getByRole("button", { name: "Überspringen" }).click();
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByRole("list", { name: "Mittelwerte je Option" })).toContainText("Umsetzungsaufwand 1 · Nutzen 7");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await page.getByRole("checkbox", { name: "Beispielantworten" }).check();
  const preview = page.getByRole("region", { name: "Beamer-Vorschau" });
  await expect(preview.getByRole("figure", { name: "Durchschnittswerte im 2×2-Raster" })).toBeVisible();
  await expect(preview.getByRole("list", { name: "Mittelwerte je Option" })).toContainText("4 Bewertungen");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const alice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const bob = await browser.newContext();
  try {
    const first = await alice.newPage();
    const second = await bob.newPage();
    await Promise.all([join(first, code), join(second, code)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const option = (target: Page, name: string) => target.getByRole("group", { name, exact: true });
    const scale = (target: Page, name: string, axis: string) => option(target, name).getByRole("group", { name: axis, exact: true });
    const rate = (target: Page, name: string, axis: string, value: string) => scale(target, name, axis).getByRole("radio", { name: value, exact: true }).check();
    const submit = (target: Page) => target.getByRole("button", { name: "Antwort senden" });
    await rate(first, "Kurzdemo", "Umsetzungsaufwand", "1");
    await expect(scale(first, "Kurzdemo", "Nutzen").getByRole("radio")).toHaveCount(11);
    await option(first, "Praxisleitfaden").getByRole("button", { name: "Überspringen" }).click();
    await expect(option(first, "Praxisleitfaden").getByRole("radio")).toHaveCount(0);
    await expect(submit(first)).toBeDisabled();
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: [1, null, null, null] } })).status()).toBe(400);
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: [5, 7, null, null] } })).status()).toBe(400);
    await rate(first, "Kurzdemo", "Nutzen", "7");
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-grid.png`, fullPage: true });
    await submit(first).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: [1, 7, null, null] } })).status()).toBe(204);
    await rate(second, "Kurzdemo", "Umsetzungsaufwand", "4");
    await rate(second, "Kurzdemo", "Nutzen", "4");
    await rate(second, "Praxisleitfaden", "Umsetzungsaufwand", "3");
    await rate(second, "Praxisleitfaden", "Nutzen", "-2");
    await submit(second).click();
    await expect(second.getByText("Antwort gespeichert")).toBeVisible();

    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).results).toBeUndefined();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    const plot = screen.getByRole("figure", { name: "Durchschnittswerte im 2×2-Raster" });
    const marker = plot.getByRole("button", { name: "Stimmenverteilung für Kurzdemo" });
    await expect(marker).toHaveAttribute("style", /left: 62\.5%; top: 25%/);
    await marker.click();
    const breakdown = screen.getByRole("region", { name: "Stimmenverteilung für Kurzdemo" });
    await expect(breakdown.getByText("Umsetzungsaufwand 1 · Nutzen 7", { exact: true })).toBeVisible();
    await expect(breakdown.getByText("Umsetzungsaufwand 4 · Nutzen 4", { exact: true })).toBeVisible();
    await expect(screen.getByText("1 Bewertung · 1 übersprungen", { exact: true })).toBeVisible();
    const result = (await (await screen.request.get(`${room}/state?view=screen`)).json()).results.grid;
    expect(result).toEqual([
      { average: { x: 2.5, y: 5.5 }, rated: 2, skipped: 0, positions: [{ x: 1, y: 7, count: 1 }, { x: 4, y: 4, count: 1 }] },
      { average: { x: 3, y: -2 }, rated: 1, skipped: 1, positions: [{ x: 3, y: -2, count: 1 }] },
    ]);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-grid.png`, fullPage: true });

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain('"Kurzdemo";"Umsetzungsaufwand 2,5 / Nutzen 5,5";"2"');
    expect(csv).toContain('"Kurzdemo";"Umsetzungsaufwand 1 / Nutzen 7";"1"');
    expect(csv).toContain('"Praxisleitfaden";"Übersprungen";"1"');
  } finally { await Promise.all([alice.close(), bob.close()]); }
});

test("shows accumulated quiz points on a leaderboard slide without including later questions", async ({ page, browser }) => {
  await newHost(page);
  const created = await page.request.post("/api/decks", { data: {
    title: "Quiz mit Zwischenstand",
    slides: [
      { type: "quiz", title: "Erste Quizfrage", options: ["Richtig", "Falsch"], correctIndex: 0, seconds: 45 },
      { type: "quiz-text", title: "Zweite Quizfrage", acceptedAnswers: ["Grün"], seconds: 45 },
    ],
  } });
  expect(created.status()).toBe(201);
  const { id: deck } = await created.json();
  await page.goto(`/decks/${deck}`);
  await page.getByRole("button", { name: "Folie hinzufügen", exact: true }).click();
  await page.getByRole("button", { name: "Quiz-Rangliste", exact: true }).click();
  await page.getByLabel("Folientitel").fill("Zwischenstand nach Runde 1");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const slideSelect = page.getByRole("combobox", { name: "Folie", exact: true });
  const audiencePreview = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const previewBoard = audiencePreview.getByRole("list", { name: "Quizplatzierungen" });
  await expect(audiencePreview.getByText("Es liegen noch keine Quizantworten vor.")).toBeVisible();
  await slideSelect.selectOption("0");
  await audiencePreview.getByRole("radio", { name: "Richtig", exact: true }).check();
  await audiencePreview.getByRole("button", { name: "Antwort senden", exact: true }).click();
  await slideSelect.selectOption("1");
  await expect(previewBoard.getByRole("listitem")).toContainText("Testteilnahme");
  await expect(previewBoard.getByRole("listitem")).toContainText("1 Punkt");
  await page.getByRole("checkbox", { name: "Beispielantworten" }).check();
  await expect(previewBoard.getByRole("listitem")).toHaveCount(4);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screen = await page.context().newPage();
  const first = await browser.newContext();
  const second = await browser.newContext();
  const spectator = await browser.newContext();
  const control = async (action: string, index: number, target?: number) => {
    expect((await page.request.post(`${room}/control`, { data: { action, index, target } })).status()).toBe(204);
  };
  const scoreRows = (view: Page) => view.getByRole("list", { name: "Quizplatzierungen" }).getByRole("listitem");
  const board = (view: Page, name: string) => scoreRows(view).filter({ hasText: name });
  const submit = async (context: typeof first, index: number, value: string | number) => {
    expect((await context.request.post(`${room}/answers`, { data: { index, value } })).status()).toBe(204);
  };
  try {
    for (const context of [first, second]) expect((await context.request.post("/api/live/join", { data: { code } })).ok()).toBe(true);
    const guest = await spectator.newPage();
    await join(guest, code);
    await screen.goto(`/screen/${id}`);
    await control("next", -1);
    await control("start-quiz", 0);
    await submit(first, 0, 0);
    await submit(second, 0, 1);
    await control("next", 0);
    await expect(screen.getByRole("heading", { name: "Zwischenstand nach Runde 1" })).toBeVisible();
    for (const view of [page, screen, guest]) {
      await expect(board(view, "Gast 1")).toContainText("1 Punkt");
      await expect(board(view, "Gast 2")).toContainText("0 Punkte");
      await expect(scoreRows(view)).toHaveCount(2);
    }
    expect((await spectator.request.post(`${room}/answers`, { data: { index: 1, value: 0 } })).status()).toBe(409);

    await control("next", 1);
    await control("start-quiz", 2);
    await submit(second, 2, "Grün");
    await control("previous", 2);
    await expect(board(screen, "Gast 2")).toContainText("0 Punkte");
    await control("end", 1);
    await expect(board(screen, "Gast 2")).toContainText("1 Punkt");
    await page.goto(`/host/${id}?slide=1`);
    await expect(board(page, "Gast 2")).toContainText("0 Punkte");
    await page.getByRole("link", { name: "Druckansicht", exact: true }).click();
    await expect(board(page, "Gast 1")).toContainText("1 Punkt");
    await expect(board(page, "Gast 2")).toContainText("0 Punkte");
    const share = await page.request.put(`${room}/result-share`, { data: { indices: [1] } });
    expect(share.ok()).toBe(true);
    const { link } = await share.json();
    await guest.goto(`${new URL(page.url()).origin}/results/${id}#${link.token}`);
    await expect(board(guest, "Gast 2")).toContainText("0 Punkte");
  } finally { await Promise.all([screen.close(), first.close(), second.close(), spectator.close()]); }
});

test("scores each accepted option in a quiz that allows one answer per person", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Quiz", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Quiz zur Recherche");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Quelle ist zitierfähig?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Fachartikel");
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill("Gerücht");
  await page.getByRole("button", { name: "Option hinzufügen", exact: true }).click();
  await page.getByRole("textbox", { name: "Option 3", exact: true }).fill("Konferenzband");
  await page.getByRole("checkbox", { name: "Mehrere Optionen als richtig markieren" }).check();
  const firstOption = page.getByRole("checkbox", { name: "Option 1 ist richtig", exact: true });
  const secondOption = page.getByRole("checkbox", { name: "Option 2 ist richtig", exact: true });
  await firstOption.uncheck();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Markiere mindestens eine richtige Option.");
  await firstOption.check();
  await page.getByRole("checkbox", { name: "Option 3 ist richtig", exact: true }).check();
  await page.getByRole("button", { name: "Aktionen für Option 3", exact: true }).click();
  await page.getByRole("button", { name: "Option 3 nach oben", exact: true }).click();
  await expect(secondOption).toBeChecked();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(firstOption).toBeChecked();
  await expect(secondOption).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Option 3 ist richtig", exact: true })).not.toBeChecked();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screen = await page.context().newPage();
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  try {
    const guests: Page[] = [];
    for (const context of contexts) {
      const guest = await context.newPage();
      await join(guest, code);
      guests.push(guest);
    }
    await screen.goto(`/screen/${id}`);
    await page.getByRole("button", { name: "Erste Folie öffnen", exact: true }).click();
    await page.getByRole("button", { name: "Quizfrage starten", exact: true }).click();
    await expect(guests[0].getByRole("radio", { name: "Fachartikel", exact: true })).toBeEnabled();
    expect((await guests[0].request.post(`${room}/answers`, { data: { index: 0, value: [0, 1] } })).status()).toBe(400);
    for (const [index, label] of ["Fachartikel", "Konferenzband", "Gerücht"].entries()) {
      await guests[index].getByRole("radio", { name: label, exact: true }).check();
      await guests[index].getByRole("button", { name: "Antwort senden", exact: true }).click();
      await expect(guests[index].getByText("Antwort gespeichert")).toBeVisible();
    }
    for (const api of [guests[0].request.get(`${room}/state`), screen.request.get(`${room}/state?view=screen`)]) {
      const hidden = await (await api).json();
      expect(hidden.slide.correctOptions).toBeUndefined();
      expect(hidden.slide.correctIndex).toBeUndefined();
      expect(hidden.answerCorrect).toBeUndefined();
    }
    await page.getByRole("button", { name: "Ergebnisse freigeben", exact: true }).click();
    await expect(screen.locator(".result-row.correct")).toHaveCount(2);
    await expect(screen.locator(".result-row.correct").first()).toContainText("Fachartikel");
    await expect(screen.locator(".result-row.correct").last()).toContainText("Konferenzband");
    for (const guest of guests.slice(0, 2)) await expect(guest.getByText("Deine Antwort war richtig.")).toBeVisible();
    await expect(guests[2].getByText("Deine Antwort war falsch.")).toBeVisible();
    await expect(guests[2].getByRole("region", { name: "Auflösung" }).getByRole("listitem")).toHaveCount(2);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden", exact: true }).click();
    const ranking = screen.locator(".leaderboard").getByRole("listitem");
    await expect(ranking.filter({ hasText: "1 Punkt" })).toHaveCount(2);
    await expect(ranking.filter({ hasText: "0 Punkte" })).toContainText("Gast 3");
  } finally { await Promise.all([screen.close(), ...contexts.map((context) => context.close())]); }
});

test("scores typed quiz answers and host corrections without leaking answer variants", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await expect(page.getByRole("heading", { name: "Quiz und Schätzfragen" })).toBeVisible();
  await page.getByRole("button", { name: "Quiz mit Texteingabe", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Städtequiz");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Stadt ist die Landeshauptstadt Bayerns?");
  await page.getByRole("textbox", { name: "Richtige Antwort", exact: true }).fill("München");
  await page.getByRole("button", { name: "Variante hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Akzeptierte Variante 1", exact: true }).fill("Muenchen");
  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(inline.getByText("München", { exact: true })).toHaveCount(0);
  await inline.getByRole("textbox", { name: "Deine Antwort" }).fill("MUENCHEN");
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByText("München", { exact: true })).toBeVisible();
  await expect(inline.locator(".result-row.correct strong")).toHaveText("1");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const previewGuest = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const previewScreen = page.getByRole("region", { name: "Beamer-Vorschau" });
  await previewGuest.getByRole("textbox", { name: "Deine Antwort" }).fill("MUENCHEN");
  await previewGuest.getByRole("button", { name: "Antwort senden" }).click();
  await expect(previewScreen.getByText("München", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Lösung freigeben" }).click();
  await expect(previewGuest.getByText("Deine Antwort war richtig.")).toBeVisible();
  await expect(previewScreen.getByText("München", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Quiz mit Texteingabe", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Wie heißt Frankreichs Hauptstadt?");
  await page.getByRole("textbox", { name: "Richtige Antwort", exact: true }).fill("Paris");
  await page.getByLabel("Countdown in Sekunden (10–120)").fill("10");
  await page.getByRole("checkbox", { name: "Nach Ablauf automatisch auflösen" }).check();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const alice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const bob = await browser.newContext();
  const carol = await browser.newContext();
  try {
    const first = await alice.newPage();
    const second = await bob.newPage();
    const third = await carol.newPage();
    await Promise.all([join(first, code), join(second, code), join(third, code)]);
    const submit = async (target: Page, answer: string) => {
      await target.getByRole("textbox", { name: "Deine Antwort" }).fill(answer);
      await target.getByRole("button", { name: "Antwort senden" }).click();
      await expect(target.getByText("Antwort gespeichert")).toBeVisible();
    };
    const getState = async (target: Page, view = "guest") => (await target.request.get(`${room}/state?view=${view}`)).json();
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(first.getByText("Die Quizfrage startet gleich.")).toBeVisible();
    expect((await first.request.post(`${room}/answers`, { data: { index: 0, value: "Muenchen" } })).status()).toBe(409);
    await page.getByRole("button", { name: "Quizfrage starten" }).click();
    await expect(first.getByRole("timer")).toBeVisible();
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-text-quiz.png`, fullPage: true });
    await Promise.all([submit(first, " muenchen "), submit(second, "Munchen"), submit(third, " MUNCHEN ")]);
    const hostState = await getState(page, "host");
    const wrong = hostState.textQuizAnswers.find((answer: { correct: boolean }) => !answer.correct);
    expect(wrong.count).toBe(2);
    expect(hostState.results.quizCorrect).toBe(1);
    const gradePath = `${room}/quiz-answers/${wrong.id}`;
    expect((await page.request.patch(gradePath, { data: { index: 0, correct: true } })).status()).toBe(409);
    expect((await second.request.patch(gradePath, { data: { index: 0, correct: true } })).status()).toBe(401);
    const before = await getState(first);
    expect(before.slide).not.toHaveProperty("acceptedAnswers");
    expect(before.slide).not.toHaveProperty("solution");
    expect(before).not.toHaveProperty("answerCorrect");
    expect((await getState(screen, "screen")).results).toBeUndefined();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(first.getByText("Deine Antwort war richtig.")).toBeVisible();
    await expect(second.getByText("Deine Antwort war falsch.")).toBeVisible();
    await expect(screen.getByText("München", { exact: true })).toBeVisible();
    expect(await getState(screen, "screen")).not.toHaveProperty("textQuizAnswers");
    expect((await getState(first)).slide).not.toHaveProperty("acceptedAnswers");
    expect(JSON.stringify(await getState(screen, "screen"))).not.toContain("Muenchen");

    const review = page.getByRole("region", { name: "Quizantworten prüfen" });
    await review.getByRole("button", { name: "Als richtig werten" }).click();
    await expect(second.getByText("Deine Antwort war richtig.")).toBeVisible();
    await expect(third.getByText("Deine Antwort war richtig.")).toBeVisible();
    expect((await getState(screen, "screen")).results.quizCorrect).toBe(3);
    if (process.env.TEST_ARTIFACTS) {
      await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-text-quiz.png`, fullPage: true });
      await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/host-text-quiz-review.png`, fullPage: true });
    }

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await page.getByRole("button", { name: "Quizfrage starten" }).click();
    await Promise.all([submit(first, "Paris"), submit(second, "Berlin")]);
    await expect(screen.getByText("Paris", { exact: true })).toBeVisible({ timeout: 14_000 });
    expect((await getState(screen, "screen")).acceptsAnswers).toBe(false);
    expect((await third.request.post(`${room}/answers`, { data: { index: 1, value: "Paris" } })).status()).toBe(409);
    await page.getByRole("button", { name: "Ergebnisse ausblenden" }).click();
    await expect(screen.getByText("Paris", { exact: true })).toHaveCount(0);
    expect((await getState(first)).revealed).toBe(false);

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Quiz-Rangliste" })).toBeVisible();
    expect((await getState(screen, "screen")).leaderboard.map(({ score }: { score: number }) => score)).toEqual([2, 1, 1]);
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain('"Munchen";"Richtig";"1"');
    expect(csv).toContain('"Berlin";"Falsch";"1"');
  } finally { await Promise.all([alice.close(), bob.close(), carol.close()]); }
});

test("keeps speaker notes private across authoring, rehearsal and live presentation", async ({ page, browser }) => {
  await newHost(page);
  const maxNotes = "備".repeat(4000);
  const longDeck = { title: "Notizgrenze", slides: Array.from({ length: 50 }, (_, index) => ({
    type: "text", title: `Folie ${index + 1}`, body: "", speakerNotes: maxNotes,
  })) };
  const created = await page.request.post("/api/decks", { data: longDeck });
  expect(created.status()).toBe(201);
  const longId = (await created.json()).id;
  expect((await page.request.put(`/api/decks/${longId}`, { data: { ...longDeck, title: "Notizgrenze gespeichert" } })).status()).toBe(200);
  expect((await page.request.post("/api/decks", { data: {
    title: "Zu lange Notiz", slides: [{ ...longDeck.slides[0], speakerNotes: maxNotes + "x" }],
  } })).status()).toBe(400);

  const firstNotes = "Nur intern: Ergebnis erst nach der Diskussion zeigen.\n\nBei Rückfragen ein Beispiel nennen.";
  const secondNotes = "Interner Ausblick für morgen.";
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Workshop mit Ablaufplan");
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Welche Idee nehmen wir mit?");
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill("Planung");
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill("Austausch");
  const openNotes = page.getByText("Moderationsnotizen", { exact: true });
  const field = page.getByRole("textbox", { name: "Notizen zu dieser Folie" });
  await openNotes.click();
  await field.fill(firstNotes);
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  await page.reload();
  await openNotes.click();
  await expect(field).toHaveValue(firstNotes);

  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Freitext", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Wie geht es weiter?");
  await openNotes.click();
  await field.fill(secondNotes);
  await page.getByRole("button", { name: "Folientyp ändern" }).click();
  const search = page.getByRole("searchbox", { name: "Folientyp suchen" });
  await search.fill("Textfolie");
  await search.press("Enter");
  await openNotes.click();
  await expect(field).toHaveValue(secondNotes);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor-speaker-notes.png`, fullPage: true });

  const notes = page.getByRole("region", { name: "Moderationsnotizen" });
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await expect(notes).toContainText(secondNotes);
  await expect(page.getByRole("region", { name: "Beamer-Vorschau" })).not.toContainText(secondNotes);
  await page.getByRole("combobox", { name: "Folie", exact: true }).selectOption("0");
  await expect(notes.locator("p")).toHaveText(firstNotes);
  await expect(page.getByRole("region", { name: "Teilnahme-Vorschau" })).not.toContainText("Nur intern");
  await expect(page.getByRole("region", { name: "Beamer-Vorschau" })).not.toContainText("Nur intern");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const code = await page.locator(".room-pill strong").innerText();
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const [screen] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Beameransicht" }).click(),
  ]);
  const audience = await browser.newContext();
  try {
    const guest = await audience.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(notes.locator("p")).toHaveText(firstNotes);
    await page.keyboard.press("n");
    await expect(notes).toBeFocused();
    const hostState = await (await page.request.get(`${room}/state?view=host`)).json();
    expect(hostState.speakerNotes).toBe(firstNotes);
    expect(hostState.slide).not.toHaveProperty("speakerNotes");
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByRole("heading", { name: "Welche Idee nehmen wir mit?" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ergebnisse ausblenden" })).toBeVisible();
    expect(await (await screen.request.get(`${room}/state?view=screen`)).text()).not.toContain("Nur intern");
    expect(await (await guest.request.get(`${room}/state`)).text()).not.toContain("Nur intern");
    expect((await guest.request.get(`${room}/state?view=host`)).status()).toBe(401);
    await expect(screen.getByRole("region", { name: "Moderationsnotizen" })).toHaveCount(0);
    await expect(guest.getByRole("region", { name: "Moderationsnotizen" })).toHaveCount(0);
    await page.getByText("Moderation teilen", { exact: true }).click();
    await page.getByRole("button", { name: "Moderationslink erstellen" }).click();
    const helper = await audience.newPage();
    await helper.goto(await page.getByLabel("Moderationslink", { exact: true }).inputValue());
    await expect(helper.getByText("Moderation der Publikumsfragen", { exact: true })).toBeVisible();
    const moderatorState = await helper.request.get(`${room}/state?view=moderator`);
    expect(moderatorState.status()).toBe(200);
    expect(await moderatorState.text()).not.toContain("Nur intern");
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(notes).toContainText(secondNotes);
    await expect(screen.getByRole("heading", { name: "Wie geht es weiter?" })).toBeVisible();
    expect(await (await screen.request.get(`${room}/state?view=screen`)).text()).not.toContain(secondNotes);
    if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/host-speaker-notes.png`, fullPage: true });
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(page.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).not.toContain("Nur intern");
    expect(csv).not.toContain(secondNotes);
  } finally { await audience.close(); }
});

test("rehearses and sends audience reactions on content slides with per-participant totals", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Reaktionen zum Einstieg");
  await page.getByRole("textbox", { name: "Folientitel", exact: true }).fill("Willkommen");
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  const settings = page.getByRole("group", { name: "Publikumsreaktionen" });
  await expect(settings.getByRole("checkbox")).toHaveCount(5);
  await expect(settings.getByRole("checkbox", { name: "Herz" })).not.toBeChecked();
  await settings.getByRole("checkbox", { name: "Herz" }).check();
  await settings.getByRole("checkbox", { name: "Fragezeichen" }).check();
  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await page.getByRole("textbox", { name: "Folientitel", exact: true }).fill("Nächster Abschnitt");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const demo = page.getByRole("region", { name: "Beamer-Vorschau" });
  const demoGuest = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const demoHeart = demoGuest.getByRole("button", { name: "Herz" });
  await demoHeart.click();
  await expect(demo.getByRole("group", { name: "Publikumsreaktionen" })).toContainText("Herz 1");
  await expect(demoHeart).toHaveAttribute("aria-pressed", "true");
  await demoHeart.click();
  await expect(demo.getByRole("group", { name: "Publikumsreaktionen" })).toHaveCount(0);
  await demoHeart.click();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const code = await page.locator(".room-pill strong").innerText();
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const [screen] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Beameransicht" }).click(),
  ]);
  const mobile = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const desktop = await browser.newContext();
  try {
    const [first, second] = await Promise.all([mobile.newPage(), desktop.newPage()]);
    const reaction = (guest: Page, kind: string, selected = true, index = 0) =>
      guest.request.post(`${room}/reactions`, { data: { index, kind, selected } });
    expect((await reaction(first, "heart")).status()).toBe(401);
    await Promise.all([join(first, code), join(second, code)]);
    expect((await reaction(first, "heart")).status()).toBe(409);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const hostReactions = page.getByRole("group", { name: "Publikumsreaktionen" });
    const screenReactions = screen.getByRole("group", { name: "Publikumsreaktionen" });
    await expect(screen.getByRole("heading", { name: "Willkommen" })).toBeVisible();
    await expect(screenReactions).toHaveCount(0);
    await expect(first.getByRole("group", { name: "Reagieren" }).getByRole("button")).toHaveCount(2);
    expect((await reaction(first, "cat")).status()).toBe(403);
    await first.getByRole("button", { name: "Herz" }).click();
    await expect(first.getByRole("button", { name: "Herz" })).toHaveAttribute("aria-pressed", "true");
    await expect(screenReactions).toContainText("Herz 1");
    await expect(hostReactions).toContainText("Herz 1");
    await expect(screen.locator(".reaction-total")).toHaveCSS("animation-name", "reaction-appear");
    expect((await reaction(first, "heart")).status()).toBe(204);
    await second.getByRole("button", { name: "Herz" }).click();
    await expect(screenReactions).toContainText("Herz 2");
    await screen.emulateMedia({ reducedMotion: "reduce" });
    await expect(screen.locator(".reaction-total")).toHaveCSS("animation-name", "none");
    const guestState = await (await second.request.get(`${room}/state`)).json();
    expect(guestState.ownReactions).toEqual(["heart"]);
    expect(guestState).not.toHaveProperty("reactionTotals");
    await first.reload();
    const firstHeart = first.getByRole("button", { name: "Herz" });
    await expect(firstHeart).toHaveAttribute("aria-pressed", "true");
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-reactions.png`, fullPage: true });
    await firstHeart.click();
    await expect(firstHeart).toHaveAttribute("aria-pressed", "false");
    await expect(screenReactions).toContainText("Herz 1");

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Nächster Abschnitt" })).toBeVisible();
    await expect(screenReactions).toHaveCount(0);
    expect((await reaction(first, "question")).status()).toBe(409);
    await expect(first.getByRole("heading", { name: "Nächster Abschnitt" })).toBeVisible();
    await first.getByRole("button", { name: "Fragezeichen" }).click();
    await expect(screenReactions).toContainText("Fragezeichen 1");
    await expect(screenReactions).not.toContainText("Herz");
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-reactions.png`, fullPage: true });
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(first.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    expect((await reaction(first, "question", false, 1)).status()).toBe(409);
    await page.getByRole("link", { name: "Ergebnisse ansehen" }).click();
    await expect(hostReactions).toContainText("Herz 1");
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain('"Publikumsreaktion";"1";"Willkommen";"Herz";"";"1"');
    expect(csv).toContain('"Publikumsreaktion";"2";"Nächster Abschnitt";"Fragezeichen";"";"1"');
  } finally { await Promise.all([mobile.close(), desktop.close()]); }
});

test("hands a completed survey to another person on the same device without merging their responses", async ({ page, browser }) => {
  await newHost(page);
  const first = "Welche Farbe wählst du?";
  const last = "Welche Idee möchtest du ergänzen?";
  const create = async (title: string, slides: unknown[]) => {
    const response = await page.request.post("/api/decks", { data: {
      title, settings: { pace: "survey", questions: "off", moderateQuestions: true, results: "manual" }, slides,
    } });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const shared = await create("Umfrage am Klassentablet", [
    { type: "choice", title: first, options: ["Blau", "Gelb"], presentation: { requireAnswer: true } },
    { type: "cloud", title: last },
  ]);
  const separate = await create("Andere Umfrage auf demselben Gerät", [
    { type: "choice", title: "Andere Frage", options: ["A", "B"] },
  ]);
  const created = await page.request.post(`/api/decks/${separate.id}/rooms`);
  expect(created.ok()).toBe(true);
  const { id: otherRoom } = await created.json();

  await page.goto(`/decks/${shared.id}`);
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  const option = page.getByRole("checkbox", { name: "Mehrere Personen pro Gerät", exact: true });
  await expect(option).not.toBeChecked();
  await option.check();
  const nextPerson = (target: Page | ReturnType<Page["getByRole"]>) => target.getByRole("button", { name: "Nächste Person starten" });
  const respond = async (target: Page | ReturnType<Page["getByRole"]>, choice: string) => {
    await target.getByRole("radio", { name: choice, exact: true }).check();
    await target.getByRole("button", { name: "Antwort senden", exact: true }).click();
  };
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const practice = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  await respond(practice, "Blau");
  await practice.getByRole("button", { name: "Weiter", exact: true }).click();
  await practice.getByRole("button", { name: "Ohne Antwort abschließen", exact: true }).click();
  await nextPerson(practice).click();
  await expect(practice.getByRole("heading", { name: first })).toBeVisible();
  await expect(practice.getByRole("radio", { name: "Blau" })).not.toBeChecked();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Umfrage öffnen", exact: true }).click();
  await expect(page.getByText("Umfrage geöffnet", { exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const origin = new URL(page.url()).origin;
  const device = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const guest = await device.newPage();
    const joinSurvey = async (target: Page, roomId: string) => {
      await target.goto(`/survey/${roomId}`);
      await target.getByRole("button", { name: "Umfrage öffnen", exact: true }).click();
      await expect(target).toHaveURL(new RegExp(`/live/${roomId}$`, "u"));
    };
    await joinSurvey(guest, otherRoom);
    await respond(guest, "B");
    await guest.getByRole("link", { name: "Abschließen", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Danke für deine Teilnahme" })).toBeVisible();
    await expect(nextPerson(guest)).toHaveCount(0);
    await joinSurvey(guest, id);
    const state = async () => (await guest.request.get(`${room}/state?slide=1`)).json();
    const firstContext = (await state()).surveyParticipant.context as string;
    const headers = (context: string) => ({ [surveyContextHeader]: context });
    const early = await guest.request.post(`${room}/next-participant`, {
      headers: headers(firstContext), data: { index: 1, requestId: randomUUID() },
    });
    expect(early.status()).toBe(409);
    await respond(guest, "Blau");
    await guest.getByRole("link", { name: "Weiter", exact: true }).click();
    await guest.getByRole("link", { name: "Ohne Antwort abschließen", exact: true }).click();
    if (process.env.TEST_ARTIFACTS) {
      await expect(nextPerson(guest)).toBeVisible();
      await guest.screenshot({ path: `${process.env.TEST_ARTIFACTS}/survey-shared-device-mobile.png` });
    }

    const secondTab = await device.newPage();
    await secondTab.goto(guest.url());
    await expect(nextPerson(secondTab)).toBeVisible();
    await nextPerson(guest).click();
    await expect(guest.getByRole("heading", { name: first })).toBeFocused();
    await expect(secondTab.getByRole("heading", { name: first })).toBeVisible();
    expect((await state()).surveyParticipant.context).not.toBe(firstContext);
    expect((await state()).surveyNavigation.needsAnswer).toBe(true);
    await expect(guest.getByRole("radio", { name: "Blau" })).not.toBeChecked();
    const stale = await guest.request.post(`${room}/answers`, { headers: headers(firstContext), data: { index: 0, value: 0 } });
    expect(stale.status()).toBe(409);
    const existing = await (await guest.request.get(`/api/live/${otherRoom}/state`)).json();
    expect(existing.submitted).toBe(true);

    await respond(guest, "Gelb");
    await guest.getByRole("link", { name: "Weiter", exact: true }).click();
    await guest.getByLabel("Deine Antwort").fill("Neugier");
    await guest.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await guest.getByRole("link", { name: "Abschließen", exact: true }).click();
    const secondContext = (await state()).surveyParticipant.context as string;
    const cookie = (await device.cookies(`${origin}${room}/state`)).map(({ name, value }) => `${name}=${value}`).join("; ");
    const requestId = randomUUID();
    await guest.evaluate(([key, value]) => sessionStorage.setItem(key, value), [`openmeter-handoff:${id}:${secondContext}`, requestId]);
    const raw = (key = requestId) => fetch(`${origin}${room}/next-participant`, {
      method: "POST", headers: { cookie, ...headers(secondContext), "content-type": "application/json" },
      body: JSON.stringify({ index: 1, requestId: key }),
    });
    const responses = await Promise.all([raw(), raw()]);
    expect(responses.map(({ status }) => status)).toEqual([204, 204]);
    const cookies = responses.map((response) => response.headers.getSetCookie().find((entry) => entry.startsWith("survey_device=")));
    expect(cookies[0]).toContain(`Path=/api/live/${id}`);
    expect(cookies[0]).toEqual(cookies[1]);
    expect((await raw(randomUUID())).status).toBe(409);
    expect((await state()).surveyParticipant.handedOff).toBe(true);
    await guest.reload();
    await nextPerson(guest).click();
    await expect(guest.getByRole("heading", { name: first })).toBeFocused();
    expect((await state()).surveyParticipant.context).not.toBe(secondContext);
    expect((await state()).submitted).toBe(false);
    const rejoin = await guest.request.post(`${room}/join`);
    expect(rejoin.ok()).toBe(true);
    expect((await state()).surveyNavigation.needsAnswer).toBe(true);

    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    const hostState = async () => (await page.request.get(`${room}/state?view=host`)).json();
    await expect.poll(async () => (await hostState()).results?.options).toEqual([1, 1]);
    expect((await hostState()).participantCount).toBe(3);
    await page.getByRole("button", { name: "Nächste Folie", exact: true }).click();
    await expect.poll(async () => (await hostState()).moderation?.map(({ body }: { body: string }) => body)).toEqual(["Neugier"]);
  } finally { await device.close(); }
});

test("requires selected survey answers in rehearsal and on the server, including direct links and resets", async ({ page, browser }) => {
  await newHost(page);
  const first = "Welche Richtung bevorzugst du?";
  const optional = "Welches Thema interessiert dich außerdem?";
  const last = "Was nimmst du aus dem Workshop mit?";
  const description = "Grafik zur Abschlussfrage";
  const image = await page.request.post("/api/images", {
    headers: { "content-type": "application/octet-stream" },
    data: await sharp({ create: { width: 120, height: 75, channels: 3, background: "#65a488" } }).png().toBuffer(),
  });
  expect(image.status()).toBe(201);
  const { id: imageId } = await image.json();
  const created = await page.request.post("/api/decks", { data: {
    title: "Rückmeldung zum Workshop",
    settings: { questions: "always", moderateQuestions: false, results: "manual", reactions: ["heart"] },
    slides: [
      { type: "choice", title: first, options: ["Nord", "Süd"] },
      { type: "choice", title: optional, options: ["A", "B"] },
      { type: "choice", title: "Frage in Reserve", options: ["A", "B"], presentation: { skip: true, requireAnswer: true } },
      { type: "cloud", title: last, promptImage: { imageId, imageAlt: description } },
    ],
  } });
  expect(created.status()).toBe(201);
  const deck = await created.json();
  await page.goto(`/decks/${deck.id}`);
  const required = page.getByRole("checkbox", { name: "Antwort erforderlich", exact: true });
  await expect(page.getByRole("heading", { name: "Abstimmung", exact: true })).toBeVisible();
  await expect(required).toHaveCount(0);
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  await page.getByRole("combobox", { name: "Teilnahmetempo" }).selectOption("survey");
  await required.check();
  const slides = page.getByRole("region", { name: "Folien", exact: true });
  await slides.getByRole("button", { name: /Was nimmst du aus dem Workshop mit/ }).click();
  await required.check();
  await slides.getByRole("button", { name: /Welche Richtung bevorzugst du/ }).click();
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const practice = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const forward = practice.getByRole("button", { name: "Weiter", exact: true });
  const finish = practice.getByRole("button", { name: "Abschließen", exact: true });
  const send = (target: Page | typeof practice) => target.getByRole("button", { name: "Antwort senden", exact: true }).click();
  await expect(forward).toBeDisabled();
  await practice.getByRole("radio", { name: "Nord" }).check();
  await send(practice);
  await forward.click();
  await expect(practice.getByRole("heading", { name: optional, exact: true })).toBeFocused();
  await practice.getByRole("button", { name: "Überspringen", exact: true }).click();
  await expect(practice.getByRole("heading", { name: last, exact: true })).toBeVisible();
  await expect(finish).toBeDisabled();
  await practice.getByLabel("Deine Antwort").fill("Testbegriff");
  await send(practice);
  await finish.click();
  await expect(practice.getByRole("heading", { name: "Danke für deine Teilnahme" })).toBeFocused();
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await page.getByRole("button", { name: "Umfrage öffnen", exact: true }).click();
  await expect(page.getByText("Umfrage geöffnet", { exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const room = `/api/live/${id}`;
  const guestUrl = `/live/${id}`;
  const [mobile, desktop] = await Promise.all([
    browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), browser.newContext(),
  ]);
  try {
    const [guest, other] = await Promise.all([mobile.newPage(), desktop.newPage()]);
    for (const target of [guest, other]) {
      await target.goto(`/survey/${id}`);
      await target.getByRole("button", { name: "Umfrage öffnen" }).click();
      await expect(target.getByRole("heading", { name: first })).toBeVisible();
    }
    const state = async (target: Page, index: number) => (await target.request.get(`${room}/state?slide=${index}`)).json();
    const future = await state(guest, 3);
    expect(future.index).toBe(0);
    expect(future.surveyNavigation.needsAnswer).toBe(true);
    const answerAt = (target: Page, index: number, value: string | number) => target.request.post(`${room}/answers`, { data: { index, value } });
    expect((await answerAt(guest, 3, "Zu früh")).status()).toBe(409);
    expect((await guest.request.get(`${room}/images/${imageId}`)).status()).toBe(404);
    expect((await guest.request.post(`${room}/reactions`, { data: { index: 3, kind: "heart", selected: true } })).status()).toBe(409);
    expect((await guest.request.post(`${room}/questions?slide=3`, { data: { submission: randomUUID(), body: "Eine Frage zu früh" } })).status()).toBe(409);

    await guest.goto(`${guestUrl}?slide=3&done=1`);
    await expect(guest).toHaveURL(/\?slide=0$/u);
    await expect(guest.getByRole("button", { name: "Weiter", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await page.getByRole("button", { name: "Abstimmung schließen", exact: true }).click();
    await expect(page.getByText("Teilnehmende ohne Antwort warten auf diese Pflichtfrage.")).toBeVisible();
    await expect(guest.getByText("Der Host muss diese Pflichtfrage wieder öffnen", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Abstimmung öffnen", exact: true }).click();
    await guest.getByRole("radio", { name: "Nord" }).check();
    await send(guest);
    await guest.getByRole("link", { name: "Weiter", exact: true }).click();
    await guest.getByRole("link", { name: "Überspringen", exact: true }).click();
    await expect(guest.getByRole("heading", { name: last })).toBeVisible();
    expect((await guest.request.get(`${room}/images/${imageId}`)).status()).toBe(200);
    await guest.goto(`${guestUrl}?slide=3&done=1`);
    await expect(guest).toHaveURL(/\?slide=3$/u);
    await expect(guest.getByRole("button", { name: "Abschließen", exact: true })).toBeDisabled();
    if (process.env.TEST_ARTIFACTS) await guest.screenshot({ path: `${process.env.TEST_ARTIFACTS}/survey-required-mobile.png` });
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const submission = randomUUID();
    const question = { submission, body: "Was passiert nach der Umfrage?" };
    expect((await guest.request.post(`${room}/questions?slide=3`, { data: question })).status()).toBe(204);
    expect((await state(other, 0)).questions).toEqual([]);
    expect((await other.request.post(`${room}/questions/${submission}/votes?slide=0`)).status()).toBe(409);
    await guest.getByLabel("Deine Antwort").fill("Austausch");
    await send(guest);
    await guest.getByRole("link", { name: "Abschließen", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Danke für deine Teilnahme" })).toBeFocused();
    expect((await state(other, 3)).index).toBe(0);

    const reset = await page.request.post(`${room}/reset-answers`, { data: { scope: "slide", index: 0, revision: 0 } });
    expect(reset.status()).toBe(204);
    await expect(guest).toHaveURL(/\?slide=0$/u);
    await expect(guest.getByRole("heading", { name: first })).toBeVisible();
    expect((await state(guest, 3)).surveyNavigation.needsAnswer).toBe(true);
    expect((await guest.request.get(`${room}/images/${imageId}`)).status()).toBe(404);
    await guest.getByRole("radio", { name: "Süd" }).check();
    await send(guest);
    await expect(guest.getByRole("link", { name: "Weiter", exact: true })).toBeVisible();
    expect((await state(guest, 3)).submitted).toBe(true);
  } finally { await Promise.all([mobile.close(), desktop.close()]); }
});

test("shares a self-paced survey and accepts answers independently of the host", async ({ page, browser }) => {
  await newHost(page);
  const image = async (background: string) => {
    const data = await sharp({ create: { width: 360, height: 240, channels: 3, background } }).png().toBuffer();
    const response = await page.request.post("/api/images", { data, headers: { "Content-Type": "application/octet-stream" } });
    expect(response.status()).toBe(201);
    return (await response.json()).id as string;
  };
  const shown = await image("#c2e0fa");
  const reserve = await image("#78b3cd");
  const deck = await (await page.request.post("/api/decks", { data: {
    title: "Workshop-Feedback",
    slides: [
      { type: "choice", title: "Was war hilfreich?", options: ["Beispiele", "Austausch"] },
      { type: "pin", title: "Private Reserve", imageId: reserve, imageAlt: "Reservekarte", presentation: { skip: true } },
      { type: "image", title: "Rückblick", imageId: shown, imageAlt: "Blaues Workshop-Bild" },
      { type: "open", title: "Nächstes Mal", presentation: { results: "private" } },
      { type: "qa", title: "Offene Fragen" },
    ],
  } })).json();
  const quizDeck = await page.request.post("/api/decks", { data: {
    title: "Wettbewerb im eigenen Tempo", settings: { pace: "survey", questions: "off", moderateQuestions: true, results: "manual" },
    slides: [{ type: "quiz", title: "Quiz", options: ["A", "B"], correctIndex: 0, seconds: 30 }],
  } });
  expect(quizDeck.status()).toBe(400);

  await page.goto(`/decks/${deck.id}`);
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  await page.getByRole("combobox", { name: "Teilnahmetempo" }).selectOption("survey");
  await page.getByRole("combobox", { name: "Publikumsfragen" }).selectOption("slides");
  await page.getByRole("checkbox", { name: "Fragezeichen" }).check();
  await page.getByRole("button", { name: "Umfrage öffnen" }).click();
  await expect(page.getByText("Umfrage geöffnet", { exact: true })).toBeVisible();
  const hostUrl = page.url();
  const id = new URL(hostUrl).pathname.split("/").at(-1);
  const room = `/api/live/${id}`;
  const share = await page.getByRole("link", { name: /\/survey\// }).getAttribute("href");
  expect(new URL(share!).pathname).toBe(`/survey/${id}`);
  await expect(page.getByRole("img", { name: /QR-Code zum Beitritt/ })).toBeVisible();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query("SELECT expires_at, slide_index FROM rooms WHERE id = $1", [id]);
    expect(rows).toEqual([{ expires_at: null, slide_index: -1 }]);
  } finally { await pool.end(); }
  await page.goto("/decks");
  await expect(page.getByRole("button", { name: "Sitzung öffnen" })).toBeVisible();

  const mobile = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const desktop = await browser.newContext();
  try {
    const [first, second] = await Promise.all([mobile.newPage(), desktop.newPage()]);
    expect((await first.request.get(`${room}/state?slide=3`)).status()).toBe(401);
    for (const guest of [first, second]) {
      await guest.goto(share!);
      await guest.getByRole("button", { name: "Umfrage öffnen" }).click();
      await expect(guest.getByRole("heading", { name: "Was war hilfreich?" })).toBeVisible();
    }

    const next = first.getByRole("link", { name: "Weiter" });
    await first.getByRole("link", { name: "Überspringen" }).click();
    await expect(first.getByRole("heading", { name: "Rückblick" })).toBeFocused();
    await expect(first.getByText("Folie 2 von 4")).toBeVisible();
    await expect(first.getByRole("img", { name: "Blaues Workshop-Bild" })).toBeVisible();
    await first.getByRole("button", { name: "Fragezeichen" }).click();
    await expect(first.getByRole("button", { name: "Fragezeichen" })).toHaveAttribute("aria-pressed", "true");
    expect(await first.getByRole("img", { name: "Blaues Workshop-Bild" }).evaluate((element: HTMLImageElement) => element.decode().then(() => element.naturalWidth))).toBeGreaterThan(0);
    expect((await first.request.get(`${room}/images/${reserve}`)).status()).toBe(404);
    expect((await (await first.request.get(`${room}/state?slide=1`)).json()).slide.title).toBe("Was war hilfreich?");
    expect((await first.request.post(`${room}/answers`, { data: { index: 1, value: [5000, 5000] } })).status()).toBe(409);

    await next.click();
    await expect(first.getByRole("heading", { name: "Nächstes Mal" })).toBeVisible();
    await expect(second.getByRole("heading", { name: "Was war hilfreich?" })).toBeVisible();
    expect((await (await page.request.get(`${room}/state?view=host`)).json()).phase).toBe("lobby");
    await first.getByRole("textbox", { name: "Deine Antwort" }).fill("Mehr Zeit für Fragen");
    await expect(first.getByRole("link", { name: "Überspringen" })).toBeVisible();
    if (process.env.TEST_ARTIFACTS) await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-survey.png`, fullPage: true });
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();
    await first.reload();
    await expect(first.getByRole("heading", { name: "Nächstes Mal" })).toBeVisible();
    await expect(first.getByText("Antwort gespeichert")).toBeVisible();

    await page.goto(hostUrl);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await page.getByRole("button", { name: "Abstimmung schließen" }).click();
    await expect(second.getByText("Die Abstimmung ist geschlossen.")).toBeVisible();
    expect((await second.request.post(`${room}/answers`, { data: { index: 0, value: 0 } })).status()).toBe(409);
    await page.getByRole("button", { name: "Abstimmung öffnen", exact: true }).click();
    await second.getByRole("radio", { name: "Beispiele" }).check();
    await second.getByRole("button", { name: "Antwort senden" }).click();
    await expect(second.getByText("Antwort gespeichert")).toBeVisible();
    await expect(first.getByRole("heading", { name: "Nächstes Mal" })).toBeVisible();

    await next.click();
    await expect(first.getByRole("heading", { name: "Offene Fragen" })).toBeVisible();
    await first.getByLabel("Deine Frage").fill("Wann gibt es den nächsten Workshop?");
    await first.getByRole("button", { name: "Frage einreichen" }).click();
    await expect(first.getByText("Die Frage wurde zur Moderation eingereicht.")).toBeVisible();
    await expect(page.getByText("Zu „Offene Fragen“")).toBeVisible();
    await page.getByRole("button", { name: "Freigeben", exact: true }).click();
    await first.getByRole("button", { name: /Frage hochstimmen/ }).click();
    await expect(first.getByRole("button", { name: /Frage hochstimmen/ })).toHaveAttribute("aria-pressed", "true");
    await first.getByRole("link", { name: "Abschließen" }).click();
    await expect(first.getByRole("heading", { name: "Danke für deine Teilnahme" })).toBeFocused();
    await expect(second.getByRole("heading", { name: "Was war hilfreich?" })).toBeVisible();

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Umfrage schließen" }).click();
    await expect(first.getByRole("heading", { name: "Umfrage geschlossen" })).toBeVisible();
    await second.goto(share!);
    await second.getByRole("button", { name: "Umfrage öffnen" }).click();
    await expect(second.getByRole("alert")).toContainText("Diese Umfrage ist geschlossen");
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain("Mehr Zeit für Fragen");
    expect(csv).toContain("Wann gibt es den nächsten Workshop?");
    expect(csv).toContain('"Publikumsreaktion";"3";"Rückblick";"Fragezeichen";"";"1"');
  } finally { await Promise.all([mobile.close(), desktop.close()]); }
});

test("adds video slides and loads only the chosen provider in preview and on the projector", async ({ page, browser }) => {
  const panoptoId = "2f9b4aff-7835-4534-9008-b11e0142c544";
  const sources = [
    { title: "Einstieg mit YouTube", provider: "YouTube", input: "https://youtu.be/M7lc1UVf-VE?si=omit&t=1m5s",
      watch: "https://www.youtube.com/watch?v=M7lc1UVf-VE&t=65", embed: "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1&start=65" },
    { title: "Clip aus Vimeo", provider: "Vimeo", input: "https://vimeo.com/76979871/5e2d1c1e6d?share=copy",
      watch: "https://vimeo.com/76979871/5e2d1c1e6d", embed: "https://player.vimeo.com/video/76979871?h=5e2d1c1e6d&dnt=1" },
    { title: "Clip aus Drive", provider: "Google Drive", input: "https://drive.google.com/file/d/abcdefgh123456789/view?usp=sharing&resourcekey=0-Example",
      watch: "https://drive.google.com/file/d/abcdefgh123456789/view?resourcekey=0-Example",
      embed: "https://drive.google.com/file/d/abcdefgh123456789/preview?resourcekey=0-Example" },
    { title: "Clip aus Panopto", provider: "Panopto", input: `https://workshop.cloud.panopto.eu/Panopto/Pages/Viewer.aspx?id=${panoptoId}&start=15`,
      watch: `https://workshop.cloud.panopto.eu/Panopto/Pages/Viewer.aspx?id=${panoptoId}&start=15`,
      embed: `https://workshop.cloud.panopto.eu/Panopto/Pages/Embed.aspx?id=${panoptoId}&start=15` },
  ];
  const frames: string[] = [];
  await page.context().route(/^https:\/\//u, async (route) => {
    const url = route.request().url();
    frames.push(url);
    if (!sources.some(({ embed }) => url === embed)) return route.abort();
    await route.fulfill({ contentType: "text/html", body: "<!doctype html><h1>Testplayer bereit</h1>" });
  });
  await newHost(page);
  const invalidSources = ["https://example.test/video", "http://youtu.be/M7lc1UVf-VE", "https://youtu.be:8443/M7lc1UVf-VE",
    "https://www.youtube.com.example.test/watch?v=M7lc1UVf-VE", "https://youtu.be/M7lc1UVf-VE/extra"];
  for (const videoUrl of invalidSources) {
    expect(slideSchema.safeParse({ type: "video", title: "Video", videoUrl }).success).toBe(false);
  }
  const invalid = { type: "video", title: "Video", videoUrl: invalidSources[0] };
  expect((await page.request.post("/api/decks", { data: { title: "Ungültiger Link", slides: [invalid] } })).status()).toBe(400);

  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Videofolie", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Medien im Workshop");
  const title = page.getByRole("textbox", { name: "Folientitel", exact: true });
  const link = page.getByRole("textbox", { name: "Videolink", exact: true });
  const previewButton = page.getByRole("button", { name: "Vorschau", exact: true });
  await title.fill(sources[0].title);
  await link.fill(invalid.videoUrl);
  await previewButton.click();
  await expect(page.getByRole("region", { name: "Unfertige Folie" })).toContainText("Füge einen gültigen HTTPS-Link");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  for (const [index, source] of sources.entries()) {
    if (index) {
      await page.getByRole("button", { name: "Folie hinzufügen" }).click();
      await page.getByRole("button", { name: "Videofolie", exact: true }).click();
      await title.fill(source.title);
    }
    await link.fill(source.input);
    await expect(page.getByRole("button", { name: `Video von ${source.provider} laden` })).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
  }
  expect(frames).toEqual([]);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();
  await previewButton.click();
  const projectorPreview = page.getByRole("region", { name: "Beamer-Vorschau" });
  await page.getByRole("combobox", { name: "Folie", exact: true }).selectOption("0");
  await projectorPreview.getByRole("button", { name: "Video von YouTube laden" }).click();
  await expect(projectorPreview.frameLocator("iframe").getByRole("heading", { name: "Testplayer bereit" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Teilnahme-Vorschau" })).toContainText("Das Video wird in der Beameransicht gezeigt.");
  expect(frames).toEqual([sources[0].embed]);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const code = await page.locator(".room-pill strong").innerText();
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const [screen] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Beameransicht" }).click(),
  ]);
  const mobile = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  try {
    const guest = await mobile.newPage();
    await join(guest, code);
    for (const [index, source] of sources.entries()) {
      await page.getByRole("button", { name: index ? "Nächste Folie" : "Erste Folie öffnen" }).click();
      await expect(screen.getByRole("heading", { name: source.title })).toBeVisible();
      await expect(guest.getByRole("heading", { name: source.title })).toBeVisible();
      const state = await (await guest.request.get(`${room}/state`)).json();
      expect(state).toMatchObject({
        slide: { type: "video", title: source.title }, acceptsAnswers: false,
      });
      expect(state.slide).not.toHaveProperty("videoUrl");
      await expect(guest.locator("iframe")).toHaveCount(0);
      await expect(page.locator("iframe")).toHaveCount(0);
      await expect(screen.locator("iframe")).toHaveCount(0);
      await expect(screen.getByRole("link", { name: `Bei ${source.provider} öffnen` })).toHaveAttribute("href", source.watch);
      expect(frames).toHaveLength(index + 1);
      if (index === 0 && process.env.TEST_ARTIFACTS) {
        await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-video.png`, fullPage: true });
      }
      await screen.getByRole("button", { name: `Video von ${source.provider} laden` }).click();
      const frame = screen.locator("iframe");
      await expect(frame).toHaveAttribute("src", source.embed);
      await expect(frame).toHaveAttribute("referrerpolicy", "origin");
      await expect(screen.frameLocator("iframe").getByRole("heading", { name: "Testplayer bereit" })).toBeVisible();
      const bounds = await frame.boundingBox();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(screen.viewportSize()!.height);
      expect(frames.at(-1)).toBe(source.embed);
    }
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    await expect(screen.locator("iframe")).toHaveCount(0);
  } finally { await mobile.close(); }
});

test("adds a participation slide and can show its instructions without disturbing a vote", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Abstimmung", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Workshop mit Gästen");
  await page.getByLabel("Frage", { exact: true }).fill("Welcher Schwerpunkt?");
  await page.getByLabel("Option 1", { exact: true }).fill("Planung");
  await page.getByLabel("Option 2", { exact: true }).fill("Austausch");

  const addSlide = page.getByRole("button", { name: "Folie hinzufügen" });
  await addSlide.click();
  await page.getByRole("button", { name: "Teilnahmefolie", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Folientitel", exact: true });
  await expect(title).toHaveValue("So nimmst du teil");
  await title.fill("Mitmachen nach der Pause");
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const demo = page.getByRole("region", { name: "Beamer-Vorschau" });
  await expect(demo.getByRole("heading", { name: "Mitmachen nach der Pause" })).toBeVisible();
  await expect(demo).toContainText("Der Raumcode und der QR-Code erscheinen während der Sitzung.");
  await expect(demo.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Teilnahme-Vorschau" })).toContainText("Du bist schon dabei.");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await addSlide.click();
  await page.getByRole("button", { name: "Textfolie", exact: true }).click();
  await title.fill("Zurück zum Workshop");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const code = await page.locator(".room-pill strong").innerText();
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const [screen] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Beameransicht" }).click(),
  ]);
  const mobile = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const lateContext = await browser.newContext();
  try {
    const guest = await mobile.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(guest.getByRole("heading", { name: "Welcher Schwerpunkt?" })).toBeVisible();
    const qr = screen.getByRole("img", { name: `QR-Code zum Beitritt in Raum ${code}` });
    await expect(screen.locator(".screen-code")).toContainText(code);
    await page.getByText("Teilnahmelink und QR-Code", { exact: true }).click();
    await page.getByRole("button", { name: "Raumcode auf dem Beamer ausblenden" }).click();
    await expect(screen.locator(".screen-code")).toHaveCount(0);
    await page.keyboard.press("i");
    const overlay = screen.getByRole("region", { name: "Teilnahmehinweise" });
    await expect(overlay.getByRole("heading", { name: "So nimmst du teil" })).toBeVisible();
    await expect(qr).toBeVisible();
    const url = new URL(`/join/${code}`, page.url()).href;
    await expect(overlay.getByRole("link")).toHaveAttribute("href", url);
    expect((await guest.request.post(`${room}/control`, { data: { action: "hide-instructions", index: 0 } })).status()).toBe(401);
    expect(await (await guest.request.get(`${room}/state`)).json()).not.toHaveProperty("showInstructions");

    await guest.getByRole("radio", { name: "Planung" }).check();
    await guest.getByRole("button", { name: "Antwort senden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    const lateGuest = await lateContext.newPage();
    await lateGuest.goto(url);
    await expect(lateGuest.getByLabel("Raumcode")).toHaveValue(code);
    await lateGuest.getByRole("button", { name: "Beitreten" }).click();
    await expect(lateGuest.getByRole("heading", { name: "Welcher Schwerpunkt?" })).toBeVisible();
    await screen.reload();
    await expect(overlay).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(screen.getByRole("heading", { name: "Welcher Schwerpunkt?" })).toBeVisible();
    await expect(qr).toHaveCount(0);
    await expect(screen.locator(".screen-code")).toHaveCount(0);
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByText("1 Antwort", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Teilnahmehinweise zeigen" }).click();
    await expect(overlay).toBeVisible();
    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Mitmachen nach der Pause" })).toBeVisible();
    await expect(qr).toBeVisible();
    await expect(overlay).toHaveCount(0);
    await expect(screen.locator(".screen-code")).toHaveCount(0);
    await expect(lateGuest.getByText("Du bist schon dabei.")).toBeVisible();
    await expect(lateGuest.getByRole("img")).toHaveCount(0);
    await expect(lateGuest.getByRole("button", { name: "Antwort senden" })).toHaveCount(0);
    if (process.env.TEST_ARTIFACTS) await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-instructions.png`, fullPage: true });

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("heading", { name: "Zurück zum Workshop" })).toBeVisible();
    await expect(qr).toHaveCount(0);
    expect(await (await screen.request.get(`${room}/state?view=screen`)).json()).toMatchObject({ code: null, index: 2 });
  } finally { await Promise.all([mobile.close(), lateContext.close()]); }
});

test("authors a short form and keeps complete submissions private to the host", async ({ page, browser }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Kurzformular", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Workshop-Check-in");
  await page.getByLabel("Folientitel", { exact: true }).fill("Deine Angaben");
  const field = (number: number) => page.getByRole("group", { name: `Feld ${number}`, exact: true });
  const addField = page.getByRole("button", { name: "Feld hinzufügen" });
  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(inline.getByText("Gib Feld 1 eine Beschriftung.")).toBeVisible();
  await expect(inline.getByRole("button", { name: "Formular absenden" })).toHaveCount(0);
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  await expect(page.getByRole("region", { name: "Unfertige Folie" })).toContainText("Gib Feld 1 eine Beschriftung.");
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  await field(1).getByLabel("Beschriftung").fill("Dein Ziel");
  await addField.click();
  await expect(field(2).getByLabel("Beschriftung")).toBeFocused();
  await field(2).getByLabel("Beschriftung").fill("Kontaktadresse");
  await field(2).getByLabel("Feldtyp").selectOption("email");
  await field(2).getByLabel("Pflichtfeld").uncheck();
  await addField.click();
  await field(3).getByLabel("Beschriftung").fill("Format");
  await field(3).getByLabel("Feldtyp").selectOption("single");
  await field(3).getByLabel("Option 1", { exact: true }).fill("Vor Ort");
  await field(3).getByLabel("Option 2", { exact: true }).fill("Online");
  await addField.click();
  await field(4).getByLabel("Beschriftung").fill("Themen");
  await field(4).getByLabel("Feldtyp").selectOption("multiple");
  await field(4).getByLabel("Option 1", { exact: true }).fill("Planung");
  await field(4).getByLabel("Option 2", { exact: true }).fill("Umsetzung");
  await expect(addField).toBeDisabled();
  await field(4).getByRole("button", { name: "Option hinzufügen" }).click();
  await field(4).getByLabel("Option 3", { exact: true }).fill("Auswertung");

  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Kurzformular", exact: true }).click();
  await page.getByLabel("Folientitel", { exact: true }).fill("Terminwunsch");
  await field(1).getByLabel("Beschriftung").fill("Wunschtermin");
  await field(1).getByLabel("Feldtyp").selectOption("date");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Präsentation gespeichert.")).toBeVisible();
  const deckPath = new URL(page.url()).pathname;
  await page.reload();
  await page.getByRole("region", { name: "Folien", exact: true }).getByRole("button", { name: /Deine Angaben/ }).click();
  await expect(field(2).getByLabel("Feldtyp")).toHaveValue("email");
  await expect(field(2).getByLabel("Pflichtfeld")).not.toBeChecked();
  await expect(field(4).getByLabel("Option 3", { exact: true })).toHaveValue("Auswertung");

  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  const inlineSubmit = inline.getByRole("button", { name: "Formular absenden" });
  await expect(inlineSubmit).toBeDisabled();
  await inline.getByRole("textbox", { name: /Dein Ziel/ }).fill("Beitrag im Editor");
  await inline.getByRole("combobox", { name: /Format/ }).selectOption("1");
  await inline.getByRole("checkbox", { name: "Auswertung" }).check();
  await inlineSubmit.click();
  await expect(inline.getByText("1 Einsendung", { exact: true })).toBeVisible();
  await inline.getByText("Einsendung 1", { exact: true }).click();
  await expect(inline.getByText("Beitrag im Editor", { exact: true })).toBeVisible();
  await expect(inline.getByText("Online", { exact: true })).toBeVisible();
  await inline.getByRole("button", { name: "Beispieldaten anzeigen", exact: true }).click();
  await expect(inline.getByText("Beitrag im Editor", { exact: true })).toHaveCount(0);
  expect(await (await page.request.get(`/api${deckPath}/sessions`)).json()).toEqual([]);

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const rehearsal = page.getByRole("region", { name: "Teilnahme-Vorschau" });
  const demoProjector = page.getByRole("region", { name: "Beamer-Vorschau" });
  const submit = rehearsal.getByRole("button", { name: "Formular absenden" });
  await expect(submit).toBeDisabled();
  await rehearsal.getByRole("textbox", { name: /Dein Ziel/ }).fill("Testziel");
  await rehearsal.getByRole("combobox", { name: /Format/ }).selectOption("0");
  await expect(submit).toBeDisabled();
  await rehearsal.getByRole("checkbox", { name: "Planung" }).check();
  await submit.click();
  await expect(rehearsal.getByText("Antwort gespeichert")).toBeVisible();
  await expect(demoProjector).toContainText("Die Ergebnisse sind nur für den Host sichtbar.");
  await expect(demoProjector).not.toContainText("Testziel");
  expect(await (await page.request.get(`/api${deckPath}/sessions`)).json()).toEqual([]);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor-form.png`, fullPage: true });

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const code = await page.locator(".room-pill strong").innerText();
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const [screen] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Beameransicht" }).click(),
  ]);
  const audience = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  try {
    const guest = await audience.newPage();
    await join(guest, code);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(guest.getByRole("heading", { name: "Deine Angaben" })).toBeVisible();
    await expect(screen.getByText("Fülle das Kurzformular auf deinem Gerät aus.")).toBeVisible();
    const send = (index: number, fields: unknown[]) => guest.request.post(`${room}/answers`, { data: { index, value: { fields } } });
    expect((await send(0, [null, null, 0, [0]])).status()).toBe(400);
    expect((await send(0, ["Ein Ziel", "ungültig", 0, [0]])).status()).toBe(400);
    expect((await send(0, ["Ein Ziel", null, 2, [0]])).status()).toBe(400);
    expect((await send(0, ["Ein Ziel", null, 0, [0, 0]])).status()).toBe(400);
    expect((await send(0, ["a".repeat(201), null, 0, [0]])).status()).toBe(400);
    await guest.getByRole("textbox", { name: /Dein Ziel/ }).fill("=2+2");
    const contact = guest.getByRole("textbox", { name: /Kontaktadresse/ });
    await contact.fill("keine-adresse");
    await contact.blur();
    await expect(guest.getByText("Gib eine gültige E-Mail-Adresse ein.")).toBeVisible();
    await contact.fill("workshop@example.test");
    await guest.getByRole("combobox", { name: /Format/ }).selectOption("0");
    await guest.getByRole("checkbox", { name: "Auswertung" }).check();
    await guest.getByRole("checkbox", { name: "Planung" }).check();
    if (process.env.TEST_ARTIFACTS) await guest.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-form.png`, fullPage: true });
    await guest.getByRole("button", { name: "Formular absenden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    expect((await send(0, ["  =2+2  ", "workshop@example.test", 0, [2, 0]])).status()).toBe(204);
    expect((await send(0, ["Andere Antwort", null, 0, [1]])).status()).toBe(409);
    await page.getByText("Einsendung 1", { exact: true }).click();
    await expect(page.getByText("workshop@example.test", { exact: true })).toBeVisible();
    expect((await page.request.post(`${room}/control`, { data: { action: "reveal", index: 0 } })).status()).toBe(409);
    expect((await guest.request.get(`${room}/state?view=host`)).status()).toBe(401);
    for (const response of [
      await guest.request.get(`${room}/state`),
      await screen.request.get(`${room}/state?view=screen`),
    ]) {
      expect(await response.json()).not.toHaveProperty("formAnswers");
      expect(await response.text()).not.toContain("workshop@example.test");
    }

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    const date = guest.getByLabel(/Wunschtermin/);
    await date.fill("2028-02-29");
    expect((await send(1, ["2026-02-29"])).status()).toBe(400);
    await guest.getByRole("button", { name: "Formular absenden" }).click();
    await expect(guest.getByText("Antwort gespeichert")).toBeVisible();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await page.getByRole("link", { name: "Ergebnisse ansehen" }).click();
    await page.getByText("Einsendung 1", { exact: true }).click();
    await expect(page.getByText("Planung · Auswertung", { exact: true })).toBeVisible();
    expect((await guest.request.get(`${room}/results.csv`)).status()).toBe(401);
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain('"Formular-Einsendung";"Feldnummer";"Formularfeld"');
    expect(csv).toContain(`"'=2+2";"Erfasst";"1";"1";"1";"Dein Ziel"`);
    expect(csv).toContain('"Planung";"Erfasst";"1";"1";"4";"Themen"');
    expect(csv).toContain('"Auswertung";"Erfasst";"1";"1";"4";"Themen"');
    expect(csv).toContain('"2028-02-29";"Erfasst";"1";"1";"1";"Wunschtermin"');
  } finally { await audience.close(); }
});

test("keeps an uploaded image when a field is edited at the same moment", async ({ page }) => {
  await newHost(page);
  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Bildfolie", exact: true }).click();
  await page.route("**/api/images", (r) => r.fulfill({ status: 201, json: { id: "00000000-0000-4000-8000-000000000001" } }));
  await page.getByLabel("Bildbeschreibung").evaluate((field: HTMLInputElement) => {
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const body = await json.call(this);
      if (!this.url.endsWith("/api/images")) return body;
      void (async () => {
        for (let i = 0; i < 20; i++) await null;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Beschreibung");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      })();
      return body;
    };
  });
  await page.locator('input[type="file"]').setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(page.getByRole("img", { name: "Beschreibung" })).toHaveCount(1);
});

test("uploads private images, preserves image coordinates and reveals pin results", async ({ page, browser }) => {
  const image = await sharp({ create: { width: 720, height: 405, channels: 3, background: "#d8edf8" } }).png().toBuffer();
  const map = await sharp({ create: { width: 840, height: 420, channels: 3, background: "#dae8d8" } })
    .composite([{ input: { create: { width: 400, height: 250, channels: 3, background: "#9bc6df" } }, left: 165, top: 65 }])
    .png().toBuffer();
  await newHost(page);
  const type = { "Content-Type": "application/octet-stream" };
  expect((await page.request.post("/api/images", { data: Buffer.from("kein Bild"), headers: type })).status()).toBe(400);

  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByRole("button", { name: "Bildfolie", exact: true }).click();
  await page.getByLabel("Titel der Präsentation").fill("Orte im Workshop");
  await page.getByRole("textbox", { name: "Folientitel", exact: true }).fill("Willkommen im Workshop");
  await page.locator('input[type="file"]').setInputFiles({ name: "einleitung.png", mimeType: "image/png", buffer: image });
  await page.getByLabel("Bildbeschreibung").fill("Hellblaue Fläche als Einführung");
  await page.getByLabel("Bildunterschrift").fill("Einführung");
  const imageId = await page.getByRole("img", { name: "Hellblaue Fläche als Einführung" }).getAttribute("src");
  const duplicate = await page.request.post("/api/images", { data: image, headers: type });
  expect(duplicate.status()).toBe(201);
  expect(imageId).toBe(`/api/images/${(await duplicate.json()).id}`);

  await page.getByRole("button", { name: "Folie hinzufügen" }).click();
  await page.getByRole("button", { name: "Bild markieren", exact: true }).click();
  await page.getByRole("textbox", { name: "Frage", exact: true }).fill("Wo liegt der See?");
  await page.locator('input[type="file"]').setInputFiles({ name: "karte.png", mimeType: "image/png", buffer: map });
  await page.getByLabel("Bildbeschreibung").fill("Einfache Karte mit einem See");
  const mapImg = page.getByRole("img", { name: "Einfache Karte mit einem See" });
  const mapId = (await mapImg.getAttribute("src"))!.split("/").at(-1)!;
  await page.getByRole("button", { name: "Zielbereich festlegen" }).click();
  const firstCorner = page.getByRole("button", { name: "Erste Ecke des Zielbereichs setzen" });
  await expect(firstCorner).toBeVisible();
  const bounds = (await firstCorner.boundingBox())!;
  await firstCorner.click({ position: { x: bounds.width * .2, y: bounds.height * .2 } });
  await page.getByRole("button", { name: "Zweite Ecke des Zielbereichs setzen" }).click({ position: { x: bounds.width * .6, y: bounds.height * .65 } });
  await expect(page.getByRole("button", { name: "Zielbereich ändern" })).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/editor-pin.png`, fullPage: true });

  const inline = page.getByRole("region", { name: "Folienvorschau im Editor" });
  await inline.getByRole("button", { name: "Teilnahme testen" }).click();
  await expect(inline.locator(".picture-target")).toHaveCount(0);
  await inline.getByRole("button", { name: "Markierung im Bild setzen" }).press("Enter");
  await inline.getByRole("button", { name: "Antwort senden" }).click();
  await expect(inline.getByText("1 Markierung · 1 im Zielbereich", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const preview = page.getByRole("region", { name: "Beamer-Vorschau" });
  await expect(preview.getByRole("img", { name: "Einfache Karte mit einem See" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Beispielantworten" }).check();
  await expect(preview.locator(".picture-mark")).toHaveCount(0);
  await page.getByRole("button", { name: "Markierungen freigeben" }).click();
  await expect(preview.locator(".picture-mark")).toHaveCount(3);
  await page.getByRole("button", { name: "Zurück zum Editor" }).click();

  const outsiders = await browser.newContext();
  try {
    const outsider = await outsiders.newPage();
    await newHost(outsider);
    expect((await outsider.request.get(`/api/images/${mapId}`)).status()).toBe(404);
    expect((await outsider.request.post("/api/decks", { data: { title: "Test", slides: [
      { type: "image", title: "Test", imageId: mapId, imageAlt: "Fremdes Bild" },
    ] } })).status()).toBe(400);
  } finally { await outsiders.close(); }

  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.waitForURL(/\/host\//);
  const room = `/api/live/${new URL(page.url()).pathname.split("/").at(-1)}`;
  const code = await page.locator(".room-pill strong").innerText();
  const screenPromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Beameransicht" }).click();
  const screen = await screenPromise;
  const alice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const bob = await browser.newContext();
  try {
    const first = await alice.newPage();
    const second = await bob.newPage();
    await Promise.all([join(first, code), join(second, code)]);
    await page.getByRole("button", { name: "Erste Folie öffnen" }).click();
    await expect(first.getByRole("img", { name: "Hellblaue Fläche als Einführung" })).toBeVisible();
    await expect(screen.getByText("Einführung", { exact: true })).toBeVisible();
    await expect(first.getByRole("button", { name: "Antwort senden" })).toHaveCount(0);
    expect((await first.request.get(`/api/images/${mapId}`)).status()).toBe(401);
    expect((await first.request.get(`${room}/images/${mapId}`)).status()).toBe(404);

    await page.getByRole("button", { name: "Nächste Folie" }).click();
    await expect(screen.getByRole("img", { name: "Einfache Karte mit einem See" })).toBeVisible();
    expect((await first.request.get(`${room}/images/${mapId}`)).headers()["content-type"]).toContain("image/webp");
    const pick = first.getByRole("button", { name: "Markierung im Bild setzen" });
    await expect(pick).toBeVisible();
    const mobileRect = (await pick.boundingBox())!;
    const pictureRect = (await first.getByRole("img", { name: "Einfache Karte mit einem See" }).boundingBox())!;
    expect(mobileRect).toEqual(pictureRect);
    await pick.tap({ position: { x: mobileRect.width * .38, y: mobileRect.height * .44 } });
    await first.getByRole("button", { name: "Antwort senden" }).click();
    await expect(first.getByText("Markierung gespeichert")).toBeVisible();
    const before = await (await first.request.get(`${room}/state`)).json();
    expect(before.slide).not.toHaveProperty("target");
    expect(before.ownPin.x).toBeGreaterThan(3600);
    expect(before.ownPin.x).toBeLessThan(4000);
    await first.reload();
    await expect(first.locator(".picture-mark")).toBeVisible();

    const keyboard = second.getByRole("button", { name: "Markierung im Bild setzen" });
    await keyboard.press("Shift+ArrowRight");
    await keyboard.press("Shift+ArrowRight");
    await expect(second.getByText("70 % von links, 50 % von oben")).toBeVisible();
    await second.getByRole("button", { name: "Antwort senden" }).click();
    await expect(second.getByText("Markierung gespeichert")).toBeVisible();
    expect((await (await screen.request.get(`${room}/state?view=screen`)).json()).results).toBeUndefined();
    await page.getByRole("button", { name: "Ergebnisse freigeben" }).click();
    await expect(screen.getByText("2 Markierungen · 1 im Zielbereich")).toBeVisible();
    await expect(screen.locator(".picture-mark")).toHaveCount(2);
    await expect(first.getByText("Deine Markierung liegt im Zielbereich.")).toBeVisible();
    await expect(second.getByText("Deine Markierung liegt außerhalb des Zielbereichs.")).toBeVisible();
    if (process.env.TEST_ARTIFACTS) {
      await first.screenshot({ path: `${process.env.TEST_ARTIFACTS}/guest-pin.png`, fullPage: true });
      await screen.screenshot({ path: `${process.env.TEST_ARTIFACTS}/projector-pin.png`, fullPage: true });
    }

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sitzung beenden" }).click();
    await expect(screen.getByRole("heading", { name: "Sitzung beendet" })).toBeVisible();
    const csv = await (await page.request.get(`${room}/results.csv`)).text();
    expect(csv).toContain('"Im Zielbereich";"1"');
    expect(csv).toContain('"x 70 % · y 50 %";"Außerhalb des Zielbereichs";"1"');
    expect((await first.request.get(`${room}/images/${mapId}`)).status()).toBe(404);
  } finally { await Promise.all([alice.close(), bob.close()]); }
});

import { inflateRawSync } from "node:zlib";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import type { LiveState } from "../src/shared/model";
import type { ParticipantResults } from "../src/shared/participant-results";
import { signIn } from "./sign-in";

const artifacts = process.env.TEST_ARTIFACTS;
const quiz = (title: string, scoring?: string) => ({ type: "quiz", title, options: ["Richtig", "Falsch"], correctIndex: 0, seconds: 60, scoring });

async function openRoom(page: Page, deck: object) {
  const created = await page.request.post("/api/decks", { data: deck });
  expect(created.status()).toBe(201);
  const { id: deckId } = await created.json();
  const { id } = await (await page.request.post(`/api/decks/${deckId}/rooms`)).json();
  const room = `/api/live/${id}`;
  const state = async (view = "host", from: APIRequestContext = page.request): Promise<LiveState> =>
    (await from.get(`${room}/state?view=${view}`)).json();
  const code = (await state()).code!;
  return {
    id, deckId, room, state, code,
    async control(action: string, target?: number) {
      const { index } = await state();
      expect((await page.request.post(`${room}/control`, { data: { action, index, target } })).status()).toBe(204);
    },
    async join() {
      const guest = await request.newContext({ baseURL: test.info().project.use.baseURL });
      expect((await guest.post("/api/live/join", { data: { code } })).ok()).toBe(true);
      return guest;
    },
  };
}

/** Reads the text of every worksheet from a ZIP file through its central directory. */
function sheetText(file: Buffer) {
  const text: Record<string, string> = {};
  let entry = file.readUInt32LE(file.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])) + 16);
  while (file.readUInt32LE(entry) === 0x02014b50) {
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => file.readUInt16LE(entry + offset));
    const local = file.readUInt32LE(entry + 42);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const data = file.subarray(start, start + file.readUInt32LE(entry + 20));
    text[file.toString("utf8", entry + 46, entry + 46 + nameLength)] =
      (file.readUInt16LE(entry + 10) ? inflateRawSync(data) : data).toString("utf8");
    entry += 46 + nameLength + extraLength + commentLength;
  }
  return text;
}

test("collects players with nicknames in the quiz lobby and lets the host reset them", async ({ page, browser }) => {
  await signIn(page);
  const live = await openRoom(page, { title: "Pausenquiz", slides: [
    { type: "quiz-lobby", title: "Gleich startet das Quiz" }, quiz("Erste Frage", "fixed"), { type: "leaderboard", title: "Endstand" },
  ] });
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const other = await live.join();
  const rename = (name: string) => other.patch(`${live.room}/participant`, { data: { name } });
  try {
    const screen = await page.context().newPage();
    await screen.goto(`/screen/${live.id}`);
    const phone = await phoneContext.newPage();
    await phoneContext.request.post("/api/live/join", { data: { code: live.code } });
    await phone.goto(`/live/${live.id}`);
    await phone.getByRole("textbox", { name: "Dein Spitzname" }).fill("  Quiz   Fuchs ");
    if (artifacts) await phone.screenshot({ path: `${artifacts}/nickname-phone.png`, fullPage: true });
    await phone.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(phone.getByRole("region", { name: "Dein Spitzname" })).toContainText("Quiz Fuchs");
    const players = (view: Page) => view.getByRole("list", { name: "Wer dabei ist" }).getByRole("listitem");
    await expect(players(screen)).toHaveText(["Gast 1", "Quiz Fuchs"]);

    expect((await rename("quiz fuchs")).status()).toBe(409);
    for (const name of ["Gast 2", "Arschloch", " \u200b ", "x".repeat(41)]) expect((await rename(name)).status(), name).toBe(400);
    expect((await rename("Unpassend")).status()).toBe(204);

    await page.goto(`/host/${live.id}`);
    await page.getByText("Teilnehmende (2)").click();
    await page.getByRole("button", { name: "Namen „Unpassend“ zurücksetzen" }).click();
    await expect(players(screen)).toHaveText(["Gast 1", "Quiz Fuchs"]);
    expect((await other.post(`${live.room}/participants/2/reset-name`)).ok()).toBe(false);
    if (artifacts) await screen.screenshot({ path: `${artifacts}/lobby-projector.png`, animations: "disabled" });

    await live.control("next");
    await expect(screen.getByRole("heading", { name: "Gleich startet das Quiz" })).toBeVisible();
    await expect(players(screen)).toHaveCount(2);
    if (artifacts) await screen.screenshot({ path: `${artifacts}/quiz-lobby-projector.png`, animations: "disabled" });
    if (artifacts) await page.screenshot({ path: `${artifacts}/quiz-lobby-host.png`, fullPage: true, animations: "disabled" });
    expect((await live.state("guest", other)).participants).toBeUndefined();

    await page.getByRole("button", { name: "Quiz starten", exact: true }).click();
    await expect(screen.getByRole("timer")).toBeVisible();
    expect((await live.state("screen")).participants).toBeUndefined();
    await phone.getByRole("radio", { name: "Richtig", exact: true }).check();
    await phone.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(phone.getByText("Antwort gespeichert")).toBeVisible();
    await live.control("reveal");
    await expect(phone.locator(".quiz-feedback")).toContainText("+1.000 Punkte");
    await live.control("next");
    const winner = screen.getByRole("list", { name: "Quizplatzierungen" }).getByRole("listitem").first();
    await expect(winner).toContainText("Quiz Fuchs");
    await expect(winner).toContainText("1.000 Punkte");
    if (artifacts) { await screen.waitForTimeout(2500); await screen.screenshot({ path: `${artifacts}/leaderboard-names.png` }); }

    // Results shared beyond the room and the table per person do not carry nicknames.
    await live.control("end");
    const { link } = await (await page.request.put(`${live.room}/result-share`, { data: { indices: [2] } })).json();
    const reader = await phoneContext.newPage();
    await reader.goto(`/results/${live.id}#${link.token}`);
    await expect(reader.getByRole("list", { name: "Quizplatzierungen" })).toContainText("Gast 2");
    await expect(reader.getByText("Quiz Fuchs")).toHaveCount(0);
    const results: ParticipantResults = await (await page.request.get(`${live.room}/participant-results`)).json();
    expect(results.named).toBe(false);
    expect(results.participants.map(({ name, points }) => [name, points])).toEqual([["Gast 1", 0], ["Gast 2", 1000]]);
  } finally { await Promise.all([phoneContext.close(), other.dispose()]); }
});

test("shows a whole class on the projector without scrolling", async ({ page }) => {
  await signIn(page);
  const live = await openRoom(page, { title: "Klassenquiz", slides: [{ type: "quiz-lobby", title: "Gleich startet das Quiz" }, quiz("Frage")] });
  const guests = await Promise.all(Array.from({ length: 32 }, () => live.join()));
  try {
    await Promise.all(guests.map((guest, index) => guest.patch(`${live.room}/participant`, { data: { name: `Spielerin ${index + 1}` } })));
    await live.control("next");
    await page.goto(`/screen/${live.id}`);
    const players = page.getByRole("list", { name: "Wer dabei ist" }).getByRole("listitem");
    await expect(players).toHaveCount(32);
    if (artifacts) await page.screenshot({ path: `${artifacts}/quiz-lobby-class.png`, animations: "disabled" });
    await expect(players.last()).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".big-code")).toBeInViewport({ ratio: 1 });
  } finally { await Promise.all(guests.map((guest) => guest.dispose())); }
});

test("asks for names before answering and exports results per person to Excel", async ({ page, browser }) => {
  await signIn(page);
  const live = await openRoom(page, { title: "Lernkontrolle",
    settings: { questions: "always", moderateQuestions: true, results: "manual", participantNames: true },
    slides: [quiz("Wie heißt die Hauptstadt?"), { type: "open", title: "Was ist offen?", maxResponses: 2, reviewResponses: false },
      { type: "scale", title: "Wie sicher bist du?", statements: ["Thema"], min: 1, max: 5, allowSkip: false }] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const other = await live.join();
  try {
    await live.control("next");
    const send = (index: number, value: unknown) => other.post(`${live.room}/answers`, { data: { index, value } });
    expect((await send(0, 1)).status()).toBe(409);
    // Real names may repeat, so a refusal never reveals who else is there.
    for (const guest of [other, context.request]) {
      await guest.post("/api/live/join", { data: { code: live.code } });
    }
    expect((await other.patch(`${live.room}/participant`, { data: { name: "Ada Beispiel" } })).status()).toBe(204);
    expect((await send(0, 1)).status()).toBe(204);

    const phone = await context.newPage();
    await phone.goto(`/live/${live.id}`);
    const name = phone.getByRole("textbox", { name: "Dein Name" });
    await expect(name).toBeVisible();
    await expect(phone.getByText("spätestens 30 Tage nach dem Ende")).toBeVisible();
    await expect(phone.getByRole("radio")).toHaveCount(0);
    if (artifacts) await phone.screenshot({ path: `${artifacts}/name-gate-phone.png`, fullPage: true });
    await name.fill("Ada Beispiel");
    await phone.getByRole("button", { name: "Weiter", exact: true }).click();
    await phone.getByRole("radio", { name: "Richtig", exact: true }).check();
    await phone.getByRole("button", { name: "Antwort senden", exact: true }).click();
    await expect(phone.getByText("Antwort gespeichert")).toBeVisible();
    await live.control("next");
    expect((await send(1, "=1+1")).status()).toBe(204);
    expect((await page.request.get(`${live.room}/participant-results`)).status()).toBe(409);
    expect((await page.request.get(`/api/decks/${live.deckId}/results.xlsx`)).status()).toBe(409);
    await live.control("end");
    for (const path of ["participant-results", "results.xlsx"]) expect((await other.get(`${live.room}/${path}`)).ok()).toBe(false);

    await page.goto(`/host/${live.id}`);
    await page.getByRole("link", { name: "Ergebnisse pro Person" }).click();
    const rows = page.getByRole("region", { name: "Antworten aller Teilnehmenden" }).getByRole("row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText(/Ada Beispiel2 von 30Falsch: Falsch=1\+1/u);
    await expect(rows.nth(2)).toContainText(/Ada Beispiel1 von 3.*Richtig: Richtig/u);
    if (artifacts) await page.screenshot({ path: `${artifacts}/participant-results.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Excel herunterladen" }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/u);
    if (artifacts) await download.saveAs(`${artifacts}/session.xlsx`);

    await page.request.post(`/api/decks/${live.deckId}/rooms`);
    await page.goto(`/decks/${live.deckId}/sessions`);
    await expect(page.getByRole("link", { name: "Alle Sitzungen als Excel" })).toBeVisible();
    const workbook = await page.request.get(`/api/decks/${live.deckId}/results.xlsx`);
    expect(workbook.headers()["content-type"]).toContain("spreadsheetml");
    const parts = sheetText(await workbook.body());
    expect(Object.keys(parts).filter((path) => path.startsWith("xl/worksheets/sheet"))).toHaveLength(2);
    const content = Object.values(parts).join("");
    for (const text of ["Ada Beispiel", "=1+1", "Lernkontrolle"]) expect(content).toContain(text);
    expect(content).not.toContain("<f>");
  } finally { await Promise.all([context.close(), other.dispose()]); }
});

test("keeps form answers out of anonymous results and presents slides beyond the hundredth", async ({ page }) => {
  await signIn(page);
  const slides = [{ type: "form", title: "Kontakt", fields: [{ kind: "text", label: "Name", required: true }] },
    ...Array.from({ length: 149 }, (_, index) => ({ type: "text", title: `Seite ${index + 2}`, body: "" })),
    { type: "open", title: "Ganz hinten", reviewResponses: false }];
  const live = await openRoom(page, { title: "Langer Kurs", slides });
  const guest = await live.join();
  try {
    expect((await live.state("guest", guest)).participant).toBeUndefined();
    expect((await guest.patch(`${live.room}/participant`, { data: { name: "Ada" } })).status()).toBe(409);
    await live.control("next");
    const { slide } = await live.state("guest", guest);
    expect(slide!.type).toBe("form");
    expect((await guest.post(`${live.room}/answers`, { data: { index: 0, value: { fields: ["Geheime Person"] } } })).status()).toBe(204);
    await live.control("jump", 150);
    expect((await guest.post(`${live.room}/answers`, { data: { index: 150, value: "Angekommen" } })).status()).toBe(204);
    await live.control("end");
    await page.goto(`/host/${live.id}?slide=150`);
    await expect(page.getByText("Angekommen", { exact: true })).toBeVisible();
    const results = await (await page.request.get(`${live.room}/participant-results`)).text();
    expect(results).toContain("Ausgefüllt");
    expect(results).toContain("Angekommen");
    expect(results).not.toContain("Geheime Person");
    expect((await page.request.post("/api/decks", { data: { title: "Zu lang", slides: Array.from({ length: 201 }, () => slides[1]) } })).status()).toBe(400);
  } finally { await guest.dispose(); }
});

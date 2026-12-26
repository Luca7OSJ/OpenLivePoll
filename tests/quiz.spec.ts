import "dotenv/config";
import { readFile } from "node:fs/promises";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import pg from "pg";
import { quizSpeedPoints, type LiveState } from "../src/shared/model";
import { quizTrackIds } from "../src/shared/quiz-music";
import { signIn } from "./sign-in";

const artifacts = process.env.TEST_ARTIFACTS;

async function openRoom(page: Page, deck: object) {
  const created = await page.request.post("/api/decks", { data: deck });
  expect(created.status()).toBe(201);
  const { id: deckId } = await created.json();
  const { id } = await (await page.request.post(`/api/decks/${deckId}/rooms`)).json();
  const room = `/api/live/${id}`;
  const state = async (view = "host", from: APIRequestContext = page.request): Promise<LiveState> =>
    (await from.get(`${room}/state?view=${view}`)).json();
  const { code } = await state();
  return {
    id, deckId, room, state,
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

const quiz = (title: string) => ({ type: "quiz", title, options: ["Richtig", "Falsch"], correctIndex: 0, seconds: 60 });

test("rewards the time left on the clock", () => {
  expect(quizSpeedPoints(30, 30_000)).toBe(1000);
  expect(quizSpeedPoints(30, 15_000)).toBe(750);
  expect(quizSpeedPoints(30, 0)).toBe(500);
  expect(quizSpeedPoints(30, 45_000)).toBe(1000);
});

test("starts quiz questions on opening, scores speed and shows each participant their result", async ({ page, browser }) => {
  await signIn(page);
  const live = await openRoom(page, { title: "Tempoquiz", slides: [
    { type: "text", title: "Los geht es", body: "" }, quiz("Erste Frage"), { type: "leaderboard", title: "Zwischenstand" },
    quiz("Zweite Frage"), { type: "leaderboard", title: "Endstand" },
  ] });
  const fast = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const contexts = [fast, await browser.newContext(), await browser.newContext()];
  const guests = contexts.map(({ request }) => request);
  const code = (await live.state()).code!;
  for (const guest of guests) expect((await guest.post("/api/live/join", { data: { code } })).ok()).toBe(true);
  const answer = async (guest: number, index: number, value: number) =>
    expect((await guests[guest].post(`${live.room}/answers`, { data: { index, value } })).status()).toBe(204);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  // Moves the running countdown so that a later answer does not need a real wait.
  const elapse = (seconds: number) => pool.query("UPDATE rooms SET deadline = deadline - make_interval(secs => $2) WHERE id = $1", [live.id, seconds]);
  try {
    const screen = await page.context().newPage();
    await screen.goto(`/screen/${live.id}`);
    const phones = await Promise.all(contexts.map((context) => context.newPage()));
    for (const phone of phones) await phone.goto(`/live/${live.id}`);
    await live.control("next");
    expect((await live.state()).deadline).toBeNull();
    await live.control("next");
    const opened = await live.state();
    expect(opened.acceptsAnswers).toBe(true);
    expect(Date.parse(opened.deadline!) - Date.parse(opened.serverTime)).toBeGreaterThan(55_000);
    await expect(screen.getByRole("timer")).toBeVisible();
    await expect(phones[0].getByRole("radio", { name: "Richtig", exact: true })).toBeEnabled();

    // Leaving and returning keeps the same countdown.
    await live.control("previous");
    await live.control("next");
    expect((await live.state()).deadline).toBe(opened.deadline);

    await answer(0, 1, 0);
    await elapse(40);
    await answer(1, 1, 0);
    expect((await live.state("guest", guests[0])).answerPoints).toBeUndefined();
    await live.control("reveal");
    const [quick, slow, missed] = await Promise.all(guests.map((guest) => live.state("guest", guest)));
    expect(quick.answerPoints).toBeGreaterThan(900);
    expect(slow.answerPoints).toBeGreaterThanOrEqual(500);
    expect(slow.answerPoints).toBeLessThan(700);
    expect(missed.answerPoints).toBeUndefined();
    const feedback = (phone: Page) => phone.locator(".quiz-feedback");
    await expect(feedback(phones[0])).toContainText("Deine Antwort war richtig.");
    await expect(feedback(phones[0])).toContainText(`+${quick.answerPoints} Punkte`);
    await expect(feedback(phones[2])).toContainText("Du hast nicht geantwortet.");
    if (artifacts) await phones[0].screenshot({ path: `${artifacts}/quiz-correct.png`, animations: "disabled" });

    await live.control("next");
    const board = screen.getByRole("list", { name: "Quizplatzierungen" }).getByRole("listitem");
    await expect(board.first()).toContainText("Gast 1");
    expect((await live.state("screen")).leaderboard!.every(({ previous }) => previous === undefined)).toBe(true);
    if (artifacts) for (const step of [1, 2, 3]) {
      await screen.waitForTimeout(450);
      await screen.screenshot({ path: `${artifacts}/leaderboard-first-${step}.png` });
    }

    await live.control("next");
    await answer(1, 3, 0);
    await answer(0, 3, 1);
    await live.control("reveal");
    await expect(feedback(phones[0])).toContainText("Deine Antwort war falsch.");
    await expect(feedback(phones[0])).toContainText("0 Punkte");
    if (artifacts) await phones[0].screenshot({ path: `${artifacts}/quiz-wrong.png`, animations: "disabled" });
    await live.control("next");
    const { leaderboard } = await live.state("screen");
    expect(leaderboard).toEqual([
      { number: 2, name: "Gast 2", score: expect.any(Number), place: 1, previous: { score: slow.answerPoints, place: 2 } },
      { number: 1, name: "Gast 1", score: quick.answerPoints, place: 2, previous: { score: quick.answerPoints, place: 1 } },
    ]);
    await expect(board.first()).toContainText("1 Platz aufgestiegen");
    if (artifacts) for (const step of [1, 2, 3, 4]) {
      await screen.screenshot({ path: `${artifacts}/leaderboard-climb-${step}.png` });
      await screen.waitForTimeout(550);
    }
    await expect(board.first().locator(".leaderboard-score [aria-hidden]")).toHaveText(`${leaderboard![0].score.toLocaleString("de-DE")} Punkte`);

    await screen.emulateMedia({ reducedMotion: "reduce" });
    await screen.reload();
    await expect(board).toHaveCount(2);
    expect(await screen.locator(".leaderboard").evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  } finally {
    await pool.end();
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("plays bundled or uploaded music on the projector while a quiz question is open", async ({ page, browser }) => {
  await signIn(page);
  for (const track of quizTrackIds) {
    const file = await page.request.get(`/music/${track}.mp3`);
    expect(file.headers()["content-type"]).toBe("audio/mpeg");
  }
  const created = await page.request.post("/api/decks", { data: { title: "Musikquiz", slides: [quiz("Mit Musik"), { type: "text", title: "Pause", body: "" }] } });
  const { id: deckId } = await created.json();
  await page.goto(`/decks/${deckId}`);
  await page.getByText("Live-Einstellungen", { exact: true }).click();
  const group = page.getByRole("group", { name: "Musik für Quizfragen" });
  const select = group.getByRole("combobox");
  await select.selectOption("denkpause");
  await expect(group.getByRole("link", { name: "CC0 1.0" })).toBeVisible();
  if (artifacts) await page.screenshot({ path: `${artifacts}/music-settings.png` });
  const data = async () => (await (await page.request.get(`/api/decks/${deckId}`)).json()).settings?.quizMusic;
  await expect.poll(data).toEqual({ source: "track", track: "denkpause" });

  const picker = page.locator(".quiz-music input[type=file]");
  await picker.setInputFiles({ name: "notizen.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("<html>kein Ton</html>") });
  await expect(page.getByText("Verwende eine Audiodatei im Format MP3, M4A, OGG oder WAV.")).toBeVisible();
  const song = await readFile("public/music/endspurt.mp3");
  await picker.setInputFiles({ name: "Unser Lied.mp3", mimeType: "audio/mpeg", buffer: song });
  await expect(select.locator("option:checked")).toHaveText("Eigene Datei: Unser Lied");
  await expect.poll(data).toMatchObject({ source: "upload", name: "Unser Lied" });
  const { audioId } = await data();
  const path = `/api/audio/${audioId}`;
  const part = await page.request.get(path, { headers: { Range: "bytes=10-19" } });
  expect(part.status()).toBe(206);
  expect(part.headers()["content-range"]).toBe(`bytes 10-19/${song.length}`);
  expect((await part.body()).equals(song.subarray(10, 20))).toBe(true);
  expect((await page.request.get(path, { headers: { Range: `bytes=${song.length}-` } })).status()).toBe(416);
  expect((await (await page.request.get(path)).body()).equals(song)).toBe(true);

  const other = await browser.newContext();
  try {
    const stranger = await other.newPage();
    expect((await stranger.request.get(path)).status()).toBe(401);
    await signIn(stranger);
    expect((await stranger.request.get(path)).status()).toBe(404);
    expect((await stranger.request.post("/api/decks", { data: { title: "Fremde Musik", slides: [quiz("Frage")],
      settings: { questions: "off", moderateQuestions: true, results: "manual", quizMusic: { source: "upload", audioId, name: "Fremd" } } } })).status()).toBe(400);
  } finally { await other.close(); }

  const { id } = await (await page.request.post(`/api/decks/${deckId}/rooms`)).json();
  const control = async (action: string, index: number) =>
    expect((await page.request.post(`/api/live/${id}/control`, { data: { action, index } })).status()).toBe(204);
  const screen = await page.context().newPage();
  // Playwright's own calls count as user activation, so present the tab as untouched.
  await screen.addInitScript(() => Object.defineProperty(navigator, "userActivation", { value: { hasBeenActive: false } }));
  await screen.goto(`/screen/${id}`);
  await screen.getByRole("button", { name: "Musik aktivieren", exact: true }).click();
  const toggle = screen.getByRole("button", { name: "Musik", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const paused = () => screen.locator("audio").evaluate((audio: HTMLAudioElement) => audio.paused);
  await expect.poll(paused).toBe(true);
  if (artifacts) await screen.screenshot({ path: `${artifacts}/music-projector.png` });
  await control("next", -1);
  await expect.poll(paused).toBe(false);
  await toggle.click();
  await expect.poll(paused).toBe(true);
  await toggle.click();
  await expect.poll(paused).toBe(false);
  await control("reveal", 0);
  await expect.poll(paused).toBe(true);
  expect((await (await page.request.get(`/api/live/${id}/state?view=host`)).json()).quizMusic).toBeUndefined();
});

test("gives word cloud terms different colors and directions without overlaps", async ({ page }) => {
  await signIn(page);
  const live = await openRoom(page, { title: "Bunte Wolke", settings: { questions: "off", moderateQuestions: true, results: "live" },
    slides: [{ type: "cloud", title: "Was verbindest du mit dem Studium?", maxWords: 5, reviewResponses: false }] });
  await live.control("next");
  const terms = ["Freiheit", "Lernen", "Freunde", "Prüfungen", "Kaffee", "Mensa", "Neugier", "Stress", "Projekte", "Praxis",
    "Bibliothek", "Teamarbeit", "Zukunft", "Ideen", "Wachstum", "Motivation", "Vorlesung", "Campus", "Austausch", "Kreativität"];
  const voters = await Promise.all(Array.from({ length: 12 }, () => live.join()));
  try {
    await Promise.all(voters.map(async (voter, i) => {
      const value = [...new Set([0, i % 3, i % 6 + 1, i + 5, (i * 7) % 20].map((position) => terms[position]))];
      expect((await voter.post(`${live.room}/answers`, { data: { index: 0, value } })).status()).toBe(204);
    }));
  } finally { await Promise.all(voters.map((voter) => voter.dispose())); }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/screen/${live.id}`);
  const cloud = page.getByRole("list", { name: "Wortwolke" });
  await expect(cloud).toHaveAttribute("data-packed", "true");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await expect.poll(() => cloud.evaluate((element) => {
      const area = element.getBoundingClientRect();
      const boxes = Array.from(element.children, (word) => word.getBoundingClientRect());
      return boxes.length > 6 && boxes.every((box, index) => box.left >= area.left - .5 && box.right <= area.right + .5
        && box.top >= area.top - .5 && box.bottom <= area.bottom + .5 && boxes.slice(0, index).every((other) =>
          box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom));
    })).toBe(true);
    if (artifacts) await page.screenshot({ path: `${artifacts}/colorful-cloud-${width}.png`, animations: "disabled" });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const looks = () => cloud.getByRole("listitem").evaluateAll((words) => words.map((word) => {
    const { color, rotate } = getComputedStyle(word);
    return { color, rotate };
  }));
  await expect.poll(async () => new Set((await looks()).map(({ rotate }) => rotate)).size).toBeGreaterThanOrEqual(3);
  expect(new Set((await looks()).map(({ color }) => color)).size).toBe(8);
  expect(["0deg", "none"]).toContain((await looks())[0].rotate);
});

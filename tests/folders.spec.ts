import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./sign-in";

test.use({ actionTimeout: 8000 });

const content = (title: string) => ({ title, slides: [{ type: "text", title: "Willkommen", body: "Schön, dass ihr da seid." }] });

async function createFolder(page: Page, name: string) {
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await page.getByRole("dialog").getByLabel("Name des Ordners").fill(name);
  await page.getByRole("button", { name: "Ordner erstellen" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("sorts presentations into nested folders and keeps them when a folder is deleted", async ({ page }) => {
  await signIn(page);
  const saved = await (await page.request.post("/api/decks", { data: content("Vorlesung 1") })).json();
  await page.goto("/decks");
  const folders = page.getByRole("list", { name: "Ordner" });
  const deck = (title: string) => page.getByRole("heading", { name: title, exact: true, level: 2 });

  await createFolder(page, "Statistik");
  await expect(page.getByRole("status")).toHaveText("Ordner „Statistik“ erstellt.");
  await createFolder(page, "Archiv");
  await expect(folders.getByRole("link")).toHaveText([/Archiv/, /Statistik/]);

  await page.getByLabel("Optionen für Vorlesung 1").click();
  await page.getByRole("button", { name: "Verschieben" }).click();
  await page.getByRole("dialog").getByLabel("Zielordner").selectOption({ label: "\u00a0\u00a0Statistik" });
  await page.getByRole("dialog").getByRole("button", { name: "Verschieben" }).click();
  await expect(deck("Vorlesung 1")).toHaveCount(0);
  const moved = await (await page.request.get(`/api/decks/${saved.id}`)).json();
  expect(moved.updatedAt).toBe(saved.updatedAt);
  await expect(folders.getByRole("listitem").filter({ hasText: "Statistik" }).locator(".folder-sheet")).toHaveText(["Vorlesung 1"]);
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/folders.png`, fullPage: true });

  await folders.getByRole("link", { name: /Statistik/ }).click();
  await expect(page.getByRole("heading", { name: "Statistik", level: 1 })).toBeVisible();
  await expect(deck("Vorlesung 1")).toBeVisible();
  await createFolder(page, "Übungen");
  await folders.getByRole("link", { name: /Übungen/ }).click();
  await expect(page.getByText("Dieser Ordner ist leer")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Übergeordnete Ordner" })).toContainText("Statistik");

  await page.getByRole("link", { name: "Neue Präsentation" }).click();
  await page.getByLabel("Titel der Präsentation").fill("Übungsblatt");
  await expect(page).toHaveURL(/\/decks\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Präsentationen", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Übungen", level: 1 })).toBeVisible();
  await expect(deck("Übungsblatt")).toBeVisible();
  if (process.env.TEST_ARTIFACTS) await page.screenshot({ path: `${process.env.TEST_ARTIFACTS}/folder.png`, fullPage: true });

  await page.getByRole("navigation", { name: "Übergeordnete Ordner" }).getByRole("link", { name: "Statistik" }).click();
  await page.getByLabel("Optionen für Ordner Übungen").click();
  await page.getByRole("button", { name: "Umbenennen" }).click();
  await page.getByRole("dialog").getByLabel("Name des Ordners").fill("Aufgaben");
  await page.getByRole("dialog").getByRole("button", { name: "Speichern" }).click();
  await expect(folders.getByRole("link")).toHaveText([/Aufgaben.*1 Präsentation/]);

  await page.goto("/decks");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByLabel("Optionen für Ordner Statistik").click();
  await folders.getByRole("button", { name: "Löschen" }).filter({ visible: true }).click();
  await expect(folders.getByRole("link")).toHaveText([/Archiv/, /Aufgaben/]);
  await expect(deck("Vorlesung 1")).toBeVisible();
  await folders.getByRole("link", { name: /Aufgaben/ }).click();
  await expect(deck("Übungsblatt")).toBeVisible();
});

test("rejects folder cycles and keeps folders of other hosts out of reach", async ({ page, browser }) => {
  await signIn(page);
  const post = async (name: string, parentId?: string) => (await page.request.post("/api/folders", { data: { name, parentId } })).json();
  const outer = await post("Außen");
  const inner = await post("Innen", outer.id);
  expect((await page.request.patch(`/api/folders/${outer.id}`, { data: { parentId: inner.id } })).status()).toBe(409);
  expect((await page.request.patch(`/api/folders/${outer.id}`, { data: { parentId: outer.id } })).status()).toBe(409);
  expect((await page.request.post("/api/folders", { data: { name: "   " } })).status()).toBe(400);
  const deck = await (await page.request.post("/api/decks", { data: { ...content("Eigene"), folderId: inner.id } })).json();
  expect(deck.folderId).toBe(inner.id);

  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    expect((await other.request.get("/api/folders")).status()).toBe(401);
    await signIn(other);
    expect(await (await other.request.get("/api/folders")).json()).toEqual([]);
    expect((await other.request.patch(`/api/folders/${outer.id}`, { data: { name: "Fremd" } })).status()).toBe(404);
    expect((await other.request.delete(`/api/folders/${outer.id}`)).status()).toBe(404);
    expect((await other.request.post("/api/folders", { data: { name: "Fremd", parentId: outer.id } })).status()).toBe(404);
    const foreign = await (await other.request.post("/api/decks", { data: { ...content("Fremde"), folderId: outer.id } })).json();
    expect(foreign.folderId).toBeUndefined();
    expect((await other.request.patch(`/api/decks/${foreign.id}/folder`, { data: { folderId: outer.id } })).status()).toBe(404);
    expect((await other.request.patch(`/api/decks/${deck.id}/folder`, { data: { folderId: null } })).status()).toBe(404);
    await other.goto(`/decks/folders/${outer.id}`);
    await expect(other.getByRole("heading", { name: "Ordner nicht gefunden" })).toBeVisible();
  } finally {
    await context.close();
  }
});

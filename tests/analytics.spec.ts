import { expect, test, type Page } from "@playwright/test";
import { analyticsBaseURL, analyticsId } from "../playwright.config";
import { signIn } from "./sign-in";

test.use({ baseURL: analyticsBaseURL });

// Stands in for gtag.js, so tests send nothing to Google and can read the queued commands.
async function interceptGoogle(page: Page) {
  const requests: string[] = [];
  await page.route(/googletagmanager\.com|google-analytics\.com|analytics\.google\.com/u, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ contentType: "text/javascript", body: "window.tagLoaded = true;" });
  });
  return requests;
}

function commands(page: Page) {
  return page.evaluate(() => ((window as unknown as { dataLayer?: IArguments[] }).dataLayer ?? []).map((entry) => Array.from(entry)));
}

async function pageViews(page: Page) {
  return (await commands(page)).filter(([command, name]) => command === "event" && name === "page_view")
    .map(([, , details]) => (details as { page_location: string }).page_location.replace(analyticsBaseURL, ""));
}

test("Google Analytics loads only after consent and stops when it is withdrawn", async ({ page }) => {
  const requests = await interceptGoogle(page);
  await page.goto("/?utm_source=flyer&secret=1");
  const banner = page.getByRole("region", { name: "Cookie-Einstellungen" });
  await expect(banner).toBeVisible();
  expect(await commands(page)).toEqual([]);

  await banner.getByRole("button", { name: "Ablehnen" }).click();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Cookie-Einstellungen" })).toBeVisible();
  await expect(banner).toBeHidden();
  expect(requests).toEqual([]);

  await page.getByRole("button", { name: "Cookie-Einstellungen" }).click();
  await banner.getByRole("button", { name: "Zustimmen" }).click();
  await expect.poll(() => page.evaluate(() => "tagLoaded" in window)).toBe(true);
  expect(requests).toEqual([`https://www.googletagmanager.com/gtag/js?id=${analyticsId}`]);
  expect((await commands(page))[0]).toEqual(["consent", "default", {
    analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
  }]);
  // Google's script only honours values that are set before "config"; otherwise it reports the full address itself.
  const queued = await commands(page);
  expect(queued.map(([command]) => command)).toEqual(["consent", "set", "js", "config", "set", "event"]);
  expect(queued[1][1]).toMatchObject({ page_location: `${analyticsBaseURL}/?utm_source=flyer`, send_page_view: false, cookie_domain: "none" });
  expect(await pageViews(page)).toEqual(["/?utm_source=flyer"]);

  await page.context().addCookies([{ name: "_ga", value: "test", url: analyticsBaseURL }]);
  await page.getByRole("button", { name: "Cookie-Einstellungen" }).click();
  await banner.getByRole("button", { name: "Ablehnen" }).click();
  expect((await page.context().cookies()).filter(({ name }) => name.startsWith("_ga"))).toEqual([]);
  expect(await page.evaluate((id) => Reflect.get(window, `ga-disable-${id}`), analyticsId)).toBe(true);
  await page.getByRole("link", { name: "Host-Bereich" }).click();
  await expect(page).toHaveURL(/\/login$/u);
  expect(await pageViews(page)).toEqual(["/?utm_source=flyer"]);
});

test("withdrawing consent stops measurement in every open tab", async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) await interceptGoogle(tab);
  await page.goto("/");
  await other.goto("/");
  await page.getByRole("button", { name: "Zustimmen" }).click();
  await expect.poll(() => pageViews(other)).toEqual(["/"]);

  await page.getByRole("button", { name: "Cookie-Einstellungen" }).click();
  await page.getByRole("button", { name: "Ablehnen" }).click();
  await expect.poll(() => other.evaluate((id) => Reflect.get(window, `ga-disable-${id}`), analyticsId)).toBe(true);
  await other.getByRole("link", { name: "Host-Bereich" }).click();
  await expect(other).toHaveURL(/\/login$/u);
  expect(await pageViews(other)).toEqual(["/"]);
});

test("participant pages neither ask for consent nor report views", async ({ page }) => {
  const requests = await interceptGoogle(page);
  await page.goto("/join/ABC123");
  await expect(page.getByLabel("Raumcode")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cookie-Einstellungen" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cookie-Einstellungen" })).toBeHidden();

  await page.getByRole("link", { name: "OpenLivePoll" }).first().click();
  await page.getByRole("button", { name: "Zustimmen" }).click();
  await expect.poll(() => pageViews(page)).toEqual(["/"]);
  await page.getByRole("link", { name: "Teilnehmen", exact: true }).click();
  await expect(page.getByLabel("Raumcode")).toBeVisible();
  expect(await pageViews(page)).toEqual(["/"]);

  requests.length = 0;
  await page.goto("/join/ABC123");
  await expect(page.getByLabel("Raumcode")).toBeVisible();
  expect(requests).toEqual([]);

  await page.context().addCookies([{ name: "_ga", value: "test", url: analyticsBaseURL }]);
  await page.getByRole("button", { name: "Cookie-Einstellungen" }).click();
  await page.getByRole("button", { name: "Ablehnen" }).click();
  expect((await page.context().cookies()).filter(({ name }) => name.startsWith("_ga"))).toEqual([]);
});

test("folder pages are reported without the folder ID", async ({ page }) => {
  await interceptGoogle(page);
  await signIn(page);
  const { id } = await (await page.request.post("/api/folders", { data: { name: "Vertraulich" } })).json();
  await page.evaluate(() => localStorage.setItem("openlivepoll:analytics-consent", "granted"));
  await page.goto(`/decks/folders/${id}`);
  await expect(page.getByRole("heading", { name: "Vertraulich" })).toBeVisible();
  await expect.poll(() => pageViews(page)).toEqual(["/decks/folders/:folder"]);
  expect(JSON.stringify(await commands(page))).not.toMatch(new RegExp(`${id}|Vertraulich`, "u"));
});

test("a deployment without a measurement ID shows no consent controls", async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.TEST_BASE_URL ?? "http://127.0.0.1:3018" });
  const response = await page.goto("/");
  await expect(page.getByRole("heading", { name: "Deine Folien. Ihre Stimmen." })).toBeVisible();
  await expect(page.getByRole("button", { name: /Cookie-Einstellungen|Zustimmen/u })).toHaveCount(0);
  expect(response!.headers()["content-security-policy"]).not.toContain("googletagmanager");
  await page.close();
});

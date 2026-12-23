import { useEffect, useSyncExternalStore } from "react";
import { matchPath, useLocation } from "react-router-dom";
import { useSite } from "./ui";

type Choice = "granted" | "denied";
type AnalyticsWindow = Window & { dataLayer?: unknown[] } & Record<`ga-disable-${string}`, boolean>;

const storageKey = "openlivepoll:analytics-consent";
const cookieLifetime = 180 * 24 * 60 * 60;
// Room codes, room and deck IDs, and access tokens stay out of analytics: only these patterns are reported.
// Pages for participants (join, survey, live, shared results), moderators and the projector are never measured.
const publicPages = ["/", "/login", "/register", "/forgot", "/reset"];
const measuredPages = [...publicPages, "/decks", "/decks/templates", "/decks/folders/:folder", "/decks/:deck", "/decks/:deck/sessions", "/host/:room"];
const campaignParameters = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

const analyticsWindow = window as unknown as AnalyticsWindow;
const listeners = new Set<() => void>();
let choice = readChoice();
let settingsOpen = false;
let loadedId: string | undefined;

function readChoice(): Choice | undefined {
  try {
    const stored = localStorage.getItem(storageKey);
    return stored === "granted" || stored === "denied" ? stored : undefined;
  } catch { return undefined; }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function applyChoice(next: Choice | undefined) {
  choice = next;
  if (next !== "granted") {
    if (loadedId) analyticsWindow[`ga-disable-${loadedId}`] = true;
    for (const cookie of document.cookie.split("; ")) {
      const [name] = cookie.split("=");
      if (!/^_ga(?:_|$)/u.test(name)) continue;
      document.cookie = `${name}=; Max-Age=0; Path=/`;
      document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${window.location.hostname}`;
    }
  }
  listeners.forEach((listener) => listener());
}

function choose(next: Choice) {
  try { localStorage.setItem(storageKey, next); } catch { /* The choice then applies until the page is reloaded. */ }
  settingsOpen = false;
  applyChoice(next);
}

// A choice made in one tab also applies to the other open tabs. The key is null when the storage is cleared.
window.addEventListener("storage", ({ key }) => {
  if (key === storageKey || key === null) applyChoice(readChoice());
});

function openSettings() {
  settingsOpen = true;
  listeners.forEach((listener) => listener());
}

// gtag.js only recognizes commands pushed as an Arguments object.
function gtag(..._command: unknown[]) {
  (analyticsWindow.dataLayer ??= []).push(arguments);
}

function measuredPattern(pathname: string) {
  return measuredPages.find((pattern) => matchPath(pattern, pathname));
}

function reportPage(id: string, pattern: string) {
  const url = new URL(pattern, window.location.origin);
  const query = new URLSearchParams(window.location.search);
  for (const name of campaignParameters) {
    const value = query.get(name);
    if (value) url.searchParams.set(name, value);
  }
  const page = { page_location: url.href, page_title: pattern };
  analyticsWindow[`ga-disable-${id}`] = false;
  if (loadedId !== id) {
    loadedId = id;
    gtag("consent", "default", {
      analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
    });
    // Google's script configures the ID by itself when it loads and ignores the parameters of a later "config".
    // Only values that are already "set" keep it from sending a page view of its own with the full address.
    gtag("set", {
      ...page, send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false,
      cookie_domain: "none", cookie_expires: cookieLifetime,
    });
    gtag("js", new Date());
    gtag("config", id);
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.append(script);
  }
  gtag("set", page);
  gtag("event", "page_view", page);
}

export function PageViews() {
  const { analytics } = useSite();
  const { pathname } = useLocation();
  const consent = useSyncExternalStore(subscribe, () => choice);
  useEffect(() => {
    const pattern = measuredPattern(pathname);
    if (analytics && consent === "granted" && pattern) reportPage(analytics, pattern);
  }, [analytics, consent, pathname]);
  return null;
}

export function AnalyticsSettingsButton() {
  const { analytics } = useSite();
  if (!analytics) return null;
  return <button type="button" className="footer-button" onClick={openSettings}>Cookie-Einstellungen</button>;
}

export function AnalyticsConsent() {
  const { analytics, legal } = useSite();
  const { pathname } = useLocation();
  const consent = useSyncExternalStore(subscribe, () => choice);
  const open = useSyncExternalStore(subscribe, () => settingsOpen);
  const ask = !consent && publicPages.some((pattern) => matchPath(pattern, pathname));
  if (!analytics || !(open || ask)) return null;
  return <section className="consent-banner" aria-label="Cookie-Einstellungen">
    <div>
      <h2>Dürfen wir die Nutzung messen?</h2>
      <p>
        Mit deiner Einwilligung nutzen wir Google Analytics, um zu sehen, welche Seiten besucht werden. Google setzt dafür Cookies und
        verarbeitet Nutzungsdaten, auch in den USA. Die Teilnahme an Sitzungen und deine Antworten messen wir nicht. Du kannst deine Wahl
        jederzeit unten auf der Seite unter „Cookie-Einstellungen“ ändern.
        {legal && <> <a href={legal}>Datenschutz &amp; Impressum</a></>}
      </p>
    </div>
    <div className="actions">
      <button type="button" className="button outline" onClick={() => choose("denied")}>Ablehnen</button>
      <button type="button" className="button outline" onClick={() => choose("granted")}>Zustimmen</button>
    </div>
  </section>;
}

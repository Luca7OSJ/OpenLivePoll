import { lazy, StrictMode, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { IconArrowDownRight, IconArrowRight, IconChartBar, IconBulb, IconChartHistogram, IconBrandGithub, IconMessages, IconRestore } from "@tabler/icons-react";
import { authClient, useResource } from "./api";
import { AnalyticsConsent, AnalyticsSettingsButton, PageViews } from "./analytics";
import { AuthLayout, AuthPage } from "./auth-page";
import { JoinPage } from "./entry";
import { Brand, defaultSiteConfig, ErrorText, Loading, useSite, SiteContext, type SiteConfig } from "./ui";
import "@fontsource-variable/inter";
import "./modern-minimal.css";
import "./style.css";
import "./auth-page.css";

const Dashboard = lazy(() => import("./workspace").then(({ Dashboard }) => ({ default: Dashboard })));
const TemplateLibrary = lazy(() => import("./workspace").then(({ TemplateLibrary }) => ({ default: TemplateLibrary })));
const Editor = lazy(() => import("./workspace").then(({ Editor }) => ({ default: Editor })));
const SessionHistory = lazy(() => import("./workspace").then(({ SessionHistory }) => ({ default: SessionHistory })));
const GuestRoom = lazy(() => import("./live").then(({ GuestRoom }) => ({ default: GuestRoom })));
const HostRoom = lazy(() => import("./live").then(({ HostRoom }) => ({ default: HostRoom })));
const ModeratorRoom = lazy(() => import("./live").then(({ ModeratorRoom }) => ({ default: ModeratorRoom })));
const ScreenRoom = lazy(() => import("./live").then(({ ScreenRoom }) => ({ default: ScreenRoom })));
const SharedResultsPage = lazy(() => import("./shared-results-page").then((module) => ({ default: module.SharedResultsPage })));
const ParticipantResultsPage = lazy(() => import("./participant-results-page").then((module) => ({ default: module.ParticipantResultsPage })));
const ResultPrintPage = lazy(() => import("./result-print-page").then((module) => ({ default: module.ResultPrintPage })));

function App() {
  const { data } = useResource<SiteConfig>("/config");
  useEffect(() => { if (data) document.title = data.name; }, [data]);
  return <SiteContext.Provider value={data ?? defaultSiteConfig}>
    <Suspense fallback={<Loading />}><Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<Home />} />
        <Route path="join/:code?" element={<JoinPage />} />
        <Route path="survey/:survey" element={<JoinPage />} />
        <Route path="results/:room" element={<SharedResultsPage />} />
      </Route>
      <Route element={<AuthLayout />}>
        <Route path="login" element={<AuthPage mode="login" key="login" />} />
        <Route path="register" element={<AuthPage mode="register" key="register" />} />
        <Route path="forgot" element={<AuthPage mode="forgot" key="forgot" />} />
        <Route path="reset" element={<AuthPage mode="reset" key="reset" />} />
      </Route>
      <Route element={<Protected />}>
        <Route path="decks" element={<Dashboard />} />
        <Route path="decks/folders/:folder" element={<Dashboard />} />
        <Route path="decks/templates" element={<TemplateLibrary />} />
        <Route path="decks/:deck" element={<Editor />} />
        <Route path="decks/:deck/sessions" element={<SessionHistory />} />
        <Route path="host/:room" element={<HostRoom />} />
        <Route path="host/:room/print" element={<ResultPrintPage owner />} />
        <Route path="host/:room/participants" element={<ParticipantResultsPage />} />
        <Route path="screen/:room" element={<ScreenRoom />} />
      </Route>
      <Route path="results/:room/print" element={<ResultPrintPage />} />
      <Route path="live/:room" element={<GuestRoom />} />
      <Route path="moderate/:room" element={<ModeratorRoom />} />
      <Route path="*" element={<main className="entry-wrap"><div className="entry-card"><h1>Seite nicht gefunden</h1><Link to="/" className="button primary">Zur Startseite</Link></div></main>} />
    </Routes></Suspense>
  </SiteContext.Provider>;
}

function Protected() {
  const location = useLocation();
  const { data, isPending, error } = authClient.useSession();
  if (isPending) return <Loading />;
  if (error && error.status !== 401) return <main className="entry-wrap"><ErrorText>Die Anmeldung konnte nicht geprüft werden.</ErrorText></main>;
  if (!data?.user.emailVerified) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  return <><PageViews /><Outlet /></>;
}

function PublicLayout() {
  const site = useSite();
  return <div className="public-layout">
    <PageViews />
    <header className="site-header">
      <Brand />
      <nav aria-label="Hauptnavigation">
        <Link to="/join" className="button quiet">Teilnehmen</Link>
        <Link to="/decks" className="button outline">Host-Bereich <IconArrowRight size={16} aria-hidden="true" /></Link>
      </nav>
    </header>
    <Outlet />
    <footer className="site-footer">
      <Brand />
      <div>
        {site.source && <a href={site.source}><IconBrandGithub size={16} aria-hidden="true" /> Quellcode</a>}
        {site.legal && <a href={site.legal}>Datenschutz &amp; Impressum</a>}
        {site.contact && <a href={`mailto:${site.contact}`}>{site.contact}</a>}
        <AnalyticsSettingsButton />
        <span>Open Source · AGPL-3.0</span>
      </div>
    </footer>
    <AnalyticsConsent />
  </div>;
}

const features = [
  { title: "Live abstimmen", detail: "Antworten als Balken, Wortwolke oder Freitext anzeigen.", Icon: IconChartHistogram },
  { title: "Wissen testen", detail: "Quizfragen mit Countdown, Punkten und Rangliste.", Icon: IconBulb },
  { title: "Fragen moderieren", detail: "Publikumsfragen freigeben, hochstimmen und beantworten.", Icon: IconMessages },
];

const demoResults = [
  { label: "Neue Ideen", percentage: 58 },
  { label: "Austausch", percentage: 30 },
  { label: "Praxisübungen", percentage: 12 },
];

function PollDemo() {
  const card = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  const [playback, setPlayback] = useState(0);

  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < 0.25) return;
      setVisible(true);
      observer.disconnect();
    }, { threshold: 0.25 });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, []);

  return <section ref={card} className="demo-window" data-visible={visible} aria-label="Beispiel einer Live-Abstimmung">
    <div className="demo-body" key={playback}>
      <span className="demo-type"><IconChartBar size={15} aria-hidden="true" /> Abstimmung</span>
      <h2>Worauf freut ihr euch heute?</h2>
      <div className="demo-results">
        {demoResults.map(({ label, percentage }) => <div className="demo-row" key={label} style={{ "--demo-percentage": percentage } as CSSProperties}>
          <span>{label}</span>
          <strong><span className="sr-only">{percentage} %</span><span className="demo-percentage" aria-hidden="true" /></strong>
          <span className="demo-track" aria-hidden="true"><span /></span>
        </div>)}
      </div>
    </div>
    <div className="demo-caption">
      <span key={playback}><IconArrowDownRight size={15} aria-hidden="true" /> Beispiel für die Beameransicht</span>
      <button type="button" className="demo-replay" aria-label="Animation erneut abspielen" title="Animation erneut abspielen"
        onClick={() => setPlayback((previous) => previous + 1)}>
        <IconRestore size={17} aria-hidden="true" />
      </button>
    </div>
  </section>;
}

function Home() {
  return <main className="home">
    <section className="hero">
      <div className="hero-copy">
        <h1>Deine Folien.<br /><span>Ihre Stimmen.</span></h1>
        <p>Erstelle interaktive Präsentationen mit Live-Abstimmungen, Quiz und Q&amp;A. Dein Publikum macht direkt im Browser mit.</p>
        <div className="actions">
          <Link to="/decks" className="button primary large">Präsentation erstellen <IconArrowRight size={19} aria-hidden="true" /></Link>
          <Link to="/join" className="button outline large">Mit Code teilnehmen</Link>
        </div>
        <p className="hero-note">Kostenlos · Open Source · Teilnahme ohne Konto</p>
      </div>
      <PollDemo />
    </section>
    <section className="feature-grid" aria-label="Funktionen">
      {features.map(({ title, detail, Icon }) => (
        <article key={title}>
          <h2><Icon size={20} aria-hidden="true" /> <span>{title}</span></h2>
          <p>{detail}</p>
        </article>
      ))}
    </section>
  </main>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);

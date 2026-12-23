import { useRef, useState, type FormEvent } from "react";
import { Link, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { IconArrowRight, IconBrandGithubFilled, IconEye, IconEyeOff } from "@tabler/icons-react";
import { signInProviderNames, type SignInProvider } from "../shared/site";
import { AnalyticsConsent, AnalyticsSettingsButton, PageViews } from "./analytics";
import { authClient, message } from "./api";
import { Brand, ErrorText, useSite } from "./ui";

type Mode = "login" | "register" | "forgot" | "reset";
const modes = {
  login: { title: "Willkommen zurück", help: "Melde dich an und öffne deine Präsentationen.", button: "Anmelden" },
  register: { title: "Konto erstellen", help: "Starte kostenlos deine erste Live-Sitzung.", button: "Konto erstellen" },
  forgot: { title: "Passwort vergessen?", help: "Wir senden dir einen Link zum Zurücksetzen deines Passworts.", button: "Link anfordern" },
  reset: { title: "Neues Passwort setzen", help: "Verwende mindestens zehn Zeichen.", button: "Passwort speichern" },
};

const linkErrors: Partial<Record<Mode, (code: string) => string>> = {
  login: (code) => `${code === "TOKEN_EXPIRED" ? "Der Bestätigungslink ist abgelaufen." : "Der Bestätigungslink ist ungültig."} Gib deine E-Mail-Adresse ein und fordere eine neue Bestätigung an.`,
  reset: () => "Der Link ist ungültig oder abgelaufen. Fordere einen neuen Link an.",
};

function providerError(code: string, provider: string | null) {
  const name = signInProviderNames[provider as SignInProvider] as string | undefined;
  const by = name ? ` mit ${name}` : "";
  if (code === "access_denied") return `Die Anmeldung${by} wurde abgebrochen.`;
  if (code === "account_not_linked") {
    return `Für diese E-Mail-Adresse gibt es bereits ein Konto, das noch nicht bestätigt ist. Fordere über „Passwort vergessen?“ einen Link an und lege ein Passwort fest. Danach klappt auch die Anmeldung${by}.`;
  }
  if (code === "email_not_found") return `Für dein ${name ?? "externes"}-Konto ist keine bestätigte E-Mail-Adresse hinterlegt. Bestätige sie dort oder nutze hier E-Mail und Passwort.`;
  return `Die Anmeldung${by} hat nicht geklappt. Versuche es erneut.`;
}

function authError(error: { status: number }, text: string) {
  return error.status === 429 ? "Zu viele Versuche. Warte einen Moment und versuche es erneut." : text;
}

export function AuthPage({ mode }: { mode: Mode }) {
  const { title, help, button } = modes[mode];
  const { signIn: providers } = useSite();
  const location = useLocation();
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const { data } = authClient.useSession();
  // Set when Google or GitHub sent the visitor back with an error.
  const via = mode === "login" ? params.get("via") : null;
  const linkCode = params.get("error") ?? (mode === "reset" && !params.get("token") ? "INVALID_TOKEN" : null);
  const linkError = linkCode === null ? undefined : via ? providerError(linkCode, via) : linkErrors[mode]?.(linkCode);
  const from: unknown = location.state?.from;
  const target = typeof from === "string" && /^\/(decks|host|screen)(\/|$)/.test(from) ? from : "/decks";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setError("");
    setNotice("");
    setPending(true);
    try {
      if (mode === "login") {
        const response = await authClient.signIn.email({ email, password, rememberMe: form.get("remember") !== null });
        if (response.error) {
          if (response.error.code === "EMAIL_NOT_VERIFIED") {
            setVerifyEmail(email);
            setError("Bestätige zuerst deine E-Mail-Adresse.");
          } else setError(authError(response.error, response.error.code === "INVALID_EMAIL_OR_PASSWORD"
            ? "Die Anmeldung ist fehlgeschlagen. Prüfe E-Mail und Passwort."
            : "Die Anmeldung ist gerade nicht möglich. Versuche es später erneut."));
          return;
        }
        window.location.replace(target);
      } else if (mode === "register") {
        const response = await authClient.signUp.email({
          email, password, name: String(form.get("name")), callbackURL: "/login?verified=1",
        });
        if (response.error) setError(authError(response.error, "Das Konto konnte nicht erstellt werden. Prüfe deine Angaben."));
        else {
          setVerifyEmail(email);
          setNotice("Prüfe dein Postfach und den Spam-Ordner. Der Link in der E-Mail bestätigt deine Adresse. Falls du hier bereits ein Konto hast, steht in der E-Mail, wie du dich anmeldest.");
        }
      } else if (mode === "forgot") {
        const response = await authClient.requestPasswordReset({ email, redirectTo: "/reset" });
        if (response.error) setError(authError(response.error, "Der Link konnte gerade nicht angefordert werden."));
        else setNotice("Falls ein Konto zu dieser Adresse existiert, erhältst du eine E-Mail. Kommt nichts an, prüfe den Spam-Ordner und ob du eine andere Adresse verwendet hast.");
      } else {
        const token = params.get("token");
        if (!token) return;
        const response = await authClient.resetPassword({ token, newPassword: password });
        if (response.error) setError(authError(response.error, response.error.code === "INVALID_TOKEN"
          ? "Der Link ist ungültig oder abgelaufen. Fordere einen neuen Link an."
          : "Das Passwort konnte nicht gespeichert werden. Versuche es erneut."));
        else window.location.replace("/login?reset=1");
      }
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  async function continueWith(provider: SignInProvider) {
    setError("");
    setNotice("");
    setPending(true);
    try {
      const result = await authClient.signIn.social({ provider, callbackURL: target, errorCallbackURL: `/login?via=${provider}` });
      if (result.error) setError(authError(result.error, providerError("", provider)));
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  async function resend() {
    const email = verifyEmail || emailInput.current?.value.trim();
    setError("");
    setNotice("");
    if (!email) { setError("Gib zuerst deine E-Mail-Adresse ein."); return; }
    setPending(true);
    try {
      const result = await authClient.sendVerificationEmail({ email, callbackURL: "/login?verified=1" });
      if (result.error) setError(authError(result.error, "Die Bestätigungsmail konnte nicht versendet werden. Versuche es später erneut."));
      else setNotice("Falls dein Konto noch nicht bestätigt ist, erhältst du eine neue Bestätigungsmail. Prüfe auch den Spam-Ordner.");
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  const signedIn = mode === "login" && data?.user.emailVerified;
  const passwordLabel = mode === "reset" ? "Neues Passwort" : "Passwort";
  return <main className="auth-main">
    <h1>{title}</h1>
    <p className="muted">{help}</p>
    {signedIn && <Link to={target} className="button primary">Zu meinen Präsentationen <IconArrowRight size={17} aria-hidden="true" /></Link>}
    {!signedIn && (mode === "login" || mode === "register") && providers.length > 0 && <>
      <div className="auth-providers">
        {providers.map((provider) => <button key={provider} type="button" className="button outline" disabled={pending}
          aria-label={`Mit ${signInProviderNames[provider]} ${mode === "login" ? "anmelden" : "registrieren"}`} onClick={() => void continueWith(provider)}>
          {provider === "google" ? <GoogleLogo /> : <IconBrandGithubFilled size={20} aria-hidden="true" />} {signInProviderNames[provider]}
        </button>)}
      </div>
      <p className="auth-divider">oder</p>
    </>}
    <ErrorText>{error || (!notice && linkError)}</ErrorText>
    {(notice || (!linkError && !error && (params.get("verified") || params.get("reset")))) && <p className="feedback success" role="status">
      {notice || (params.get("verified") ? "Deine E-Mail-Adresse wurde bestätigt." : "Dein Passwort wurde geändert.")}
    </p>}
    {!signedIn && !(mode === "reset" && linkError) && <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {mode === "register" && <label>Name <input name="name" autoComplete="name" maxLength={100} required /></label>}
      {mode !== "reset" && <label>E-Mail <input ref={emailInput} type="email" name="email" autoComplete="email" maxLength={254} placeholder="du@beispiel.de" required /></label>}
      {mode !== "forgot" && <div className="auth-password">
        <label htmlFor="password">{passwordLabel}</label>
        <div className="auth-password-input">
          <input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "login" ? 1 : 10} maxLength={128} placeholder={mode === "login" ? "Dein Passwort" : "Mindestens zehn Zeichen"} required />
          <button type="button" className="icon-button" aria-label={showPassword ? "Passwort verbergen" : "Passwort anzeigen"}
            onClick={() => setShowPassword((shown) => !shown)}>
            {showPassword ? <IconEyeOff size={19} aria-hidden="true" /> : <IconEye size={19} aria-hidden="true" />}
          </button>
        </div>
        {mode === "login" && <Link to="/forgot">Passwort vergessen?</Link>}
      </div>}
      {mode === "login" && <label className="auth-remember"><input type="checkbox" name="remember" defaultChecked /> 30 Tage angemeldet bleiben</label>}
      <button className="button primary" disabled={pending}>{button}</button>
    </form>}
    <div className="auth-links">
      {(verifyEmail || (mode === "login" && linkError && !via)) && <button className="text-button" onClick={() => void resend()} disabled={pending}>Bestätigung erneut senden</button>}
      {mode === "reset" && <Link to="/forgot">Neuen Link anfordern</Link>}
      {mode === "login" && !signedIn && <span>Noch kein Konto? <Link to="/register">Konto erstellen</Link></span>}
      {mode === "register" && <span>Du hast schon ein Konto? <Link to="/login">Zur Anmeldung</Link></span>}
      {(mode === "forgot" || mode === "reset") && <Link to="/login">Zur Anmeldung</Link>}
      {mode === "forgot" && <Link to="/register">Konto erstellen</Link>}
    </div>
  </main>;
}

function GoogleLogo() {
  return <svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>;
}

export function AuthLayout() {
  const { legal } = useSite();
  return <div className="auth-layout">
    <PageViews />
    <div className="auth-art" aria-hidden="true" />
    <div className="auth-panel">
      <header><Brand /><Link to="/join">Teilnehmen</Link></header>
      <Outlet />
      <footer>
        {legal && <a href={legal}>Datenschutz &amp; Impressum</a>}
        <AnalyticsSettingsButton />
      </footer>
    </div>
    <AnalyticsConsent />
  </div>;
}

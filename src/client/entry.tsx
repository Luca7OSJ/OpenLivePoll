import { useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { IconArrowRight, IconKey, IconLogin, IconMail, IconBroadcast, IconUserPlus } from "@tabler/icons-react";
import { api, authClient, message } from "./api";
import { ErrorText } from "./ui";

type Mode = "login" | "register" | "forgot" | "reset";
const modes = {
  login: { title: "Beim Host-Bereich anmelden", help: "Öffne deine Präsentationen und starte eine Live-Sitzung.", button: "Anmelden", Icon: IconLogin },
  register: { title: "Host-Konto erstellen", help: "Erstelle Präsentationen und starte kostenlos Live-Sitzungen.", button: "Konto erstellen", Icon: IconUserPlus },
  forgot: { title: "Passwort vergessen?", help: "Wir senden dir einen Link zum Zurücksetzen deines Passworts.", button: "Link anfordern", Icon: IconMail },
  reset: { title: "Neues Passwort setzen", help: "Verwende mindestens zehn Zeichen.", button: "Passwort speichern", Icon: IconKey },
};

const linkErrors: Partial<Record<Mode, (code: string) => string>> = {
  login: (code) => `${code === "TOKEN_EXPIRED" ? "Der Bestätigungslink ist abgelaufen." : "Der Bestätigungslink ist ungültig."} Gib deine E-Mail-Adresse ein und fordere eine neue Bestätigung an.`,
  reset: () => "Der Link ist ungültig oder abgelaufen. Fordere einen neuen Link an.",
};

function authError(error: { status: number }, text: string) {
  return error.status === 429 ? "Zu viele Versuche. Warte einen Moment und versuche es erneut." : text;
}

export function AuthPage({ mode }: { mode: Mode }) {
  const { title, help, button, Icon } = modes[mode];
  const location = useLocation();
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState("");
  const emailInput = useRef<HTMLInputElement>(null);
  const { data } = authClient.useSession();
  const linkCode = params.get("error") ?? (mode === "reset" && !params.get("token") ? "INVALID_TOKEN" : null);
  const linkError = linkCode === null ? undefined : linkErrors[mode]?.(linkCode);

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
        const response = await authClient.signIn.email({ email, password });
        if (response.error) {
          if (response.error.code === "EMAIL_NOT_VERIFIED") {
            setVerifyEmail(email);
            setError("Bestätige zuerst deine E-Mail-Adresse.");
          } else setError(authError(response.error, response.error.code === "INVALID_EMAIL_OR_PASSWORD"
            ? "Die Anmeldung ist fehlgeschlagen. Prüfe E-Mail und Passwort."
            : "Die Anmeldung ist gerade nicht möglich. Versuche es später erneut."));
          return;
        }
        const from = location.state?.from;
        window.location.replace(typeof from === "string" && /^\/(decks|host|screen)(\/|$)/.test(from) ? from : "/decks");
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

  return <main className="entry-wrap">
    <div className="entry-card">
      <Icon className="entry-icon" size={25} aria-hidden="true" />
      <h1>{title}</h1><p className="muted">{help}</p>
      {mode === "login" && data?.user.emailVerified ? <Link to="/decks" className="button primary">Zu meinen Präsentationen <IconArrowRight size={17} aria-hidden="true" /></Link> :
        !(mode === "reset" && linkError) && <form className="stack" onSubmit={(event) => void submit(event)}>
          {mode === "register" && <label>Name <input name="name" autoComplete="name" maxLength={100} required /></label>}
          {mode !== "reset" && <label>E-Mail <input ref={emailInput} type="email" name="email" autoComplete="email" maxLength={254} required /></label>}
          {mode !== "forgot" && <label>{mode === "reset" ? "Neues Passwort" : "Passwort"}
            <input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? 1 : 10} maxLength={128} required />
          </label>}
          <button className="button primary" disabled={pending}>{button} <IconArrowRight size={17} aria-hidden="true" /></button>
        </form>}
      <ErrorText>{error || (!notice && linkError)}</ErrorText>
      {(notice || (!linkError && !error && (params.get("verified") || params.get("reset")))) && <p className="feedback success" role="status">
        {notice || (params.get("verified") ? "Deine E-Mail-Adresse wurde bestätigt." : "Dein Passwort wurde geändert.")}
      </p>}
      <div className="entry-links">
        {mode !== "login" && <Link to="/login">Zur Anmeldung</Link>}
        {mode === "login" && <><Link to="/register">Konto erstellen</Link><Link to="/forgot">Passwort vergessen</Link></>}
        {mode === "forgot" && <Link to="/register">Konto erstellen</Link>}
        {mode === "reset" && <Link to="/forgot">Neuen Link anfordern</Link>}
        {(verifyEmail || (mode === "login" && linkError)) && <button className="text-button" onClick={() => void resend()} disabled={pending}>Bestätigung erneut senden</button>}
      </div>
    </div>
  </main>;
}

export function JoinPage() {
  const { code: initialCode, survey } = useParams();
  const [code, setCode] = useState(initialCode?.toUpperCase() ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const { id } = survey ? await api<{ id: string }>(`/live/${encodeURIComponent(survey)}/join`, "POST")
        : await api<{ id: string }>("/live/join", "POST", { code });
      navigate(`/live/${id}`);
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  return <main className="entry-wrap"><div className="entry-card">
    <IconBroadcast className="entry-icon" size={25} aria-hidden="true" />
    <h1>{survey ? "An einer Umfrage teilnehmen" : "Einer Sitzung beitreten"}</h1>
    <p className="muted">{survey ? "Öffne die Umfrage und gehe die Folien in deinem eigenen Tempo durch."
      : "Gib den sechsstelligen Raumcode von der Präsentation ein."}</p>
    <form className="stack" onSubmit={(event) => void join(event)}>
      {!survey && <label>Raumcode <input className="code-input" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())}
        autoComplete="off" autoCapitalize="characters" spellCheck={false} minLength={6} maxLength={6} required /></label>}
      <button className="button primary" disabled={pending}>{survey ? "Umfrage öffnen" : "Beitreten"} <IconArrowRight size={18} aria-hidden="true" /></button>
    </form>
    <ErrorText>{error}</ErrorText>
  </div></main>;
}

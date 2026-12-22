import { useState, type FormEvent } from "react";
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

export function AuthPage({ mode }: { mode: Mode }) {
  const { title, help, button, Icon } = modes[mode];
  const location = useLocation();
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState("");
  const { data } = authClient.useSession();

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
          } else setError("Die Anmeldung ist fehlgeschlagen. Prüfe E-Mail und Passwort.");
          return;
        }
        const from = location.state?.from;
        window.location.replace(typeof from === "string" && /^\/(decks|host|screen)(\/|$)/.test(from) ? from : "/decks");
      } else if (mode === "register") {
        const response = await authClient.signUp.email({
          email, password, name: String(form.get("name")), callbackURL: "/login?verified=1",
        });
        if (response.error) setError("Das Konto konnte nicht erstellt werden. Prüfe deine Angaben.");
        else {
          setVerifyEmail(email);
          setNotice("Prüfe dein Postfach und bestätige deine E-Mail-Adresse.");
        }
      } else if (mode === "forgot") {
        const response = await authClient.requestPasswordReset({ email, redirectTo: "/reset" });
        if (response.error) setError("Der Link konnte gerade nicht angefordert werden.");
        else setNotice("Falls ein Konto zu dieser Adresse existiert, erhältst du eine E-Mail.");
      } else {
        const token = params.get("token");
        if (!token) { setError("Der Link ist ungültig oder abgelaufen."); return; }
        const response = await authClient.resetPassword({ token, newPassword: password });
        if (response.error) setError("Das Passwort konnte nicht gespeichert werden. Fordere gegebenenfalls einen neuen Link an.");
        else window.location.replace("/login?reset=1");
      }
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  async function resend() {
    setPending(true);
    setError("");
    try {
      const result = await authClient.sendVerificationEmail({ email: verifyEmail, callbackURL: "/login?verified=1" });
      if (result.error) setError("Die Bestätigungsmail konnte nicht versendet werden.");
      else setNotice("Prüfe dein Postfach auf die Bestätigungsmail.");
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  return <main className="entry-wrap">
    <div className="entry-card">
      <Icon className="entry-icon" size={25} aria-hidden="true" />
      <h1>{title}</h1><p className="muted">{help}</p>
      {mode === "login" && data?.user.emailVerified ? <Link to="/decks" className="button primary">Zu meinen Präsentationen <IconArrowRight size={17} aria-hidden="true" /></Link> :
        <form className="stack" onSubmit={(event) => void submit(event)}>
          {mode === "register" && <label>Name <input name="name" autoComplete="name" maxLength={100} required /></label>}
          {mode !== "reset" && <label>E-Mail <input type="email" name="email" autoComplete="email" maxLength={254} required /></label>}
          {mode !== "forgot" && <label>{mode === "reset" ? "Neues Passwort" : "Passwort"}
            <input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? 1 : 10} maxLength={128} required />
          </label>}
          <button className="button primary" disabled={pending}>{button} <IconArrowRight size={17} aria-hidden="true" /></button>
        </form>}
      <ErrorText>{error}</ErrorText>
      {(notice || params.get("verified") || params.get("reset")) && <p className="feedback success" role="status">
        {notice || (params.get("verified") ? "Deine E-Mail-Adresse wurde bestätigt." : "Dein Passwort wurde geändert.")}
      </p>}
      <div className="entry-links">
        {mode !== "login" && <Link to="/login">Zur Anmeldung</Link>}
        {mode === "login" && <><Link to="/register">Konto erstellen</Link><Link to="/forgot">Passwort vergessen</Link></>}
        {verifyEmail && <button className="text-button" onClick={() => void resend()} disabled={pending}>Bestätigung erneut senden</button>}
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

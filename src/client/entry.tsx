import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { IconArrowRight, IconBroadcast } from "@tabler/icons-react";
import { api, message } from "./api";
import { ErrorText } from "./ui";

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

import { useState } from "react";
import { IconCopy, IconExternalLink } from "@tabler/icons-react";
import type { ResultShareSettings } from "../shared/shared-results";
import { api, message, useResource } from "./api";
import { ErrorText, Loading, SlideIcon, slideDetails } from "./ui";

export function ResultShareControls({ room }: { room: string }) {
  const [load, setLoad] = useState(false);
  const path = `/live/${room}/result-share`;
  const { data, error } = useResource<ResultShareSettings>(load ? path : null);
  return <details className="result-share" onToggle={(event) => { if (event.currentTarget.open) setLoad(true); }}>
    <summary>Ergebnisse teilen</summary>
    {data ? <ShareSettings room={room} path={path} initial={data} /> : error ? <ErrorText>{error}</ErrorText> : load && <Loading />}
  </details>;
}

function initialSelection(settings: ResultShareSettings) {
  return settings.link?.indices ?? settings.slides.filter(({ suggested }) => suggested).map(({ index }) => index);
}

function ShareSettings({ room, path, initial }: { room: string; path: string; initial: ResultShareSettings }) {
  const [settings, setSettings] = useState(initial);
  const [indices, setIndices] = useState(() => initialSelection(initial));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const url = settings.link ? new URL(`/results/${room}#${settings.link.token}`, window.location.origin).href : undefined;
  const selectedAll = indices.length === settings.slides.length;
  const saved = settings.link?.indices;
  const changed = !saved || saved.length !== indices.length || saved.some((index) => !indices.includes(index));

  async function save(revoke = false) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const next = await api<ResultShareSettings>(path, revoke ? "DELETE" : "PUT", revoke ? undefined : { indices });
      setSettings(next);
      setIndices(initialSelection(next));
      setNotice(revoke ? "Ergebnislink widerrufen." : saved ? "Freigabe aktualisiert." : "Ergebnislink erstellt.");
    } catch (failure) { setError(message(failure)); }
    finally { setPending(false); }
  }

  if (!settings.slides.length) return <p className="muted">Diese Sitzung enthält keine Folien, die geteilt werden können.</p>;

  return <div className="result-share-fields">
    <p className="muted">Alle Personen mit dem Link können die ausgewählten Folien und ihre freigegebenen Ergebnisse ansehen.</p>
    {settings.slides.some(({ index, type }) => type === "compare" && indices.includes(index)) &&
      <p className="field-note">Geteilte Vergleichsfolien enthalten die beiden Ergebnisse, die dort freigegeben wurden.</p>}
    <fieldset disabled={pending} className="result-share-slides">
      <legend>Folien zum Teilen</legend>
      <button className="text-button" type="button" onClick={() => {
        setIndices(selectedAll ? [] : settings.slides.map(({ index }) => index));
        setNotice("");
      }}>{selectedAll ? "Auswahl leeren" : "Alle auswählbaren Folien markieren"}</button>
      {settings.slides.map(({ index, title, type }) => <label key={index}>
        <input type="checkbox" checked={indices.includes(index)} onChange={(event) => {
          setIndices(event.target.checked ? [...indices, index] : indices.filter((entry) => entry !== index));
          setNotice("");
        }} />
        <SlideIcon type={type} size={16} />
        <span>{index + 1}. {title} <small>{slideDetails[type].label}</small></span>
      </label>)}
    </fieldset>
    <div className="actions">
      <button className="button primary small" type="button" disabled={pending || !indices.length || !changed} onClick={() => void save()}>
        {url ? "Freigabe aktualisieren" : "Ergebnislink erstellen"}
      </button>
      {url && <button className="button quiet small danger-text" type="button" disabled={pending} onClick={() => void save(true)}>Link widerrufen</button>}
    </div>
    {url && <>
      <label>Ergebnislink<input value={url} readOnly onFocus={(event) => event.target.select()} /></label>
      <div className="actions">
        <button className="button outline small" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setNotice("Ergebnislink kopiert."); }
          catch { setNotice("Kopiere den angezeigten Ergebnislink manuell."); }
        }}><IconCopy size={16} aria-hidden="true" /> Link kopieren</button>
        <a className="button quiet small" href={url} target="_blank" rel="noopener noreferrer"><IconExternalLink size={16} aria-hidden="true" /> Ergebnisansicht öffnen</a>
      </div>
    </>}
    <ErrorText>{error}</ErrorText>
    <p className="field-note" role="status">{notice}</p>
  </div>;
}

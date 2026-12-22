import { useId, useState, type CSSProperties, type ReactNode } from "react";
import type { LiveState, ResultGroup } from "../shared/model";
import { useResource } from "./api";
import { ErrorText } from "./ui";

type Props = {
  room: string;
  index: number;
  revision?: number;
  sources: NonNullable<LiveState["resultGroupSources"]>;
  preset?: number;
  moderated: boolean;
  style?: CSSProperties;
  renderResults: (results: ResultGroup["results"]) => ReactNode;
};

export function ResultGroups({ room, index, revision, sources, preset, moderated, style, renderResults }: Props) {
  const [open, setOpen] = useState(preset !== undefined);
  const [source, setSource] = useState(preset === undefined && sources.length !== 1 ? "" : String(preset ?? sources[0].index));
  const labelId = useId();
  const path = open && source !== "" ? `/live/${room}/result-groups?slide=${index}&source=${source}` : null;
  const { data: groups, error } = useResource<ResultGroup[]>(path, revision);

  return <details className="result-groups" open={open} style={style} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Antwortgruppen vergleichen</summary>
    <label>Gruppen nach Antwort auf diese Frage
      <select value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="" disabled>Abstimmung wählen</option>
        {sources.map(({ index, title }) => <option key={index} value={index}>{index + 1}. {title}</option>)}
      </select>
    </label>
    {moderated && <p className="muted result-groups-note">Für den Vergleich zählen freigegebene Beiträge.</p>}
    {error && <ErrorText>{error}</ErrorText>}
    {path && !groups && !error && <p className="muted result-groups-note" role="status">Gruppen werden geladen …</p>}
    {groups && <div className="result-groups-grid">
      {groups.map(({ option, label, results }) => {
        const heading = `${labelId}-${option ?? "unassigned"}`;
        return <section key={option ?? "unassigned"} aria-labelledby={heading} className="result-group">
          <h3 id={heading}>{label}</h3>
          {results.total > 0 ? renderResults(results) : <p className="muted">Keine Antworten</p>}
        </section>;
      })}
    </div>}
  </details>;
}

import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { IconArrowLeft, IconPrinter } from "@tabler/icons-react";
import type { ResultPrintReport } from "../shared/shared-results";
import { useResource } from "./api";
import { ResultSlidePanel } from "./result-slide-panel";
import { ErrorText, Loading, SlideIcon } from "./ui";
import "./result-print.css";

const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });

export function ResultPrintPage({ owner = false }: { owner?: boolean }) {
  const { room = "" } = useParams();
  const id = encodeURIComponent(room);
  const path = owner ? `/live/${id}` : `/results/${id}`;
  const back = owner ? `/host/${id}?slide=0` : path;
  const { data, error } = useResource<ResultPrintReport>(`${path}/print`);

  return <main className="result-report">
    <div className="result-report-back"><Link className="back-link" to={back}><IconArrowLeft size={17} aria-hidden="true" /> Zurück zu den Ergebnissen</Link></div>
    {data ? <PrintSelection key={path} report={data} path={path} /> : error ? <ErrorText>{error}</ErrorText> : <Loading />}
  </main>;
}

function defaultSelection(report: ResultPrintReport) {
  return new Set(report.slides.filter((entry) => !entry.privateSlide && !entry.reserve).map(({ index }) => index));
}

function PrintSelection({ report, path }: { report: ResultPrintReport; path: string }) {
  const [selected, setSelected] = useState(() => defaultSelection(report));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const sheets = useRef<HTMLDivElement>(null);
  const included = report.slides.filter(({ index }) => selected.has(index));
  const image = (id: string) => `/api${path}/images/${id}${path.startsWith("/live/") ? "?view=host" : ""}`;
  const date = report.finishedAt ? dateFormat.format(new Date(report.finishedAt)) : undefined;

  useEffect(() => {
    const previous = document.title;
    const title = `${report.title} · Ergebnisbericht`;
    document.title = title;
    return () => { if (document.title === title) document.title = previous; };
  }, [report.title]);

  async function printReport() {
    const content = sheets.current;
    if (!content || pending || !included.length) return;
    setPending(true);
    setError("");
    try {
      await Promise.all([document.fonts.ready, ...[...content.querySelectorAll("img")].map((image) => image.decode())]);
      if (sheets.current === content) window.print();
    } catch { setError("Ein Bild konnte nicht geladen werden. Lade den Bericht erneut oder entferne die betroffene Folie aus der Auswahl."); }
    finally { setPending(false); }
  }

  return <>
    <header className="page-heading result-report-toolbar">
      <div><h1>{report.title}</h1><p>Ergebnisbericht{date && ` · ${date}`}</p></div>
      <button className="button primary" type="button" disabled={!included.length || pending} onClick={() => void printReport()}>
        <IconPrinter size={18} aria-hidden="true" /> {pending ? "Wird vorbereitet …" : "Drucken / PDF speichern"}
      </button>
    </header>
    {report.slides.length > 0 && <details className="result-report-settings" open>
      <summary>Folien auswählen <small>{included.length} von {report.slides.length}</small></summary>
      <fieldset className="result-report-picker" disabled={pending}>
        <legend className="sr-only">Folien für den Ergebnisbericht</legend>
        {report.slides.map(({ slide, index, privateSlide, reserve }) => <label key={index}>
          <input type="checkbox" checked={selected.has(index)} onChange={(event) => {
            const checked = event.target.checked;
            setSelected((previous) => {
              const next = new Set(previous);
              if (checked) next.add(index);
              else next.delete(index);
              return next;
            });
            setError("");
          }} />
          <SlideIcon type={slide.type} />
          <span>{index + 1}. {slide.title}{privateSlide && <small> · Privat</small>}{reserve && <small> · Reserve</small>}</span>
        </label>)}
      </fieldset>
      <div className="actions">
        <button className="button quiet small" type="button" disabled={pending || !selected.size} onClick={() => { setSelected(new Set()); setError(""); }}>Auswahl leeren</button>
        <button className="button quiet small" type="button" disabled={pending} onClick={() => { setSelected(defaultSelection(report)); setError(""); }}>Vorauswahl wiederherstellen</button>
      </div>
    </details>}
    <ErrorText>{error}</ErrorText>
    {included.length === 0 && <p className="result-report-empty muted">Wähle die Folien für den Ergebnisbericht aus.</p>}
    <div className="result-report-sheets" ref={sheets}>
      {included.map((entry) => <article className="result-report-sheet" key={entry.index}>
        <p className="result-report-caption"><span>{report.title}{date && ` · ${date}`}</span><span>Folie {entry.index + 1}</span></p>
        <ResultSlidePanel data={entry} design={report.design} image={image} formTotal={entry.formTotal} print />
      </article>)}
    </div>
  </>;
}

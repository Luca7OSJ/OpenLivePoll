import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { IconArrowLeft, IconArrowRight, IconPrinter } from "@tabler/icons-react";
import type { SharedResultPage } from "../shared/shared-results";
import { api, ApiError, message } from "./api";
import { ResultSlidePanel } from "./result-slide-panel";
import { ErrorText, Loading } from "./ui";

export function SharedResultsPage() {
  const { room = "" } = useParams();
  const { hash } = useLocation();
  const path = `/results/${encodeURIComponent(room)}`;
  return <main className="shared-results">
    {hash ? <ResultAccess key={`${room}:${hash}`} path={path} token={hash.slice(1)} /> : <ResultView key={room} path={path} />}
  </main>;
}

function ResultAccess({ path, token }: { path: string; token: string }) {
  const [error, setError] = useState("");
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    api(`${path}/access`, "POST", { token }, controller.signal).then(() => {
      if (!controller.signal.aborted) navigate({ pathname, search, hash: "" }, { replace: true });
    }).catch((failure) => { if (!controller.signal.aborted) setError(message(failure)); });
    return () => controller.abort();
  }, [navigate, path, pathname, search, token]);

  return error ? <ErrorText>{error}</ErrorText> : <Loading />;
}

function ResultView({ path }: { path: string }) {
  const [params, setParams] = useSearchParams();
  const index = params.get("slide");
  const endpoint = index === null ? path : `${path}?slide=${encodeURIComponent(index)}`;
  const [resource, setResource] = useState<{ endpoint: string; data?: SharedResultPage; error?: string }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
  const current = resource?.endpoint === endpoint ? resource : undefined;
  const data = current?.data;

  useEffect(() => {
    let active: AbortController | undefined;
    function load() {
      if (active) return;
      const request = new AbortController();
      active = request;
      api<SharedResultPage>(endpoint, "GET", undefined, request.signal).then((response) => {
        if (!request.signal.aborted) setResource({ endpoint, data: response });
      }).catch((failure) => {
        if (request.signal.aborted) return;
        // A temporary connection failure should not erase a result already on screen.
        setResource((previous) => !(failure instanceof ApiError) && previous?.endpoint === endpoint && previous.data
          ? previous : { endpoint, error: message(failure) });
      }).finally(() => { active = undefined; });
    }
    const refresh = () => { if (document.visibilityState === "visible") load(); };
    load();
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      active?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [endpoint]);

  useEffect(() => {
    if (data && focusHeading.current) {
      heading.current?.focus();
      focusHeading.current = false;
    }
  }, [data]);

  if (!data) return current?.error ? <>
    <ErrorText>{current.error}</ErrorText>
    {index !== null && <Link className="button outline small" to={path}>Zu den freigegebenen Folien</Link>}
  </> : <Loading />;
  const { title, slides } = data;
  const position = slides.findIndex((entry) => entry.index === data.index);
  const previous = slides[position - 1];
  const next = slides[position + 1];
  const image = (id: string) => `/api${path}/images/${id}`;

  function move(target: number) {
    focusHeading.current = true;
    setParams({ slide: String(target) });
  }

  return <>
    <div className="page-heading"><div><h1>{title}</h1><p>Geteilte Ergebnisse</p></div>
      <Link to={`${path}/print`} className="button outline small"><IconPrinter size={16} aria-hidden="true" /> Druckansicht</Link>
    </div>
    {slides.length > 1 && <nav className="preview-slide-navigation" aria-label="Geteilte Folien">
      <button className="button outline small" type="button" disabled={!previous} aria-label="Vorherige Folie"
        onClick={() => move(previous.index)}><IconArrowLeft size={17} aria-hidden="true" /></button>
      <label>Folie <select value={data.index} onChange={(event) => move(Number(event.target.value))}>
        {slides.map(({ index, title }, i) => <option value={index} key={index}>{i + 1}. {title}</option>)}
      </select></label>
      <button className="button outline small" type="button" disabled={!next} aria-label="Nächste Folie"
        onClick={() => move(next.index)}><IconArrowRight size={17} aria-hidden="true" /></button>
    </nav>}
    <ResultSlidePanel data={data} design={data.design} image={image} headingRef={heading} />
  </>;
}

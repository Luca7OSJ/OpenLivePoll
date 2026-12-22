import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconArrowLeft, IconArrowRight, IconFileTypePdf } from "@tabler/icons-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { maxImageBatchBytes, maxImageBatchFiles, type Slide } from "../shared/model";
import { ApiError, message, uploadImageBatch } from "./api";
import { ErrorText, Loading } from "./ui";

const maxPdfBytes = 60 * 1024 * 1024;
type LoadedPdf = { document: PDFDocumentProxy; filename: string };

function parsePages(selection: string, pageCount: number, remaining: number): { pages: number[]; error?: string } {
  if (!selection.trim()) return { pages: [] };
  const pages = new Set<number>();
  for (const range of selection.split(",")) {
    const match = /^(\d+)(?:\s*[-–]\s*(\d+))?$/u.exec(range.trim());
    if (!match) return { pages: [], error: "Gib Seitenzahlen oder Bereiche wie 1–3, 5 ein." };
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last < first || last > pageCount) return { pages: [], error: `Wähle Seiten zwischen 1 und ${pageCount}.` };
    for (let page = first; page <= last; page++) {
      pages.add(page);
      if (pages.size > remaining) return { pages: [], error: `Es ist noch Platz für ${remaining} ${remaining === 1 ? "Folie" : "Folien"}.` };
    }
  }
  return { pages: [...pages].sort((a, b) => a - b) };
}

function shorten(value: string, limit: number) {
  return value.length <= limit ? value : `${value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}

function PdfThumbnail({ document, page }: { document: PDFDocumentProxy; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const controller = new AbortController();
    void import("./pdf-reader").then(({ previewPage }) => previewPage(document, page, target, controller.signal))
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [document, page]);
  return failed ? <p className="field-note">Für diese Seite konnte keine Vorschau angezeigt werden.</p>
    : <canvas ref={canvas} width={1} height={1} role="img" aria-label={`Vorschau der PDF-Seite ${page}`} />;
}

export function PdfImport({ remaining, onImport }: { remaining: number; onImport: (slides: Slide[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const fileRequest = useRef<AbortController>(null);
  const importRequest = useRef<AbortController>(null);
  const finish = useRef(onImport);
  const [pdf, setPdf] = useState<LoadedPdf>();
  const [selection, setSelection] = useState("");
  const [preview, setPreview] = useState(1);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const parsed = useMemo(() => parsePages(selection, pdf?.document.numPages ?? 0, remaining), [selection, pdf, remaining]);
  const { pages } = parsed;
  const previewIndex = Math.max(0, pages.indexOf(preview));
  const previewPage = pages[previewIndex];

  useLayoutEffect(() => { finish.current = onImport; }, [onImport]);
  useEffect(() => () => {
    fileRequest.current?.abort();
    importRequest.current?.abort();
  }, []);

  async function pick(file: File) {
    fileRequest.current?.abort();
    setPdf(undefined);
    setSelection("");
    setError("");
    setReading(false);
    if (file.size > maxPdfBytes) { setError("Die PDF-Datei darf höchstens 60 MB groß sein."); return; }
    const controller = new AbortController();
    fileRequest.current = controller;
    setReading(true);
    try {
      const { openPdf } = await import("./pdf-reader");
      const document = await openPdf(file, controller.signal);
      if (controller.signal.aborted) return;
      const last = Math.min(document.numPages, remaining);
      setPdf({ document, filename: file.name.replace(/\.pdf$/iu, "").trim() || "PDF" });
      setSelection(last > 1 ? `1–${last}` : "1");
      setPreview(1);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const password = failure instanceof Error && failure.name === "PasswordException";
      setError(password ? "Öffne eine PDF-Kopie ohne Passwort, um sie zu importieren." : "Öffne eine gültige PDF-Datei.");
    } finally { if (!controller.signal.aborted) setReading(false); }
  }

  async function importSlides() {
    if (!pdf || !pages.length || importRequest.current) return;
    const controller = new AbortController();
    importRequest.current = controller;
    setProgress(0);
    setError("");
    try {
      const { renderPdfSlide } = await import("./pdf-reader");
      const batch: { image: Blob; title: string; imageAlt: string }[] = [];
      const slides: Slide[] = [];
      let bytes = 0;
      async function flush() {
        if (!batch.length) return;
        const saved = await uploadImageBatch(batch.map(({ image }) => image), controller.signal);
        batch.forEach(({ title, imageAlt }, index) => slides.push({ type: "image", title, imageId: saved[index].id, imageAlt, layout: "full" }));
        batch.length = 0;
        bytes = 0;
      }
      for (const page of pages) {
        controller.signal.throwIfAborted();
        const { image, text } = await renderPdfSlide(pdf.document, page, controller.signal);
        if (batch.length >= maxImageBatchFiles || bytes + image.size > maxImageBatchBytes) await flush();
        const title = `${shorten(pdf.filename, 137)} · Seite ${page}`;
        batch.push({ image, title, imageAlt: shorten(text || title, 240) });
        bytes += image.size;
        setProgress(slides.length + batch.length);
      }
      await flush();
      if (!controller.signal.aborted) finish.current(slides);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof ApiError ? message(failure) : "Die ausgewählten Seiten konnten nicht übernommen werden.");
    } finally {
      if (importRequest.current === controller) importRequest.current = null;
      if (!controller.signal.aborted) setProgress(undefined);
    }
  }

  return <section className="pdf-import" aria-label="PDF-Folien übernehmen">
    <div className="actions">
      <input ref={input} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} aria-label="PDF-Datei"
        disabled={progress !== undefined} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void pick(file);
        }} />
      <button className="button outline" type="button" disabled={progress !== undefined} onClick={() => input.current?.click()}>
        <IconFileTypePdf size={18} aria-hidden="true" /> {pdf ? "Andere PDF auswählen" : "PDF auswählen"}
      </button>
      {pdf && <p className="muted">{pdf.filename} · {pdf.document.numPages} {pdf.document.numPages === 1 ? "Seite" : "Seiten"}</p>}
    </div>
    <ErrorText>{error}</ErrorText>
    {reading && <Loading label="PDF wird geöffnet …" />}
    {!pdf && !reading && <p className="field-note">Exportiere deine vorhandenen Folien als PDF. Ausgewählte Seiten werden als Bildfolien übernommen.</p>}
    {pdf && <>
      <label>Seiten für den Import
        <input value={selection} maxLength={600} placeholder="1–3, 5" disabled={progress !== undefined}
          onChange={(event) => { setSelection(event.target.value); setError(""); }} />
      </label>
      {parsed.error ? <ErrorText>{parsed.error}</ErrorText> : <p className="field-note">Einzelne Seiten und Bereiche, zum Beispiel 1–3, 5.</p>}
      {previewPage !== undefined && <figure className="pdf-preview">
        <PdfThumbnail key={previewPage} document={pdf.document} page={previewPage} />
        <figcaption className="actions">
          <button type="button" className="button outline small" aria-label="Vorherige PDF-Seite" disabled={previewIndex === 0}
            onClick={() => setPreview(pages[previewIndex - 1])}><IconArrowLeft size={17} aria-hidden="true" /></button>
          <span>Seite {previewPage}</span>
          <button type="button" className="button outline small" aria-label="Nächste PDF-Seite" disabled={previewIndex === pages.length - 1}
            onClick={() => setPreview(pages[previewIndex + 1])}><IconArrowRight size={17} aria-hidden="true" /></button>
        </figcaption>
      </figure>}
      <div className="actions">
        <button className="button primary" type="button" disabled={!pages.length || progress !== undefined} onClick={() => void importSlides()}>
          {progress === undefined ? `${pages.length || ""} ${pages.length === 1 ? "Bildfolie" : "Bildfolien"} übernehmen`.trim()
            : `${progress} von ${pages.length} Seiten verarbeitet`}
        </button>
        {progress !== undefined && <button className="button quiet" type="button" onClick={() => {
          importRequest.current?.abort();
          importRequest.current = null;
          setProgress(undefined);
        }}>Import abbrechen</button>}
      </div>
    </>}
  </section>;
}

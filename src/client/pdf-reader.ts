import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

const assets = "/assets/pdf";

export async function openPdf(file: File, signal: AbortSignal) {
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const loading = getDocument({
    data,
    cMapUrl: `${assets}/cmaps/`,
    standardFontDataUrl: `${assets}/standard_fonts/`,
    iccUrl: `${assets}/iccs/`,
    wasmUrl: `${assets}/wasm/`,
    useWasm: false,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
    maxImageSize: 30_000_000,
  });
  const stop = () => { void loading.destroy().catch(() => undefined); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await loading.promise;
  } catch (failure) {
    signal.removeEventListener("abort", stop);
    stop();
    throw failure;
  }
}

async function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, size: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: size / Math.max(original.width, original.height) });
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const task = page.render({ canvas, viewport, background: "#ffffff" });
  const cancel = () => task.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try { await task.promise; }
  finally { signal.removeEventListener("abort", cancel); }
}

export async function previewPage(document: PDFDocumentProxy, page: number, canvas: HTMLCanvasElement, signal: AbortSignal) {
  await drawPage(await document.getPage(page), canvas, 500, signal);
}

export async function renderPdfSlide(document: PDFDocumentProxy, pageNumber: number, signal: AbortSignal) {
  const page = await document.getPage(pageNumber);
  const canvas = window.document.createElement("canvas");
  try {
    await drawPage(page, canvas, 1920, signal);
    const [image, content] = await Promise.all([
      new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Die PDF-Seite konnte nicht als Bild gespeichert werden."));
      }, "image/jpeg", .94)),
      page.getTextContent().catch(() => undefined),
    ]);
    signal.throwIfAborted();
    const text = (content?.items ?? []).flatMap((item) => "str" in item ? [item.str] : []).join(" ").replace(/\s+/gu, " ").trim();
    return { image, text };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

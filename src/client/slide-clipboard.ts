import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import { deckDraftSchema, type Slide } from "../shared/model";
import { draftId } from "./editor-draft";

const storageKey = "openlivepoll:slide-clipboard";
const legacyStorageKey = "openmeter:slide-clipboard";
const clipboardSchema = z.object({
  owner: z.string().min(1),
  deckId: z.uuid().optional(),
  slides: deckDraftSchema.shape.slides.min(1),
});
const changes = new EventTarget();
const emptySlides: Slide[] = [];
let tabClipboard: string | null = null;

function readClipboard() {
  if (tabClipboard !== null) return tabClipboard;
  try { return localStorage.getItem(storageKey) ?? localStorage.getItem(legacyStorageKey); }
  catch { return null; }
}

function subscribe(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== legacyStorageKey && event.key !== null) return;
    tabClipboard = null;
    listener();
  }
  window.addEventListener("storage", onStorage);
  changes.addEventListener("change", listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    changes.removeEventListener("change", listener);
  };
}

export function useSlideClipboard(owner?: string) {
  const raw = useSyncExternalStore(subscribe, readClipboard);
  const clipboard = useMemo(() => {
    if (!raw || !owner) return;
    try {
      const { data } = clipboardSchema.safeParse(JSON.parse(raw));
      if (data?.owner === owner) return data;
    } catch { return undefined; }
  }, [raw, owner]);

  function copy(selected: Slide[], deckId: string) {
    const parsed = clipboardSchema.safeParse({ owner, deckId, slides: selected });
    if (!parsed.success) return undefined;
    const encoded = JSON.stringify(parsed.data);
    try {
      localStorage.setItem(storageKey, encoded);
      tabClipboard = null;
    } catch {
      tabClipboard = encoded;
    }
    changes.dispatchEvent(new Event("change"));
    return tabClipboard === null ? "browser" : "tab";
  }

  return { slides: clipboard?.slides ?? emptySlides, deckId: clipboard?.deckId, copy };
}

export function copySlidesWithReferences(slides: Slide[], keepExternalReferences = false): Slide[] {
  const references = new Map(slides.flatMap(({ referenceId }) => referenceId ? [[referenceId, draftId()]] : []));
  const copyReference = (id: string | null) => id ? references.get(id) ?? (keepExternalReferences ? id : null) : null;
  return slides.map((slide) => {
    const copy = { ...slide, referenceId: slide.referenceId ? references.get(slide.referenceId) : undefined,
      resultGroupSource: copyReference(slide.resultGroupSource ?? null) ?? undefined };
    if (copy.type === "compare") return { ...copy, sources: [copyReference(copy.sources[0]), copyReference(copy.sources[1])] };
    return copy;
  });
}

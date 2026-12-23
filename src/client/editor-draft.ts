import { useEffect, useRef, useState } from "react";
import { deckDraftSchema, type Deck, type DeckDraft } from "../shared/model";
import { api, ApiError, message } from "./api";

type Editing = { draft: DeckDraft; index: number };
type DraftChange = { before: Editing; after: Editing };
type DraftHistory = { editing: Editing; past: DraftChange[]; future: DraftChange[] };
type Stored = Editing & { version?: string; creationId?: string; writer?: string };
type Saved = { id?: string; version?: string; draft: DeckDraft };
type SaveIssue = { conflict: boolean; message: string };
const maxHistorySteps = 60;

export function draftId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readDraft(key: string): Stored | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const saved: Stored = JSON.parse(raw);
    if (typeof saved.draft.title === "string" && Array.isArray(saved.draft.slides)) return saved;
  } catch {
    // The local recovery copy is optional.
  }
}

function writeDraft(key: string, value: Stored | null) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // The editor can save to the server if browser storage is unavailable.
  }
}

export function useEditorDraft({ initial, id, folderId, version, account, onCreated }: {
  initial: DeckDraft; id?: string; folderId?: string; version?: string; account: string; onCreated: (saved: Deck) => void;
}) {
  const keyFor = (id?: string) => `editor-draft:${account}:${id ?? "new"}`;
  const [restored] = useState(() => {
    const stored = readDraft(keyFor(id));
    if (!id || !stored || stored.version === version) return stored;
    const serverDraft = deckDraftSchema.safeParse(initial);
    const localDraft = deckDraftSchema.safeParse(stored.draft);
    // A write can reach the server just as the editor is reloaded.
    if (serverDraft.success && localDraft.success && JSON.stringify(serverDraft.data) === JSON.stringify(localDraft.data)) return undefined;
    return stored;
  });
  const [creationId] = useState(() => restored?.creationId ?? draftId());
  const [writer] = useState(draftId);
  const [history, setHistory] = useState<DraftHistory>(() => {
    const draft = restored?.draft ?? initial;
    const storedIndex = restored?.index ?? 0;
    const index = Number.isInteger(storedIndex) ? Math.min(Math.max(0, storedIndex), Math.max(0, draft.slides.length - 1)) : 0;
    return { editing: { draft, index }, past: [], future: [] };
  });
  const [saved, setSaved] = useState<Saved>({ id, version: restored?.version ?? version, draft: initial });
  const outdated = Boolean(id && restored && restored.version !== version);
  const [issue, setIssue] = useState<SaveIssue | null>(outdated ? {
    conflict: true, message: "Diese Präsentation wurde seit deinem letzten Entwurf geändert.",
  } : null);
  const [saving, setSaving] = useState(false);
  const active = useRef(false);
  const latest = useRef(history);
  const textField = useRef<HTMLElement | undefined>(undefined);
  const server = useRef(saved);
  const inFlight = useRef<Promise<Deck | null> | null>(null);
  const copyId = useRef<string | undefined>(undefined);
  const dirty = history.editing.draft !== saved.draft;

  function remember(next: Editing, base: Saved) {
    writeDraft(keyFor(base.id), next.draft !== base.draft ? { ...next, version: base.version, creationId, writer } : null);
  }

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function apply(next: DraftHistory) {
    latest.current = next;
    setHistory(next);
    remember(next.editing, server.current);
    setIssue((current) => current?.conflict ? current : null);
  }

  function finishTextEdit() {
    textField.current = undefined;
  }

  function edit(next: Editing) {
    finishTextEdit();
    apply({ ...latest.current, editing: next });
  }

  function change(next: Editing, field?: HTMLElement) {
    const current = latest.current;
    if (current.editing.draft === next.draft) {
      edit(next);
      return;
    }
    const typing = field && field === textField.current ? current.past.at(-1) : undefined;
    textField.current = field;
    const past = typing ? current.past.slice(0, -1) : current.past.slice(1 - maxHistorySteps);
    apply({
      editing: next,
      past: [...past, { before: typing?.before ?? current.editing, after: next }],
      future: [],
    });
  }

  function restore(direction: "undo" | "redo") {
    const { past, future } = latest.current;
    const undo = direction === "undo";
    const step = (undo ? past : future).at(-1);
    if (!step) return false;
    finishTextEdit();
    apply(undo
      ? { editing: step.before, past: past.slice(0, -1), future: [...future, step] }
      : { editing: step.after, past: [...past, step], future: future.slice(0, -1) });
    return true;
  }

  function persist(snapshot: DeckDraft, copy = false) {
    if (inFlight.current) return inFlight.current;
    const previous = server.current;
    if (!copy && previous.id && previous.version && previous.draft === snapshot) {
      return Promise.resolve({ ...snapshot, id: previous.id, updatedAt: previous.version });
    }

    const destination = copy ? undefined : previous.id;
    const requestId = copy ? (copyId.current ??= draftId()) : creationId;
    // Record which editor owns the recovery copy so a request completing after navigation
    // cannot replace a newer draft in the same tab.
    remember(latest.current.editing, previous);
    setSaving(true);
    setIssue(null);
    const action = api<Deck>(destination ? `/decks/${destination}` : "/decks", destination ? "PUT" : "POST", {
      ...snapshot,
      allowIncomplete: true,
      ...(destination ? { expectedUpdatedAt: previous.version } : { creationId: requestId, folderId }),
    }).then((deck) => {
      const current = { id: deck.id, version: deck.updatedAt, draft: snapshot };
      server.current = current;
      if (active.current || readDraft(keyFor(previous.id))?.writer === writer) {
        remember(latest.current.editing, current);
        if (previous.id !== deck.id) writeDraft(keyFor(previous.id), null);
      }
      if (active.current) {
        setSaved(current);
        if (previous.id !== deck.id) onCreated(deck);
      }
      return deck;
    }, (failure) => {
      if (active.current) setIssue({ conflict: failure instanceof ApiError && failure.status === 412, message: message(failure) });
      return null;
    }).finally(() => {
      inFlight.current = null;
      if (active.current) setSaving(false);
    });
    inFlight.current = action;
    return action;
  }

  return {
    editing: history.editing, edit, change, finishTextEdit, restore,
    canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    savedId: saved.id, savedVersionId: saved.id ?? creationId, dirty, saving, issue, persist, inFlight,
  };
}

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useMatch, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { IconArrowBackUp, IconArrowDown, IconArrowForwardUp, IconArrowLeft, IconArrowRight, IconArrowUp, IconBook, IconChevronDown, IconClipboard, IconCopy, IconPlayerPlay, IconCopyPlus, IconDots, IconDownload, IconEye, IconEyeOff, IconFolderPlus, IconFolderShare, IconHistory, IconLayersIntersect, IconLayoutGrid, IconLogout, IconPalette, IconPlus, IconBroadcast, IconDeviceFloppy, IconSettings, IconTemplate, IconTrash, IconX } from "@tabler/icons-react";
import { adjacentPresentationSlide, canCompareSlide, deckSchema, defaultSettings, isTextResponseSlide, maxDeckSlides, preferredResultGroupSource, resultGroupSources, supportsResultGroups, surveyQuizError, type ComparisonSlide, type Deck, type DeckDraft, type DeckInput, type DeckSummary, type SessionEntry, type Slide, type SlideType } from "../shared/model";
import { folderPath, sortedFolders, type Folder } from "../shared/folders";
import { api, authClient, message, useResource } from "./api";
import { Brand, ErrorText, Loading, SlideIcon, slideDetails, useSite } from "./ui";
import { DeckPreview } from "./preview";
import { newSlide, SlideAuthoring, slideErrorText, SlidePicker } from "./authoring";
import { draftId, useEditorDraft } from "./editor-draft";
import { SlideSequence, type SlideSelectMode } from "./slide-sequence";
import { slideActionShortcut, type SlideAction } from "./slide-action-menu";
import { copySlidesWithReferences, useSlideClipboard } from "./slide-clipboard";
import { presentationTemplates } from "./templates";
import { closeMenu, FolderDialog, FolderShapes, FolderTile, FolderTrail, folderLink, type FolderAction } from "./folders";
import { SpeakerNotesEditor } from "./speaker-notes";
import { DesignSettings } from "./design-settings";
import { LiveSettingsPanel } from "./live-settings-panel";

const example: DeckInput = {
  title: "Workshop-Check-in",
  slides: [
    { type: "text", title: "Willkommen zum Workshop", body: "Öffnet die Teilnahmeansicht und beantwortet die Fragen auf eurem Smartphone." },
    { type: "choice", title: "Worauf freut ihr euch heute?", options: ["Neue Ideen", "Austausch", "Praxisübungen"] },
    { type: "cloud", title: "Mit welchem Wort beschreibt ihr eure Stimmung?" },
    { type: "open", title: "Was wollt ihr heute mitnehmen?" },
    { type: "quiz", title: "Welche Art von Folie sammelt kurze Begriffe?", options: ["Wortwolke", "Textfolie", "Abstimmung"], seconds: 30, correctIndex: 0 },
  ],
};
const untitled = "Unbenannte Präsentation";

function Workspace({ children, editor = false }: { children: ReactNode; editor?: boolean }) {
  const { data } = authClient.useSession();
  const { source, legal } = useSite();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const inLibrary = useMatch("/decks/templates");

  async function accountAction(action: "logout" | "delete") {
    setError("");
    if (action === "delete" && !window.confirm("Möchtest du eine Bestätigungsmail zur Löschung deines Kontos und deiner Präsentationen anfordern?")) return;
    try {
      const result = action === "logout" ? await authClient.signOut() : await authClient.deleteUser({ callbackURL: "/" });
      if (result.error) { setError("Die Aktion konnte nicht abgeschlossen werden."); return; }
      if (action === "logout") navigate("/");
      else setNotice("Prüfe dein Postfach und bestätige die Löschung über den Link.");
    } catch (failure) { setError(message(failure)); }
  }

  return <div className={editor ? "workspace editor-workspace" : "workspace"}>
    {!editor && <aside className="sidebar">
      <Brand to="/decks" />
      <nav aria-label="Arbeitsbereich">
        <Link className="workspace-nav" aria-current={inLibrary ? undefined : "page"} to="/decks"><IconLayoutGrid size={18} aria-hidden="true" /> Präsentationen</Link>
        <Link className="workspace-nav" aria-current={inLibrary ? "page" : undefined} to="/decks/templates"><IconTemplate size={18} aria-hidden="true" /> Vorlagen</Link>
        <Link className="workspace-nav" to="/join"><IconBroadcast size={18} aria-hidden="true" /> Einer Sitzung beitreten</Link>
      </nav>
      <div className="sidebar-foot">
        {source && <a className="workspace-nav" href={source}><IconBook size={17} aria-hidden="true" /> Quellcode</a>}
        {legal && <a className="workspace-nav" href={legal}>Datenschutz &amp; Impressum</a>}
      </div>
    </aside>}
    <div className="workspace-main">
      <header className="workspace-top">
        {editor ? <>
          <Brand to="/decks" />
          <Link className="workspace-nav editor-join" to="/join"><IconBroadcast size={18} aria-hidden="true" /> Teilnehmen</Link>
        </> : <span className="top-label">Arbeitsbereich</span>}
        <details className="profile-menu"><summary>
          <span>{data?.user.name || "Host"}</span><IconChevronDown size={15} aria-hidden="true" />
        </summary><div className="menu-popover">
          {editor && source && <a href={source}><IconBook size={16} aria-hidden="true" /> Quellcode</a>}
          {editor && legal && <a href={legal}>Datenschutz &amp; Impressum</a>}
          <button onClick={() => void accountAction("logout")}><IconLogout size={16} aria-hidden="true" /> Abmelden</button>
          <button className="danger-text" onClick={() => void accountAction("delete")}><IconTrash size={16} aria-hidden="true" /> Konto löschen</button>
        </div></details>
      </header>
      <main className="workspace-content">
        <ErrorText>{error}</ErrorText>
        {notice && <p className="feedback success" role="status">{notice}</p>}
        {children}
      </main>
    </div>
  </div>;
}

export function Dashboard() {
  const { folder: folderId } = useParams();
  const [revision, setRevision] = useState(0);
  const { data, error } = useResource<DeckSummary[]>("/decks", revision);
  const { data: folders, error: folderError } = useResource<Folder[]>("/folders", revision);
  const [folderAction, setFolderAction] = useState<FolderAction>();
  const [notice, setNotice] = useState<{ text: string; folderId?: string }>();
  const [removed, setRemoved] = useState<string[]>([]);
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState("");
  const navigate = useNavigate();
  const allDecks = data?.filter(({ id }) => !removed.includes(id));
  const trail = folders ? folderPath(folders, folderId) : [];
  const current = trail.at(-1);
  const missing = Boolean(folders && folderId && !current);
  const decks = folders && allDecks?.filter((deck) => deck.folderId === folderId);
  const subfolders = folders ? sortedFolders(folders, folderId ?? null) : [];
  const newDeck = folderId ? `/decks/new?folder=${folderId}` : "/decks/new";

  async function deleteFolder(folder: Folder) {
    const target = folders?.find(({ id }) => id === folder.parentId)?.name ?? "Meine Präsentationen";
    if (!window.confirm(`Ordner „${folder.name}“ löschen? Der Inhalt bleibt erhalten und liegt danach unter „${target}“.`)) return;
    setPending(folder.id);
    setActionError("");
    setNotice(undefined);
    try {
      await api(`/folders/${folder.id}`, "DELETE");
      setNotice({ text: `Ordner „${folder.name}“ gelöscht.`, folderId });
      setRevision((value) => value + 1);
    } catch (failure) { setActionError(message(failure)); }
    finally { setPending(""); }
  }

  async function action(kind: "example" | "delete" | "start", deck?: DeckSummary) {
    setPending(deck?.id ?? "example");
    setActionError("");
    try {
      if (kind === "example") {
        const saved = await api<Deck>("/decks", "POST", { ...example, folderId });
        navigate(`/decks/${saved.id}`);
      } else if (deck && kind === "delete") {
        if (!window.confirm(`„${deck.title.trim() || untitled}“ und die zugehörigen Sitzungen löschen?`)) return;
        await api(`/decks/${deck.id}`, "DELETE");
        setRemoved((ids) => [...ids, deck.id]);
      } else if (deck) {
        const room = deck.activeRoom ? { id: deck.activeRoom } : await api<{ id: string }>(`/decks/${deck.id}/rooms`, "POST", {
          expectedUpdatedAt: deck.updatedAt,
        });
        navigate(`/host/${room.id}`);
      }
    } catch (failure) { setActionError(message(failure)); }
    finally { setPending(""); }
  }

  return <Workspace>
    {folderId && <FolderTrail path={trail.slice(0, -1)} />}
    <div className="page-heading">
      {folderId ? <h1>{current?.name ?? (missing ? "Ordner nicht gefunden" : "Ordner")}</h1>
        : <div><h1>Meine Präsentationen</h1><p>Erstelle Folien und starte eine interaktive Sitzung.</p></div>}
      {!missing && <div className="actions">
        <button type="button" className="button outline" disabled={!folders} onClick={() => setFolderAction({ kind: "create", parentId: folderId ?? null })}>
          <IconFolderPlus size={18} aria-hidden="true" /> Neuer Ordner</button>
        <Link to={newDeck} className="button primary"><IconPlus size={19} aria-hidden="true" /> Neue Präsentation</Link>
      </div>}
    </div>
    <ErrorText>{error || folderError || actionError}</ErrorText>
    {notice && notice.folderId === folderId && <p className="feedback success" role="status">{notice.text}</p>}
    {!decks && !error && !folderError && <Loading />}
    {missing && <Link to="/decks" className="button outline">Zu meinen Präsentationen</Link>}
    {folders && allDecks && subfolders.length > 0 && <>
      <FolderShapes />
      <ul className="folder-grid" aria-label="Ordner">
        {subfolders.map((folder) => {
          const inside = allDecks.filter((deck) => deck.folderId === folder.id);
          const nested = sortedFolders(folders, folder.id);
          return <FolderTile key={folder.id} folder={folder} disabled={Boolean(pending)}
            titles={[...inside.map(({ title }) => title.trim() || untitled), ...nested.map(({ name }) => name)]}
            deckCount={inside.length} folderCount={nested.length}
            onAction={setFolderAction} onDelete={(entry) => void deleteFolder(entry)} />;
        })}
      </ul>
    </>}
    {decks?.length === 0 && folderId && !missing && subfolders.length === 0 && <div className="empty-panel">
      <h2>Dieser Ordner ist leer</h2>
      <p>Erstelle hier eine Präsentation oder verschiebe eine vorhandene über ihr Drei-Punkte-Menü hierher.</p>
    </div>}
    {decks?.length === 0 && !folderId && subfolders.length === 0 && <div className="empty-panel">
      <IconLayersIntersect className="empty-icon" size={28} aria-hidden="true" />
      <h2>Deine erste Präsentation</h2>
      <p>Beginne mit eigenen Folien oder öffne den Beispiel-Workshop mit Abstimmung, Wortwolke und Quiz.</p>
      <div className="actions">
        <Link to={newDeck} className="button primary"><IconPlus size={17} aria-hidden="true" /> Präsentation erstellen</Link>
        <button className="button outline" disabled={Boolean(pending)} onClick={() => void action("example")}><IconCopyPlus size={16} aria-hidden="true" /> Beispiel erstellen</button>
      </div>
    </div>}
    {decks && decks.length > 0 && <div className="deck-grid">
      {decks.map((deck) => {
        const title = deck.title.trim() || untitled;
        return <article className="deck-card" key={deck.id}>
          <Link className="deck-thumb" to={`/decks/${deck.id}`} aria-label={`${title} bearbeiten`}>
            <div className="deck-sheet">
              {deck.types.slice(0, 4).map((type) => <SlideIcon key={type} type={type} size={21} />)}
            </div>
          </Link>
          <div className="deck-card-body">
            <div className="deck-card-top">
              <div>
                <h2><Link to={`/decks/${deck.id}`}>{title}</Link></h2>
                <p>{!deck.ready && "Entwurf · "}{deck.slideCount} {deck.slideCount === 1 ? "Folie" : "Folien"} · {new Date(deck.updatedAt).toLocaleDateString("de-DE")}</p>
              </div>
              <details className="card-menu">
                <summary aria-label={`Optionen für ${title}`}><IconDots size={21} aria-hidden="true" /></summary>
                <div className="menu-popover">
                  <button type="button" disabled={Boolean(pending)} onClick={(event) => {
                    closeMenu(event.currentTarget);
                    setFolderAction({ kind: "move-deck", id: deck.id, title, folderId: deck.folderId ?? null });
                  }}><IconFolderShare size={15} aria-hidden="true" /> Verschieben</button>
                  <button className="danger-text" disabled={Boolean(pending)} onClick={() => void action("delete", deck)}>
                    <IconTrash size={15} aria-hidden="true" /> Löschen</button>
                </div>
              </details>
            </div>
            {deck.ready || deck.activeRoom
              ? <button className="button outline" disabled={Boolean(pending)} onClick={() => void action("start", deck)}>
                <IconPlayerPlay size={16} aria-hidden="true" /> {deck.activeRoom ? "Sitzung öffnen" : deck.survey ? "Umfrage öffnen" : "Präsentieren"}</button>
              : <Link className="button outline" to={`/decks/${deck.id}`}>Weiter bearbeiten <IconArrowRight size={16} aria-hidden="true" /></Link>}
          </div>
        </article>;
      })}
      <button className="deck-example" disabled={Boolean(pending)} onClick={() => void action("example")}>
        <span><IconCopyPlus size={22} aria-hidden="true" /> Beispiel erstellen</span><IconArrowRight size={19} aria-hidden="true" />
      </button>
    </div>}
    {folderAction && folders && <FolderDialog action={folderAction} folders={folders} close={() => setFolderAction(undefined)}
      done={(text) => { setActionError(""); setNotice({ text, folderId }); setRevision((value) => value + 1); }} />}
  </Workspace>;
}

export function TemplateLibrary() {
  const navigate = useNavigate();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const requestIds = useRef(new Map<string, string>());

  async function create(template: typeof presentationTemplates[number]) {
    if (pending) return;
    setPending(template.id);
    setError("");
    const creationId = requestIds.current.get(template.id) ?? draftId();
    requestIds.current.set(template.id, creationId);
    try {
      const saved = await api<Deck>("/decks", "POST", { ...template.deck, creationId });
      navigate(`/decks/${saved.id}`);
    } catch (failure) { setError(message(failure)); }
    finally { setPending(""); }
  }

  return <Workspace>
    <div className="page-heading"><div>
      <h1>Präsentationsvorlagen</h1>
      <p>Wähle eine Vorlage und passe Fragen, Antworten und Reihenfolge an.</p>
    </div></div>
    <ErrorText>{error}</ErrorText>
    <div className="template-decks">
      {presentationTemplates.map((template) => <article className="template-deck" key={template.id} aria-labelledby={`template-${template.id}`}>
        <header>
          <h2 id={`template-${template.id}`}>{template.deck.title}</h2>
          <p>{template.description}</p>
        </header>
        <ol aria-label="Enthaltene Folien">
          {template.deck.slides.map((entry) => <li key={entry.title}>
            <SlideIcon type={entry.type} size={19} />
            <span>{entry.title}<span className="template-type">{slideDetails[entry.type].label}</span></span>
          </li>)}
        </ol>
        <button type="button" className="button outline" disabled={Boolean(pending)}
          onClick={() => void create(template)}>
          {pending === template.id ? "Wird erstellt …" : "Vorlage verwenden"} <IconArrowRight size={17} aria-hidden="true" />
        </button>
      </article>)}
    </div>
  </Workspace>;
}

export function Editor() {
  const { deck = "new" } = useParams();
  const [query] = useSearchParams();
  const [created, setCreated] = useState<{ deck: Deck; editorKey: string }>();
  const navigate = useNavigate();
  const adopted = created?.deck.id === deck ? created : undefined;
  const { data, error } = useResource<Deck>(deck === "new" || adopted ? null : `/decks/${deck}`);
  const saved = adopted?.deck ?? data;
  const editorKey = adopted?.editorKey ?? deck;
  const initial = deck === "new" ? { title: "", slides: [] } : saved;
  if (initial) return <EditDeck key={editorKey} initial={initial} id={saved?.id} version={saved?.updatedAt}
    folderId={saved ? saved.folderId : query.get("folder") ?? undefined}
    onCreated={(createdDeck) => {
      // Changing the URL after the first save keeps the same editor and focused input.
      setCreated({ deck: createdDeck, editorKey });
      navigate(`/decks/${createdDeck.id}`, { replace: true });
    }} />;
  return <Workspace editor>{error ? <ErrorText>{error}</ErrorText> : <Loading />}</Workspace>;
}

function isTextControl(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement &&
    ["text", "search", "url", "number", "email", "tel", "password"].includes(target.type);
}

function referenceSlide(slides: Slide[], index: number) {
  const slide = slides[index];
  if (slide.referenceId) return slide.referenceId;
  const referenceId = draftId();
  slides[index] = { ...slide, referenceId };
  return referenceId;
}

type PresentationProblem = { key: string; label: string; detail: string; path: readonly PropertyKey[] };

function presentationProblems(draft: DeckDraft, issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  const problems = new Map<string, PresentationProblem>();
  for (const { path, message } of issues) {
    const position = path[0] === "slides" && typeof path[1] === "number" ? path[1] : undefined;
    const slide = position === undefined ? undefined : draft.slides[position];
    const key = position === undefined ? String(path[0]) : `slide-${position}`;
    if (problems.has(key)) continue;
    const label = slide && position !== undefined ? `${position + 1}. ${slide.title.trim() || slideDetails[slide.type].label}`
      : path[0] === "title" ? "Titel der Präsentation" : path[0] === "settings" ? "Live-Einstellungen" : "Folien";
    const detail = slide ? slideErrorText(slide, path.slice(2))
      : path[0] === "title" ? "Gib der Präsentation einen Titel."
      : path[0] === "settings" ? path[1] === "pace" ? message || surveyQuizError : "Prüfe die Live-Einstellungen."
      : draft.slides.length ? "Plane mindestens eine Folie für die Präsentation ein." : "Füge zuerst eine Folie hinzu.";
    problems.set(key, { key, label, detail, path });
  }
  return [...problems.values()];
}

function EditDeck({ initial, id, folderId, version, onCreated }: {
  initial: DeckDraft; id?: string; folderId?: string; version?: string; onCreated: (saved: Deck) => void;
}) {
  const login = authClient.useSession();
  const clipboard = useSlideClipboard(login.data?.user.id);
  const { editing, edit, change, finishTextEdit, restore, canUndo, canRedo,
    savedId, savedVersionId, dirty, saving, issue, persist, inFlight } = useEditorDraft({
    initial, id, folderId, version, account: login.data?.user.id ?? "local", onCreated,
  });
  const [preview, setPreview] = useState(false);
  const [overview, setOverview] = useState(false);
  const [pending, setPending] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [editorPanel, setEditorPanel] = useState<"design" | "session" | null>(null);
  const designPanel = useId();
  const sessionPanel = useId();
  const [picker, setPicker] = useState<"insert" | "replace" | null>(null);
  const [selection, setSelection] = useState<{ positions: Set<number>; anchor: number }>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const titleInput = useRef<HTMLInputElement>(null);
  const presentButton = useRef<HTMLButtonElement>(null);
  const startOptions = useRef<HTMLDetailsElement>(null);
  const readinessHeading = useRef<HTMLHeadingElement>(null);
  const readinessId = useId();
  const authoringCanvas = useRef<HTMLElement>(null);
  const sequenceRef = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const typeButton = useRef<HTMLButtonElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const paceSelect = useRef<HTMLSelectElement>(null);
  const promptDescription = useRef<HTMLInputElement>(null);
  const slideItemInputs = useRef<(HTMLInputElement | null)[]>([]);
  const textFilterPanel = useRef<HTMLDetailsElement>(null);
  const fieldInChange = useRef<HTMLElement | undefined>(undefined);
  const navigate = useNavigate();
  const { draft, index } = editing;
  const slide = draft.slides[index];
  const groupSources = supportsResultGroups(slide?.type) ? resultGroupSources(draft.slides, index) : [];
  const groupPreset = preferredResultGroupSource(draft.slides, index);
  const showOverview = overview && Boolean(slide);
  const remaining = maxDeckSlides - draft.slides.length;
  const targets = selection ? [...selection.positions].sort((a, b) => a - b) : [index];
  const canMove = (direction: -1 | 1) => targets.some((position) =>
    Boolean(draft.slides[position + direction]) && !selection?.positions.has(position + direction));
  const canSkip = targets.some((position) => !draft.slides[position]?.presentation?.skip);
  const canCompare = targets.length > 0 && targets.length <= 2 && targets.every((position) => canCompareSlide(draft.slides[position]));
  const noun = selection ? "Folien" : "Folie";
  const pasteLabel = clipboard.slides.length === 1 ? "Folie einfügen" : "Folien einfügen";
  const skippedLabel = canSkip ? "Überspringen" : "Wieder zeigen";
  const slideActions: SlideAction[] = [
    { id: "add", label: "Folie danach hinzufügen", name: "Folie danach hinzufügen",
      icon: <IconPlus size={17} aria-hidden="true" />, run: toggleAddSlide, disabled: remaining === 0 },
    { id: "copy", label: "Kopieren", name: `${noun} kopieren`, icon: <IconCopy size={18} aria-hidden="true" />,
      run: copySlides, disabled: !targets.length, keys: "Control+C Meta+C" },
    { id: "paste", label: pasteLabel, name: pasteLabel, icon: <IconClipboard size={18} aria-hidden="true" />,
      run: pasteSlides, disabled: clipboard.slides.length === 0, keys: "Control+V Meta+V" },
    { id: "duplicate", label: "Duplizieren", name: `${noun} duplizieren`, icon: <IconCopyPlus size={16} aria-hidden="true" />,
      run: duplicateSlide, disabled: !targets.length || remaining < targets.length, text: true, keys: "Control+D Meta+D" },
    { id: "skip", label: skippedLabel, name: `${noun} ${canSkip ? "überspringen" : "wieder zeigen"}`,
      icon: canSkip ? <IconEyeOff size={16} aria-hidden="true" /> : <IconEye size={16} aria-hidden="true" />,
      run: toggleSkippedSlide, disabled: !targets.length, text: true },
    ...(canCompare ? [{
      id: "compare" as const, label: "Vergleichen", name: "Vergleichsfolie erstellen", icon: <SlideIcon type="compare" size={16} />,
      run: compareSelection, disabled: remaining === 0, text: true,
    }] : []),
    { id: "up", label: "Nach oben", name: `${noun} nach oben`, icon: <IconArrowUp size={18} aria-hidden="true" />,
      run: () => moveSelected(-1), disabled: !canMove(-1) },
    { id: "down", label: "Nach unten", name: `${noun} nach unten`, icon: <IconArrowDown size={18} aria-hidden="true" />,
      run: () => moveSelected(1), disabled: !canMove(1) },
    { id: "delete", label: "Löschen", name: `${noun} löschen`, icon: <IconTrash size={17} aria-hidden="true" />,
      run: removeSlide, disabled: !targets.length, keys: "Delete" },
  ];
  const settings = draft.settings ?? defaultSettings;
  const firstSlide = adjacentPresentationSlide(draft.slides, -1, 1);
  const showTextFilter = Boolean(settings.textFilter?.length) || draft.slides.some(isTextResponseSlide);
  const validated = useMemo(() => deckSchema.safeParse(draft), [draft]);
  const problems = validated.success ? [] : presentationProblems(draft, validated.error.issues);
  const saveInBackground = useEffectEvent((snapshot: DeckDraft) => {
    void persist(snapshot);
  });

  useEffect(() => {
    if (!dirty || saving || pending || issue) return;
    const timer = window.setTimeout(() => saveInBackground(draft), 650);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, saving, pending, issue]);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const menu = startOptions.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function update(nextDraft: DeckDraft, nextIndex = index) {
    change({ draft: nextDraft, index: nextIndex }, fieldInChange.current);
    setNotice("");
    setError("");
  }

  function restoreEdit(direction: "undo" | "redo") {
    if (!restore(direction)) return;
    setPicker(null);
    setSelection(undefined);
    setFocusRequest(0);
    setNotice("");
    setError("");
  }

  function runSlideAction(action: SlideAction) {
    action.run();
    const focusEditor = action.id === "add" || action.id === "compare" || !showOverview && (
      action.id === "paste" && clipboard.slides.length <= remaining || action.id === "duplicate" && !selection
    );
    if (focusEditor) return;
    requestAnimationFrame(() => {
      const active = sequenceRef.current?.querySelector<HTMLElement>('.slide-entry[aria-current="step"]');
      (active ?? titleInput.current)?.focus({ preventScroll: true });
    });
  }

  const editorShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (pending || event.defaultPrevented || event.isComposing || event.altKey) return;
    const target = event.target;
    if (isTextControl(target) || target instanceof HTMLElement && (target.isContentEditable || target.closest(".slide-action-menu"))) return;
    const key = event.key.toLowerCase();
    const modified = event.metaKey || event.ctrlKey;
    if (modified && key === "z" && (event.shiftKey ? canRedo : canUndo)) {
      event.preventDefault();
      restoreEdit(event.shiftKey ? "redo" : "undo");
    } else if (key === "y" && event.ctrlKey && !event.shiftKey && canRedo) {
      event.preventDefault();
      restoreEdit("redo");
    } else {
      const shortcut = slideActionShortcut(event);
      if (!shortcut) return;
      const scope = shortcut === "copy" ? ".slide-sequence, .authoring-slide-tools" : ".slide-entry, .slide-action-trigger, .authoring-slide-tools";
      const inSlideTools = target instanceof HTMLElement && target.closest(scope);
      if (shortcut === "paste" ? picker === "replace" || target instanceof HTMLSelectElement : !slide || !inSlideTools) return;
      if (shortcut === "copy" && window.getSelection()?.toString()) return;
      const action = slideActions.find(({ id, disabled }) => id === shortcut && !disabled);
      if (action) {
        event.preventDefault();
        if (shortcut === "copy") action.run();
        else runSlideAction(action);
      }
    }
  });
  useEffect(() => {
    if (preview) return;
    const listen = (event: KeyboardEvent) => editorShortcut(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [preview]);

  function changeSlide(updated: Slide) {
    update({ ...draft, slides: draft.slides.map((entry, i) => i === index ? updated : entry) });
  }

  function finishPicking() {
    setPicker(null);
    setFocusRequest((request) => request + 1);
  }

  function insertSlides(incoming: Slide[], message = "") {
    if (!incoming.length || incoming.length > remaining) return;
    const slides = [...draft.slides];
    const position = slide ? index + 1 : 0;
    if (!slide) setOverview(false);
    slides.splice(position, 0, ...structuredClone(incoming));
    update({ ...draft, slides }, position);
    if (message) setNotice(message);
    finishPicking();
  }

  function copySlides() {
    if (!slide || !targets.length) return;
    const scope = clipboard.copy(targets.map((position) => draft.slides[position]), savedVersionId);
    if (!scope) {
      setError("Die Folien konnten nicht kopiert werden.");
      return;
    }
    setError("");
    const copied = targets.length === 1 ? "Eine Folie kopiert" : `${targets.length} Folien kopiert`;
    setNotice(scope === "tab" ? `${copied} · in diesem Tab verfügbar.` : `${copied}.`);
  }

  function pasteSlides() {
    const { slides: incoming } = clipboard;
    if (!incoming.length) return;
    if (incoming.length > remaining) {
      setError(remaining === 0 ? `Die Präsentation enthält bereits ${maxDeckSlides} Folien.`
        : `In dieser Präsentation ist noch Platz für ${remaining === 1 ? "eine Folie" : `${remaining} Folien`}.`);
      return;
    }
    setSelection(undefined);
    insertSlides(copySlidesWithReferences(incoming, clipboard.deckId === savedVersionId),
      incoming.length === 1 ? "Eine Folie eingefügt." : `${incoming.length} Folien eingefügt.`);
  }

  function selectComparisonSource(slot: 0 | 1, position?: number) {
    if (slide?.type !== "compare") return;
    const slides = [...draft.slides];
    const source = position === undefined ? null : referenceSlide(slides, position);
    const sources: ComparisonSlide["sources"] = [...slide.sources];
    sources[slot] = source;
    slides[index] = { ...slide, sources };
    update({ ...draft, slides });
  }

  function selectResultGroupSource(position?: number) {
    if (!slide) return;
    const slides = [...draft.slides];
    const resultGroupSource = position === undefined ? undefined : referenceSlide(slides, position);
    slides[index] = { ...slide, resultGroupSource };
    update({ ...draft, slides });
  }

  function compareSelection() {
    if (!canCompare || !remaining) return;
    const slides = [...draft.slides];
    const [first, second] = targets;
    const sources: ComparisonSlide["sources"] = [referenceSlide(slides, first), second === undefined ? null : referenceSlide(slides, second)];
    const position = (second ?? first) + 1;
    slides.splice(position, 0, { type: "compare", title: "Ergebnisse im Vergleich", sources });
    update({ ...draft, slides }, position);
    setSelection(undefined);
    setOverview(false);
    finishPicking();
  }

  function choose(selection: SlideType | Slide, multiple = false) {
    const type = typeof selection === "string" ? selection : selection.type;
    if (picker !== "replace" || !slide) {
      insertSlides([typeof selection === "string" ? newSlide(type, undefined, multiple) : selection]);
      return;
    }
    changeSlide(type === "choice" && slide.type === "choice" ? { ...slide, maxSelections: multiple ? 2 : 1 }
      : newSlide(type, slide, multiple));
    setNotice("Folientyp geändert.");
    finishPicking();
  }

  function closePicker() {
    const trigger = picker === "replace" ? typeButton : addButton;
    setPicker(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  function openTextFilter() {
    const panel = textFilterPanel.current;
    if (!panel) return;
    setEditorPanel("session");
    panel.open = true;
    requestAnimationFrame(() => panel.querySelector("summary")?.focus());
  }

  function toggleLiveSettings() {
    if (editorPanel === "session") {
      setEditorPanel(null);
      return;
    }
    setEditorPanel("session");
    requestAnimationFrame(() => paceSelect.current?.focus());
  }

  function selectSlide(position: number, mode: SlideSelectMode) {
    if (mode === "toggle") {
      const positions = new Set(selection?.positions ?? [index]);
      if (positions.has(position)) positions.delete(position);
      else positions.add(position);
      setSelection({ positions, anchor: position });
    } else if (mode === "range") {
      const anchor = selection?.anchor ?? index;
      const first = Math.min(anchor, position);
      const length = Math.abs(anchor - position) + 1;
      setSelection({ positions: new Set(Array.from({ length }, (_, i) => first + i)), anchor });
    }
    edit({ draft, index: position });
    setPicker(null);
    setFocusRequest(0);
  }

  function prepareSlideMenu(position: number) {
    if (selection && !selection.positions.has(position)) setSelection(undefined);
    selectSlide(position, "browse");
  }

  function toggleAddSlide() {
    setSelection(undefined);
    setOverview(false);
    setPicker(picker === "insert" ? null : "insert");
  }

  function toggleOverview() {
    setPicker(null);
    setFocusRequest(0);
    setOverview(!showOverview);
  }

  function openSlideFromOverview(position: number) {
    selectSlide(position, "browse");
    setOverview(false);
    setFocusRequest(1);
  }

  function toggleSelection() {
    setSelection(selection ? undefined : { positions: new Set(), anchor: index });
    setPicker(null);
  }

  function applySlideOrder(order: number[], focused: number, moved: number) {
    if (order.every((position, i) => position === i)) return;
    const position = order.indexOf(focused);
    update({ ...draft, slides: order.map((original) => draft.slides[original]) }, position);
    if (selection) setSelection({
      positions: new Set(order.flatMap((original, i) => selection.positions.has(original) ? [i] : [])),
      anchor: order.indexOf(selection.anchor),
    });
    setNotice(moved === 1 ? `Folie an Position ${position + 1} verschoben.` : `${moved} Folien verschoben.`);
    setFocusRequest(0);
  }

  function moveSlide(from: number, to: number) {
    if (from === to || to < 0 || to >= draft.slides.length) return;
    const moving = selection?.positions.has(from) ? targets : [from];
    if (moving.includes(to)) return;
    const order = draft.slides.flatMap((_, position) => moving.includes(position) ? [] : [position]);
    order.splice(order.indexOf(to) + Number(from < to), 0, ...moving);
    applySlideOrder(order, from, moving.length);
  }

  function moveSelected(direction: -1 | 1) {
    if (!canMove(direction)) return;
    const positions = selection?.positions ?? new Set([index]);
    const order = draft.slides.map((_, i) => i);
    const sequence = direction === -1 ? order.slice(1) : order.slice(0, -1).reverse();
    for (const position of sequence) {
      const next = position + direction;
      if (positions.has(order[position]) && !positions.has(order[next])) {
        [order[position], order[next]] = [order[next], order[position]];
      }
    }
    applySlideOrder(order, positions.has(index) ? index : targets[0], targets.length);
  }

  function duplicateSlide() {
    if (!slide || !targets.length || remaining < targets.length) return;
    const position = targets[targets.length - 1] + 1;
    const slides = [...draft.slides];
    slides.splice(position, 0, ...copySlidesWithReferences(targets.map((target) => draft.slides[target]), true));
    update({ ...draft, slides }, position);
    setNotice(targets.length === 1 ? "Folie dupliziert." : `${targets.length} Folien dupliziert.`);
    if (selection) setSelection({
      positions: new Set(targets.map((_, i) => position + i)), anchor: position,
    });
    else setFocusRequest((request) => request + 1);
  }

  function removeSlide() {
    if (!slide || !targets.length) return;
    update({ ...draft, slides: draft.slides.filter((_, i) => !targets.includes(i)) }, Math.max(0, targets[0] - 1));
    setSelection(undefined);
    setNotice(targets.length === 1 ? "Folie entfernt." : `${targets.length} Folien entfernt.`);
    setFocusRequest(0);
  }

  function toggleSkippedSlide() {
    if (!slide || !targets.length) return;
    const slides = draft.slides.map((entry, i) => targets.includes(i) && Boolean(entry.presentation?.skip) !== canSkip
      ? { ...entry, presentation: { ...entry.presentation, skip: canSkip || undefined } } : entry);
    update({ ...draft, slides });
    const label = targets.length === 1 ? "Folie" : `${targets.length} Folien`;
    setNotice(canSkip ? `${label} als Reserve markiert.` : `${label} beim Präsentieren wieder eingeplant.`);
  }

  function focusProblem({ path }: PresentationProblem) {
    if (path[0] === "title") {
      titleInput.current?.focus();
    } else if (path[0] === "settings") {
      setOverview(false);
      setEditorPanel("session");
      requestAnimationFrame(() => paceSelect.current?.focus());
    } else if (path[0] === "slides" && typeof path[1] === "number") {
      edit({ draft, index: path[1] });
      setOverview(false);
      setPicker(null);
      setSelection(undefined);
      if (path[2] === "title") {
        setFocusRequest((request) => request + 1);
        return;
      }
      setFocusRequest(0);
      requestAnimationFrame(() => {
        const [field, position] = path.slice(2);
        if ((field === "options" || field === "statements" || field === "acceptedAnswers") && typeof position === "number") {
          (slideItemInputs.current[position] ?? authoringCanvas.current)?.focus();
        } else if (field === "promptImage" && position === "imageAlt" && promptDescription.current) {
          const section = promptDescription.current.closest("details");
          if (section) section.open = true;
          promptDescription.current.focus();
        } else authoringCanvas.current?.focus();
      });
    } else if (draft.slides.length) {
      sequenceRef.current?.querySelector<HTMLElement>('.slide-entry[aria-current="step"]')?.focus();
    }
  }

  async function save(start: boolean, copy = false, startAt?: number) {
    if (pending || issue?.conflict && !copy) return;
    setError("");
    setNotice("");
    if (start && !validated.success) {
      if (problems.length === 1 && !readinessOpen) {
        setError(problems[0].detail);
        focusProblem(problems[0]);
      } else {
        setReadinessOpen(true);
        requestAnimationFrame(() => readinessHeading.current?.focus());
      }
      return;
    }
    setPending(true);
    try {
      await inFlight.current;
      const saved = await persist(draft, copy);
      if (!saved) return;
      if (start) {
        const room = await api<{ id: string }>(`/decks/${saved.id}/rooms`, "POST", { expectedUpdatedAt: saved.updatedAt, startAt });
        navigate(`/host/${room.id}`);
      } else if (copy) setNotice("Kopie gespeichert.");
      else if (validated.success) setNotice("Präsentation gespeichert.");
    } catch (failure) {
      setError(message(failure));
    } finally { setPending(false); }
  }

  function startFrom(position: number) {
    if (startOptions.current) startOptions.current.open = false;
    void save(true, false, position);
  }

  let status = notice;
  if (!issue && (dirty || savedId)) {
    if (saving) status = "Wird gespeichert …";
    else if (dirty) status = "Änderungen ausstehend";
    else if (!notice) status = validated.success ? "Gespeichert" : "Entwurf gespeichert";
  }

  if (preview) return <Workspace editor><DeckPreview deck={draft} start={index} back={(position, problem) => {
    edit({ draft, index: position });
    setPicker(null);
    setPreview(false);
    if (problem) setOverview(false);
    setError(problem ?? "");
    setFocusRequest(problem ? focusRequest + 1 : 0);
    if (!problem) requestAnimationFrame(() => previewButton.current?.focus());
  }} /></Workspace>;

  const slideTools = <div className="authoring-slide-tools" role="group" data-selecting={selection ? true : undefined}
      aria-label={selection ? "Ausgewählte Folien verwalten" : "Folie verwalten"}>
      {selection && <>
        <span className="slide-selection-count" aria-live="polite">
          {targets.length} {targets.length === 1 ? "Folie ausgewählt" : "Folien ausgewählt"}
        </span>
        <button type="button" className="button quiet small" disabled={targets.length === draft.slides.length}
          onClick={() => setSelection({ positions: new Set(draft.slides.keys()), anchor: index })}>Alle auswählen</button>
      </>}
      {(["skip", "duplicate", "compare", "copy", "paste", "up", "down", "delete"] as const).map((id) => {
        const action = slideActions.find((item) => item.id === id);
        if (!action || (action.id === "paste" && action.disabled)) return null;
        return <button key={id} type="button"
          className={action.text ? "button quiet small" : id === "delete" ? "icon-button danger-text" : "icon-button"}
          disabled={action.disabled} onClick={action.run}
          aria-label={action.name} aria-keyshortcuts={action.keys} title={action.label}>
          {action.icon}
          {action.text && <span className="slide-action-label">{action.label}</span>}
        </button>;
      })}
    </div>;

  return <Workspace editor>
    <div className="editor-links">
      <Link to={folderLink(folderId)} className="back-link"><IconArrowLeft size={17} aria-hidden="true" /> Präsentationen</Link>
      <div className="actions editor-link-actions">
        <div className="editor-history" role="group" aria-label="Bearbeitungsverlauf">
          <button className="icon-button" type="button" disabled={pending || !canUndo}
            aria-label="Rückgängig" aria-keyshortcuts="Control+Z Meta+Z" title="Rückgängig"
            onClick={() => restoreEdit("undo")}><IconArrowBackUp size={19} aria-hidden="true" /></button>
          <button className="icon-button" type="button" disabled={pending || !canRedo}
            aria-label="Wiederholen" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" title="Wiederholen"
            onClick={() => restoreEdit("redo")}><IconArrowForwardUp size={19} aria-hidden="true" /></button>
        </div>
        {slide && <button className="button quiet small" type="button" disabled={pending} aria-pressed={showOverview}
          onClick={toggleOverview}><IconLayoutGrid size={17} aria-hidden="true" /> Folienübersicht</button>}
        <button className="button quiet small" type="button" aria-controls={designPanel} aria-expanded={editorPanel === "design"}
          onClick={() => setEditorPanel((panel) => panel === "design" ? null : "design")}><IconPalette size={17} aria-hidden="true" /> Design</button>
        <button className="button quiet small" type="button" aria-controls={sessionPanel} aria-expanded={editorPanel === "session"}
          onClick={toggleLiveSettings}><IconSettings size={17} aria-hidden="true" /> Live-Einstellungen</button>
        {savedId && <Link className="button quiet small" to={`/decks/${savedId}/sessions`}><IconHistory size={17} aria-hidden="true" /> Sitzungsverlauf</Link>}
      </div>
    </div>
    <div
      onChangeCapture={(event) => {
        // Keep consecutive input events from the same field together until it loses focus.
        const { target } = event;
        if (isTextControl(target) || target instanceof HTMLInputElement && target.type === "color") fieldInChange.current = target;
      }}
      onChange={() => { fieldInChange.current = undefined; }}
      onBlurCapture={finishTextEdit}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (!issue?.conflict) void save(false);
        }
        if (event.key === "Escape" && selection && !event.defaultPrevented && !isTextControl(event.target)) {
          setSelection(undefined);
        }
      }}>
      <fieldset className="editor-fields" disabled={pending}>
        <div className="page-heading editor-heading">
          <label className="deck-title">Titel der Präsentation
            <input ref={titleInput} value={draft.title} placeholder={untitled} maxLength={160}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing || issue?.conflict) return;
                event.preventDefault();
                void save(false);
              }}
              onChange={(event) => update({ ...draft, title: event.target.value })} />
          </label>
          <div className="actions">
            <button ref={previewButton} type="button" className="button outline" disabled={!slide}
              onClick={() => { setError(""); setPreview(true); }}><IconEye size={17} aria-hidden="true" /> Vorschau</button>
            <button type="button" className="button outline" disabled={(!dirty && !savedId) || issue?.conflict}
              onClick={() => void save(false)}><IconDeviceFloppy size={17} aria-hidden="true" /> Speichern</button>
            <div className="presentation-launch">
              <button ref={presentButton} type="button" className="button primary" disabled={!slide || issue?.conflict} onClick={() => void save(true)}>
                <IconPlayerPlay size={19} aria-hidden="true" /> {settings.pace === "survey" ? "Umfrage öffnen" : "Präsentieren"}</button>
              {slide && firstSlide !== undefined && settings.pace !== "survey" && !issue?.conflict && <details
                ref={startOptions} className="card-menu presentation-start-options"
                onBlur={(event) => {
                  if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !event.currentTarget.open) return;
                  event.preventDefault();
                  event.stopPropagation();
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }}>
                <summary aria-label="Startoptionen" title="Startoptionen" aria-disabled={pending || undefined}
                  onClick={(event) => { if (pending) event.preventDefault(); }}><IconChevronDown size={20} aria-hidden="true" /></summary>
                <div className="menu-popover">
                  <button type="button" onClick={() => startFrom(firstSlide)}>Ab erster Folie starten</button>
                  {index !== firstSlide && <button type="button" onClick={() => startFrom(index)}>Ab aktueller Folie starten</button>}
                </div>
              </details>}
            </div>
          </div>
        </div>
        <ErrorText>{error}</ErrorText>
        <ErrorText>{issue?.message}</ErrorText>
        {readinessOpen && problems.length > 0 && <section className="editor-readiness" aria-labelledby={readinessId}>
          <header className="authoring-topline">
            <h2 id={readinessId} ref={readinessHeading} tabIndex={-1}>Präsentation vervollständigen</h2>
            <button type="button" className="icon-button" aria-label="Übersicht schließen"
              onClick={() => { setReadinessOpen(false); presentButton.current?.focus(); }}><IconX size={18} aria-hidden="true" /></button>
          </header>
          <ul>{problems.map((problem) => <li key={problem.key}>
            <button type="button" className="editor-readiness-item" onClick={() => focusProblem(problem)}>
              <span><strong>{problem.label}</strong><small>{problem.detail}</small></span>
              <IconArrowRight size={17} aria-hidden="true" />
            </button>
          </li>)}</ul>
        </section>}
        {issue?.conflict && <div className="actions conflict-actions">
          <button type="button" className="button outline" onClick={() => void save(false, true)}>Als Kopie speichern</button>
          <Link className="button quiet" to={`/decks/${savedVersionId}`} target="_blank" rel="noopener">Gespeicherte Version öffnen</Link>
        </div>}
        {status && <p role="status" className="editor-status">{status}</p>}
        <DesignSettings id={designPanel} hidden={editorPanel !== "design"} design={settings.design}
          change={(design) => update({ ...draft, settings: { ...settings, design } })} />
        <LiveSettingsPanel id={sessionPanel} hidden={editorPanel !== "session"} settings={settings} paceSelect={paceSelect}
          showTextFilter={showTextFilter} textFilterPanel={textFilterPanel}
          change={(patch) => update({ ...draft, settings: { ...settings, ...patch } })} />

        <div className={slide && !showOverview ? "editor-region has-slides" : "editor-region"}>
          {slide && <SlideSequence slides={draft.slides} index={index} adding={picker === "insert"}
            addButton={addButton} onAdd={toggleAddSlide}
            selected={selection?.positions} onToggleSelection={toggleSelection} onSelect={selectSlide} onMove={moveSlide}
            actions={pending ? [] : slideActions} onPrepareMenu={prepareSlideMenu} onAction={runSlideAction} sequenceRef={sequenceRef}
            overview={showOverview ? { onOpen: openSlideFromOverview, tools: slideTools, design: settings.design } : undefined} />}
          {!showOverview && <div className="editor-body">
            {(!slide || picker) && <SlidePicker first={!slide} current={picker === "replace" ? slide : undefined}
              after={picker === "insert" ? index + 1 : undefined} currentDeckId={savedId} remaining={remaining}
              clipboardCount={clipboard.slides.length} onPaste={pasteSlides} onPick={choose}
              onImport={(slides) => insertSlides(copySlidesWithReferences(slides),
                slides.length === 1 ? "Eine Folie übernommen." : `${slides.length} Folien übernommen.`)}
              close={slide ? closePicker : undefined} />}
            {slide && !picker && <>
              {slideTools}
              <SlideAuthoring key={`${index}:${slide.type}`} slide={slide} change={changeSlide} focusRequest={focusRequest}
                canvasRef={authoringCanvas}
                changeType={() => setPicker("replace")} changeTypeRef={typeButton} promptDescriptionRef={promptDescription} design={settings.design}
                survey={settings.pace === "survey"} itemInputs={slideItemInputs} openTextFilter={openTextFilter} textFilter={settings.textFilter}
                grouping={supportsResultGroups(slide.type) && (groupSources.length > 0 || slide.resultGroupSource)
                  ? { sources: groupSources, preset: groupPreset, select: selectResultGroupSource } : undefined}
                comparison={slide.type === "compare" ? { preceding: draft.slides.slice(0, index), select: selectComparisonSource } : undefined} />
              <SpeakerNotesEditor notes={slide.speakerNotes} change={(speakerNotes) => changeSlide({ ...slide, speakerNotes })} />
            </>}

          </div>}
        </div>
      </fieldset>
    </div>
  </Workspace>;
}

export function SessionHistory() {
  const { deck = "" } = useParams();
  const { data, error } = useResource<SessionEntry[]>(`/decks/${deck}/sessions`);
  return <Workspace>
    <Link to={`/decks/${deck}`} className="back-link"><IconArrowLeft size={17} aria-hidden="true" /> Editor</Link>
    <div className="page-heading editor-heading"><div><h1>Sitzungsverlauf</h1>
      <p>Sieh dir die Ergebnisse vergangener Durchläufe und ihre Publikumsfragen an.</p></div>
      {data?.some(({ endedAt }) => endedAt) && <a className="button outline" href={`/api/decks/${encodeURIComponent(deck)}/results.xlsx`}>
        <IconDownload size={17} aria-hidden="true" /> Alle Sitzungen als Excel</a>}</div>
    <ErrorText>{error}</ErrorText>
    {!data && !error && <Loading />}
    {data?.length === 0 && <p className="stage-note">Für diese Präsentation gibt es noch keine Sitzung.</p>}
    {data && data.length > 0 && <ul className="session-history">{data.map(({ id, title, startedAt, endedAt, participantCount, archivedBeforeReset, slideIndex }) =>
      <li key={id}><div><strong>{title}</strong><p>{archivedBeforeReset && "Vor dem Zurücksetzen · "}
        {new Date(archivedBeforeReset && endedAt ? endedAt : startedAt).toLocaleString("de-DE")} · {participantCount} teilgenommen</p></div>
        <Link className="button outline small" to={`/host/${id}${endedAt ? `?slide=${archivedBeforeReset ? Math.max(0, slideIndex ?? 0) : 0}` : ""}`}>
          {endedAt ? "Ergebnisse ansehen" : "Sitzung öffnen"}</Link></li>)}</ul>}
  </Workspace>;
}

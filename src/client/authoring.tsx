import { lazy, Suspense, useEffect, useId, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { IconArrowBackUp, IconArrowDown, IconArrowUp, IconClipboard, IconDots, IconGripVertical, IconPhotoPlus, IconPlus, IconSearch, IconTrash, IconX } from "@tabler/icons-react";
import { canCompareSlide, comparisonSourceError, configuredAnswerSeconds, defaultInstructionsTitle, defaultOpenResponses, hasImage, isPoll, isQuiz, isTextResponseSlide, maxAcceptedQuizAnswers, maxChoiceOptions, maxCloudWords, maxGridOptions, maxOpenResponses, maxPointOptions, maxQuizAnswerLength, maxQuizOptions, maxQuizPoints, maxRankedOptions, maxScaleStatements, maxSlideTitleLength, needsResponseReview, pollCountdownOptions, readGuessNumber, scaleBounds, showsResults, slideSchema, supportsParticipantInfo, supportsPromptImage, supportsResultGroups, validScaleRange, type ChoiceOptionImage, type ComparisonSlide, type GridAxis, type GridSlide, type GuessSlide, type LiveState, type ScaleSlide, type Slide, type SlideType, type TextFilterLanguage } from "../shared/model";
import { Loading, SlideIcon, slideDetails } from "./ui";
import { ImageAuthoring, ImageFilePicker, PromptImageAuthoring } from "./image-authoring";
import { imageUrl } from "./image-poll";
import { OptionPhoto } from "./choice-option-images";
import { SlideImport } from "./slide-import";
import { slideTemplates } from "./templates";
import { choiceSwatchColor } from "./choice-results";
import { ChoiceChartSettings } from "./choice-chart-settings";
import { OptionListEditor, splitOptionLines } from "./option-list-editor";
import { FormAuthoring, newFormField } from "./form-authoring";
import { InvitationDetails } from "./invitation";
import { VideoAuthoring } from "./video-slide";
import { PollAuthoringPreview } from "./poll-authoring-preview";
import { OpenResponseLayoutSelect } from "./open-response-results";
import { ParticipantInfoInput } from "./participant-info";
import { defaultResponseVoting, maxResponseVotes } from "../shared/response-voting";
import type { PresentationDesign } from "../shared/presentation-design";
import { legibleAccent, paletteStyles, presentationSurface } from "./presentation-design";
import { slideLayout, SlideLayoutSettings } from "./slide-layout";
import { SlideTypePreview, type SlideTypePreviewKind } from "./slide-type-preview";

const PdfImport = lazy(() => import("./pdf-import").then((module) => ({ default: module.PdfImport })));

const descriptions = {
  choice: "Eine Antwort pro Person.",
  cloud: "Häufig genannte Begriffe erscheinen als größere Wörter.",
  open: "Das Publikum antwortet mit eigenen Worten.",
  form: "Mehrere Fragen in einem Formular sammeln.",
  scale: "Aussagen auf einer gemeinsamen Skala bewerten.",
  ranking: "Optionen in eine persönliche Reihenfolge bringen.",
  points: "100 Punkte auf mehrere Optionen verteilen.",
  grid: "Optionen nach zwei Kriterien bewerten und vergleichen.",
  pin: "Eine Stelle auf einem Bild markieren.",
  guess: "Eine Zahl schätzen und die Lösung gemeinsam aufdecken.",
  "quiz-lobby": "Vor dem Quiz zeigen, wer schon dabei ist.",
  quiz: "Eine richtige Antwort zählt für die Rangliste.",
  "quiz-text": "Antwort eintippen und Punkte für die Rangliste sammeln.",
  leaderboard: "Punkte aus den vorangegangenen Quizfragen zeigen.",
  qa: "Publikumsfragen sammeln, sortieren und besprechen.",
  text: "Informationen oder einen Einstieg zeigen.",
  image: "Ein Bild mit optionaler Unterschrift präsentieren.",
  video: "Ein Video von YouTube, Vimeo, Google Drive oder Panopto zeigen.",
  instructions: "Raumcode, Teilnahmelink und QR-Code für den Beitritt zeigen.",
  compare: "Ergebnisse zweier Fragen nebeneinander zeigen.",
};
type PickerOption = { type: SlideType; multiple?: true; preview?: SlideTypePreviewKind };

const groups: { title: string; options: PickerOption[] }[] = [
  { title: "Abstimmungen", options: [
    { type: "choice", preview: "choice" }, { type: "choice", multiple: true, preview: "multiple" },
    { type: "cloud", preview: "cloud" }, { type: "open", preview: "open" },
    { type: "pin" }, { type: "form" },
  ] },
  { title: "Bewerten und priorisieren", options: [{ type: "scale" }, { type: "ranking" }, { type: "points" }, { type: "grid" }] },
  { title: "Quiz und Schätzfragen", options: [{ type: "quiz-lobby" }, { type: "quiz" }, { type: "quiz-text" }, { type: "leaderboard" }, { type: "guess" }] },
  { title: "Inhalte und Publikumsfragen", options: [
    { type: "text" }, { type: "image" }, { type: "video" }, { type: "instructions" }, { type: "compare" }, { type: "qa" },
  ] },
];
const slideAliases: Partial<Record<SlideType, string>> = {
  choice: "Auswahl Einfachauswahl Umfrage poll single choice multiple choice",
  cloud: "Wort Wolke word cloud word clouds wordcloud",
  open: "offene Frage open ended",
  form: "Fragebogen Quick Form",
  scale: "Bewertung Rating",
  ranking: "Priorisierung sortieren Ranking",
  grid: "Matrix 2 x 2 2x2",
  qa: "Q&A Fragen und Antworten",
  "quiz-lobby": "Warteraum Spitznamen Avatare Teilnehmende",
  instructions: "Einladung Teilnahmelink Instructions",
  compare: "Vergleich vorher nachher Compare",
};

function normalizeSearch(value: string) {
  return value.normalize("NFKD").toLocaleLowerCase("de").replace(/\p{M}/gu, "")
    .replaceAll("ß", "ss").replace(/q\s*&\s*a/gu, "qa").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function slideSearchText(type: SlideType) {
  return `${slideDetails[type].label} ${descriptions[type]} ${slideAliases[type] ?? ""}`;
}
const multipleChoiceLabel = "Mehrfachauswahl";
const multipleChoiceDescription = "Mehrere Antworten pro Person.";
const multipleChoiceSearch = `${multipleChoiceLabel} ${multipleChoiceDescription} Abstimmung Auswahl Multi Select Multiple Choice`;

export function slideErrorText(slide: Slide | undefined, path: readonly PropertyKey[]) {
  const field = path.at(-1);
  if (field === "responseVoting") return "Erlaube sichtbare Ergebnisse für die Abstimmung über Beiträge.";
  if (slide?.type === "compare" && path[0] === "sources") return comparisonSourceError;
  if (slide?.type === "form" && path[0] === "fields") {
    const position = typeof path[1] === "number" ? path[1] + 1 : undefined;
    if (position === undefined) return "Füge mindestens ein Formularfeld hinzu.";
    if (path.includes("options")) return `Gib für Feld ${position} mindestens zwei unterschiedliche Optionen ein.`;
    return `Gib Feld ${position} eine Beschriftung.`;
  }
  if (slide?.type === "choice" && path[0] === "optionImages") {
    const image = typeof path[1] === "number" ? slide.optionImages?.[path[1]] : undefined;
    return image && field === "imageAlt" ? `Beschreibe das Bild für Option ${image.option + 1}.` : "Überprüfe die Bilder der Antwortoptionen.";
  }
  if (slide?.type === "choice" && path[0] === "optionColors") return "Überprüfe die Farben der Antwortoptionen.";
  if (field === "seconds") return "Der Countdown muss zwischen 10 und 120 Sekunden liegen.";
  if (field === "imageId") return "Wähle ein Bild für diese Folie aus.";
  if (field === "imageAlt") return "Beschreibe kurz, was auf dem Bild zu sehen ist.";
  if (field === "videoUrl") return "Füge einen gültigen HTTPS-Link von YouTube, Vimeo, Google Drive oder Panopto ein.";
  if (path.includes("acceptedAnswers")) return "Gib eine richtige Antwort an und fülle jede angelegte Variante aus.";
  if (slide?.type === "scale" && field === "max") return `Lege einen aufsteigenden Skalenbereich mit maximal ${scaleBounds.maxSpan} Abstand fest.`;
  if (slide?.type === "grid" && field === "max") return `Lege für beide Achsen einen aufsteigenden Bereich mit maximal ${scaleBounds.maxSpan} Abstand fest.`;
  if (slide?.type === "grid" && field === "label") return "Gib beiden Achsen einen Namen.";
  if (field === "guessRange") return "Lege zwei aufsteigende Grenzwerte fest.";
  if (field === "solution") return "Die richtige Zahl muss innerhalb des vorgegebenen Bereichs liegen.";
  if (field === "tolerance") return "Die Toleranz muss null oder größer sein.";
  if (path.includes("statements")) return `Fülle eine bis ${maxScaleStatements} Aussagen aus. Leere Aussagen kannst du entfernen.`;
  if (slide?.type === "grid" && path.includes("options")) return `Fülle eine bis ${maxGridOptions} Optionen aus. Leere Optionen kannst du entfernen.`;
  if (path.includes("options")) {
    const max = slide?.type === "choice" ? maxChoiceOptions : slide?.type === "ranking" ? maxRankedOptions
      : slide?.type === "points" ? maxPointOptions : maxQuizOptions;
    return `Fülle zwei bis ${max} Optionen aus. Leere Optionen kannst du entfernen.`;
  }
  if (field === "maxSelections") return "Passe die Anzahl erlaubter Antworten an die vorhandenen Optionen an.";
  if (path.includes("correctOptions")) return slide?.type === "quiz" ? "Markiere mindestens eine richtige Option."
    : "Markiere mindestens eine richtige Option oder deaktiviere die Auflösung.";
  if (field === "correctIndex") return "Wähle aus, welche Antwort richtig ist.";
  return "Gib dieser Folie einen Titel oder eine Frage.";
}

export function newSlide(type: SlideType, previous?: Slide, multiple = false): Slide {
  const prompt = previous && "promptImage" in previous ? previous.promptImage : undefined;
  const picture = hasImage(previous) ? { imageId: previous.imageId, imageAlt: previous.imageAlt }
    : { imageId: prompt?.imageId, imageAlt: prompt?.imageAlt ?? "" };
  const promptImage = picture.imageId ? prompt ?? { imageId: picture.imageId, imageAlt: picture.imageAlt } : undefined;
  const base = { title: previous?.title ?? "", presentation: previous?.presentation, participantInfo: previous?.participantInfo,
    speakerNotes: previous?.speakerNotes, referenceId: previous?.referenceId,
    resultGroupSource: supportsResultGroups(type) ? previous?.resultGroupSource : undefined,
    ...(isPoll(type) && type !== "pin" && { promptImage }) };
  const items = previous && "options" in previous ? previous.options : previous?.type === "scale" ? previous.statements : [];
  const options = items.length >= 2 ? [...items] : [items[0] ?? "", ""];
  const reviewResponses = isTextResponseSlide(previous) ? previous.reviewResponses : undefined;
  switch (type) {
    case "text": return { type, ...base, body: "" };
    case "video": return { type, ...base, videoUrl: previous?.type === "video" ? previous.videoUrl : "" };
    case "instructions": return { type, ...base, title: base.title.trim() ? base.title : defaultInstructionsTitle };
    case "quiz-lobby": return { type, ...base, title: base.title.trim() || "Gleich startet das Quiz" };
    case "leaderboard": return { type, ...base, title: base.title.trim() || slideDetails.leaderboard.label };
    case "compare": return { type, ...base, title: base.title.trim() || "Ergebnisse im Vergleich", sources: [null, null] };
    case "image":
    case "pin": return { type, ...base, ...picture };
    case "choice": return { type, ...base, options: multiple && !previous ? ["", "", ""] : options,
      maxSelections: multiple ? 2 : undefined };
    case "form": return { type, ...base, fields: previous?.type === "form" ? previous.fields : [newFormField()] };
    case "ranking": return { type, ...base, options };
    case "points": return { type, ...base, options };
    case "grid": return { type, ...base, options, allowSkip: false,
      x: { label: "Aufwand", min: 1, max: 5 }, y: { label: "Wirkung", min: 1, max: 5 } };
    case "guess": return { type, ...base, presentation: { ...base.presentation,
      results: base.presentation?.results === "private" ? "private" : "manual" }, min: 0, max: 100 };
    case "scale": return { type, ...base, statements: items.length ? [...items] : [""], min: 1, max: 5, allowSkip: false };
    case "quiz": return { type, ...base, options: previous?.type === "quiz-text" ? [previous.acceptedAnswers[0] ?? "", ""] : options,
      correctIndex: 0, seconds: previous?.type === "quiz-text" ? previous.seconds : 30,
      scoring: previous?.type === "quiz-text" ? previous.scoring : undefined };
    case "quiz-text": return { type, ...base, acceptedAnswers: [previous?.type === "quiz" ? previous.options[previous.correctIndex] ?? "" : ""],
      seconds: previous?.type === "quiz" ? previous.seconds : 30, scoring: previous?.type === "quiz" ? previous.scoring : undefined };
    case "cloud": return { type, ...base, maxWords: 3, reviewResponses };
    case "open": return { type, ...base, reviewResponses,
      maxResponses: previous?.type === "open" ? previous.maxResponses : defaultOpenResponses,
      responseLayout: previous?.type === "open" ? previous.responseLayout : "cards",
      responseVoting: previous?.type === "open" ? previous.responseVoting : undefined };
    default: return { type, ...base };
  }
}

export function SlidePicker({ first, current, after, currentDeckId, remaining, clipboardCount, onPaste, onPick, onImport, close }: {
  first: boolean;
  current?: Slide;
  after?: number;
  currentDeckId?: string;
  remaining: number;
  clipboardCount: number;
  onPaste: () => void;
  onPick: (selection: SlideType | Slide, multiple?: boolean) => void;
  onImport: (slides: Slide[]) => void;
  close?: () => void;
}) {
  const title = first ? "Erste Folie auswählen" : current ? "Folientyp ändern" : "Folie hinzufügen";
  const prefix = useId();
  const panel = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"types" | "templates" | "import" | "pdf">("types");
  const [query, setQuery] = useState("");
  const shownMode = current ? "types" : mode;
  const normalizedQuery = normalizeSearch(query);
  const terms = normalizedQuery ? normalizedQuery.split(" ") : [];
  const matches = (label: string) => {
    const text = normalizeSearch(label);
    return terms.every((term) => text.includes(term));
  };
  const visibleGroups = shownMode === "types"
    ? groups.map(({ title, options }) => ({ title, options: options.filter(({ type, multiple }) =>
      matches(multiple ? multipleChoiceSearch : slideSearchText(type))) }))
      .filter(({ options }) => options.length)
    : [];
  const visibleTemplates = shownMode === "templates"
    ? slideTemplates.filter(({ name, slide }) => {
      const multiple = slide.type === "choice" && (slide.maxSelections ?? 1) > 1;
      return matches(`${name} ${slide.title} ${slideSearchText(slide.type)} ${multiple ? multipleChoiceSearch : ""}`);
    }) : [];
  const isTemplates = shownMode === "templates";

  useEffect(() => {
    if (!first) search.current?.focus();
  }, [first]);

  function switchMode(next: typeof mode) {
    setMode(next);
    setQuery("");
  }

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const { key, target } = event;
    const inSearch = target === search.current;
    if (key === "Escape" && (close || inSearch && query)) {
      event.preventDefault();
      event.stopPropagation();
      if (inSearch && query) setQuery("");
      else close?.();
      return;
    }
    const inResults = target instanceof HTMLButtonElement && target.hasAttribute("data-picker-option");
    if ((!inSearch && !inResults) || !["ArrowDown", "ArrowUp", "Enter"].includes(key)) return;
    if (key === "Enter" && !inSearch) return;
    event.preventDefault();
    const results = [...(panel.current?.querySelectorAll<HTMLButtonElement>("[data-picker-option]:not(:disabled)") ?? [])];
    if (key === "Enter") {
      const exact = results.find((button) => normalizeSearch(button.getAttribute("aria-label") ?? "") === normalizedQuery);
      if (normalizedQuery && (exact || results.length === 1)) (exact ?? results[0]).click();
      else results[0]?.focus();
    } else if (inSearch) {
      (key === "ArrowDown" ? results[0] : results.at(-1))?.focus();
    } else {
      const position = results.indexOf(target as HTMLButtonElement) + (key === "ArrowDown" ? 1 : -1);
      if (position < 0) search.current?.focus();
      else results[position]?.focus();
    }
  }

  function renderOption({ type, multiple, preview }: PickerOption) {
    const key = multiple ? "multiple" : type;
    const label = multiple ? multipleChoiceLabel : slideDetails[type].label;
    const description = multiple ? multipleChoiceDescription : descriptions[type];
    const currentMultiple = current?.type === "choice" && (current.maxSelections ?? 1) > 1;
    const disabled = current?.type === type && (type !== "choice" || Boolean(multiple) === currentMultiple);
    return <li key={key}>
      <button type="button" data-slide-type={type} data-picker-option onClick={() => onPick(type, multiple)} disabled={disabled}
        aria-label={label} aria-describedby={`${prefix}-${key}`}>
        {preview ? <SlideTypePreview kind={preview} /> : <SlideIcon type={type} size={22} />}
        <span><strong>{label}</strong><small id={`${prefix}-${key}`}>{description}</small></span>
      </button>
    </li>;
  }

  return <section ref={panel} className="slide-picker" aria-label="Folientyp auswählen" onKeyDown={navigate}>
    <header className="authoring-topline">
      <h2>{title}</h2>
      {close && <button className="icon-button" type="button" aria-label="Folientypauswahl schließen" onClick={close}><IconX size={20} aria-hidden="true" /></button>}
    </header>
    {after && <p className="field-note">Wird nach Folie {after} eingefügt.</p>}
    {(shownMode === "types" || shownMode === "templates") && <label className="slide-picker-search">
      <IconSearch size={17} aria-hidden="true" />
      <span className="sr-only">{isTemplates ? "Folienvorlage suchen" : "Folientyp suchen"}</span>
      <input ref={search} type="search" value={query} aria-controls={`${prefix}-results`} autoComplete="off"
        placeholder={isTemplates ? "Folienvorlage suchen" : "Folientyp suchen"} onChange={(event) => setQuery(event.target.value)} />
    </label>}
    {!current && <div className="slide-picker-mode" role="group" aria-label="Neue Folie beginnen">
      <button type="button" className="button quiet small" aria-pressed={mode === "types"} onClick={() => switchMode("types")}>Folientypen</button>
      <button type="button" className="button quiet small" aria-pressed={mode === "templates"} onClick={() => switchMode("templates")}>Vorlagen</button>
      <button type="button" className="button quiet small" aria-pressed={mode === "import"} onClick={() => switchMode("import")}>Eigene Folien</button>
      <button type="button" className="button quiet small" aria-pressed={mode === "pdf"} onClick={() => switchMode("pdf")}>PDF importieren</button>
      {clipboardCount > 0 && <button type="button" className="button outline small" onClick={onPaste} aria-keyshortcuts="Control+V Meta+V">
        <IconClipboard size={16} aria-hidden="true" /> {clipboardCount === 1 ? "Eine Folie einfügen" : `${clipboardCount} Folien einfügen`}
      </button>}
    </div>}
    {shownMode === "import" ? <SlideImport currentDeckId={currentDeckId} remaining={remaining} onImport={onImport} />
      : shownMode === "pdf" ? <Suspense fallback={<Loading />}><PdfImport remaining={remaining} onImport={onImport} /></Suspense>
      : <div id={`${prefix}-results`}>
        {isTemplates && visibleTemplates.length > 0 && <div className="slide-picker-group slide-picker-templates">
          <ul aria-label="Folienvorlagen">{visibleTemplates.map(({ name, slide }, index) => <li key={name}>
            <button type="button" data-picker-option onClick={() => onPick(slide)} aria-label={name}
              aria-describedby={`${prefix}-prompt-${index} ${prefix}-type-${index}`}>
              <strong><SlideIcon type={slide.type} size={20} /> {name}</strong>
              <small id={`${prefix}-prompt-${index}`}>{slide.title}</small>
              <span className="template-type" id={`${prefix}-type-${index}`}>{slideDetails[slide.type].label}</span>
            </button>
          </li>)}</ul>
        </div>}
        {visibleGroups.map(({ title: groupTitle, options }) => {
          const samples = options.filter(({ preview }) => preview);
          const other = options.filter(({ preview }) => !preview);
          return <div key={groupTitle} className="slide-picker-group">
            <h3>{groupTitle}</h3>
            {samples.length > 0 && <ul className="slide-picker-samples">{samples.map(renderOption)}</ul>}
            {other.length > 0 && <ul>{other.map(renderOption)}</ul>}
          </div>;
        })}
        {!visibleGroups.length && !visibleTemplates.length && <p className="slide-picker-empty muted" role="status">
          {isTemplates ? "Keine passenden Vorlagen." : "Keine passenden Folientypen."}
        </p>}
      </div>}
  </section>;
}

export function SlideAuthoring({ slide, change, changeType, focusRequest, changeTypeRef, promptDescriptionRef, itemInputs, canvasRef, design, comparison, grouping, survey, openTextFilter, textFilter }: {
  slide: Slide; change: (slide: Slide) => void; changeType: () => void; focusRequest: number;
  changeTypeRef: RefObject<HTMLButtonElement | null>; promptDescriptionRef: RefObject<HTMLInputElement | null>; design?: PresentationDesign;
  itemInputs: RefObject<(HTMLInputElement | null)[]>;
  canvasRef: RefObject<HTMLElement | null>;
  openTextFilter: () => void;
  textFilter?: TextFilterLanguage[];
  survey: boolean;
  comparison?: { preceding: Slide[]; select: (slot: 0 | 1, index?: number) => void };
  grouping?: { sources: NonNullable<LiveState["resultGroupSources"]>; preset?: number; select: (index?: number) => void };
}) {
  const question = useRef<HTMLTextAreaElement>(null);
  const [infoOpen, setInfoOpen] = useState(Boolean(slide.participantInfo));
  const contentSlide = slide.type === "text" || slide.type === "image" || slide.type === "video" || slide.type === "instructions" || slide.type === "quiz-lobby" || slide.type === "leaderboard";
  const titleLabel = contentSlide || slide.type === "form" || slide.type === "compare" ? "Folientitel" : "Frage";
  const visibility = slide.type === "guess" && slide.presentation?.results !== "private" ? "manual"
    : slide.presentation?.results ?? (slide.type === "compare" ? "live" : "inherit");
  const wordLimitId = useId();
  const surface = presentationSurface(design, slide.presentation?.accent);
  const poll = isPoll(slide.type);
  const checkPreview = poll && slide.type !== "choice" && !isTextResponseSlide(slide)
    ? slideSchema.safeParse({ ...slide, title: slide.title.trim() || "Vorschau" })
    : undefined;
  const previewProblem = checkPreview?.success === false ? slideErrorText(slide, checkPreview.error.issues[0]?.path ?? []) : undefined;

  useEffect(() => {
    if (focusRequest > 0) question.current?.focus();
  }, [focusRequest]);

  return <div className="authoring-work">
    <section ref={canvasRef} tabIndex={-1} className="authoring-canvas" aria-label="Aktuelle Folie bearbeiten" {...surface} {...slideLayout(slide)}>
      <header className="authoring-topline canvas-topline">
        <h2><SlideIcon type={slide.type} size={19} /> {slideDetails[slide.type].label}</h2>
        <SlideAccentSettings slide={slide} design={design} change={change} />
      </header>
      <label className="canvas-title">{titleLabel}
        <textarea ref={question} className="canvas-input" value={slide.title} maxLength={maxSlideTitleLength} rows={2}
          placeholder={titleLabel === "Folientitel" ? "Titel der Folie" : "Schreib hier deine Frage"}
          onChange={(event) => change({ ...slide, title: event.target.value })} />
      </label>
      {(slide.type === "choice" || slide.type === "quiz" || slide.type === "quiz-text" || slide.type === "ranking" || slide.type === "scale" || slide.type === "points" || slide.type === "grid") &&
        <SlideItems slide={slide} change={change} colors={surface.style} inputs={itemInputs} />}
      {poll && <div className="question-resources">
        {supportsPromptImage(slide) && <PromptImageAuthoring image={slide.promptImage} descriptionRef={promptDescriptionRef}
          change={(promptImage) => change({ ...slide, promptImage })} />}
        {supportsParticipantInfo(slide.type) && <details className="participant-info-editor" open={infoOpen}
          onToggle={(event) => setInfoOpen(event.currentTarget.open)}>
          <summary>Hinweis für Teilnehmende</summary>
          <ParticipantInfoInput value={slide.participantInfo} hideLabel
            change={(participantInfo) => change({ ...slide, participantInfo: participantInfo || undefined })} />
        </details>}
      </div>}
      {slide.type === "text" && <label>Inhalt
        <textarea className="canvas-input" value={slide.body} maxLength={1500} rows={5} placeholder="Text auf der Folie"
          onChange={(event) => change({ ...slide, body: event.target.value })} />
      </label>}
      {hasImage(slide) && <ImageAuthoring slide={slide} change={change} />}
      {slide.type === "form" && <FormAuthoring slide={slide} change={change} />}
      {poll && <PollAuthoringPreview slide={slide} problem={previewProblem} textFilter={textFilter}
        answerSeconds={configuredAnswerSeconds(slide, survey ? "survey" : "host")}
        editChoiceOption={slide.type === "choice" ? (index) => itemInputs.current[index]?.focus() : undefined} />}
      {slide.type === "instructions" && <InvitationDetails />}
      {slide.type === "quiz-lobby" && <p className="canvas-note">Zeigt Raumcode, Spitznamen und Avatare aller Anwesenden. Beim Weiterblättern startet die erste Quizfrage.</p>}
      {slide.type === "leaderboard" && <p className="canvas-note">Zeigt die bis hier erreichten Quizpunkte.</p>}
      {slide.type === "video" && <VideoAuthoring slide={slide} change={change} />}
      {slide.type === "compare" && comparison && <ComparisonSources slide={slide} {...comparison} />}
      {slide.type === "qa" && <p className="canvas-note">Hier erscheint die offene Publikumsfrage mit den meisten Stimmen.</p>}
    </section>
    <aside className="authoring-inspector" aria-label="Folieneinstellungen">
      <h2>Folieneinstellungen</h2>
      <button ref={changeTypeRef} type="button" className="button quiet" onClick={changeType}>Folientyp ändern</button>
      <SlideLayoutSettings slide={slide} change={change} />
      {slide.type === "choice" && <label>Antworten pro Person
        <select value={slide.maxSelections ?? 1}
          onChange={(event) => change({ ...slide, maxSelections: Number(event.target.value) })}>
          {slide.options.map((_, i) => <option key={i} value={i + 1}>{i === 0 ? "Eine Antwort" : `Bis zu ${i + 1} Antworten`}</option>)}
        </select>
      </label>}
      {slide.type === "choice" && <ChoiceChartSettings settings={slide} change={(settings) => change({ ...slide, ...settings })} />}
      {survey && poll && !isQuiz(slide.type) && !slide.presentation?.skip && <label className="inline-check">
        <input type="checkbox" checked={slide.presentation?.requireAnswer === true}
          onChange={(event) => change({ ...slide, presentation: { ...slide.presentation, requireAnswer: event.target.checked } })} />
        Antwort erforderlich
      </label>}
      {slide.type === "cloud" && <>
        <label><span id={wordLimitId}>Begriffe pro Person</span>
          <select value={slide.maxWords ?? 1} aria-labelledby={wordLimitId} aria-describedby={`${wordLimitId}-hint`}
            onChange={(event) => {
              const maxWords = Number(event.target.value);
              change({ ...slide, maxWords, allowMoreWords: maxWords > 1 ? slide.allowMoreWords : undefined });
            }}>
            {Array.from({ length: maxCloudWords }, (_, index) => index + 1)
              .map((count) => <option key={count} value={count}>{count === 1 ? "Ein Begriff" : `Bis zu ${count} Begriffe`}</option>)}
          </select>
          <span id={`${wordLimitId}-hint`} className="field-note">Maximal 40 Zeichen pro Begriff.</span>
        </label>
        {(slide.maxWords ?? 1) > 1 && <label className="inline-check">
          <input type="checkbox" checked={Boolean(slide.allowMoreWords)}
            onChange={(event) => change({ ...slide, allowMoreWords: event.target.checked || undefined })} />
          Begriffe einzeln senden
        </label>}
      </>}
      {(slide.type === "quiz" || slide.type === "quiz-text") && <label>Countdown in Sekunden (10–120)
        <input type="number" min={10} max={120} value={slide.seconds || ""}
          onChange={(event) => change({ ...slide, seconds: Number(event.target.value) })} />
        <span className="field-note">Startet beim Öffnen der Folie.</span>
      </label>}
      {(slide.type === "quiz" || slide.type === "quiz-text") && <label>Punkte
        <select value={slide.scoring ?? "speed"} onChange={(event) => change({ ...slide, scoring: event.target.value === "fixed" ? "fixed" : undefined })}>
          <option value="speed">Nach Tempo ({maxQuizPoints / 2} bis {maxQuizPoints})</option>
          <option value="fixed">Fest ({maxQuizPoints})</option>
        </select>
      </label>}
      {poll && !isQuiz(slide.type) && !survey && <label>Antwortzeit beim Öffnen
        <select value={slide.presentation?.answerSeconds ?? ""} onChange={(event) => {
          const answerSeconds = pollCountdownOptions.find((seconds) => seconds === Number(event.target.value));
          change({ ...slide, presentation: { ...slide.presentation, answerSeconds } });
        }}>
          <option value="">Ohne Zeitlimit</option>
          {pollCountdownOptions.map((seconds) => <option value={seconds} key={seconds}>{seconds} Sekunden</option>)}
        </select>
      </label>}
      {slide.type === "quiz-text" && <label className="inline-check">
        <input type="checkbox" checked={Boolean(slide.autoReveal)} onChange={(event) => change({ ...slide, autoReveal: event.target.checked })} />
        Nach Ablauf automatisch auflösen
      </label>}
      {slide.type === "scale" && <ScaleSettings slide={slide} change={change} />}
      {slide.type === "grid" && <GridSettings slide={slide} change={change} />}
      {slide.type === "guess" && <GuessSettings slide={slide} change={change} />}
      {slide.type === "form" && <p>Formularantworten siehst du im Host-Bereich und im CSV-Export.</p>}
      {slide.type === "open" && <label>Beiträge pro Person
        <select value={slide.maxResponses ?? 1}
          onChange={(event) => change({ ...slide, maxResponses: Number(event.target.value) })}>
          <option value={1}>Ein Beitrag</option>
          {Array.from({ length: maxOpenResponses - 1 }, (_, index) => index + 2).map((count) =>
            <option key={count} value={count}>Bis zu {count} Beiträge</option>)}
        </select>
      </label>}
      {isTextResponseSlide(slide) && <>
        <label>Textbeiträge
          <select value={needsResponseReview(slide) ? "review" : "direct"}
            onChange={(event) => change({ ...slide, reviewResponses: event.target.value === "direct" ? false : undefined })}>
            <option value="review">Erst prüfen</option>
            <option value="direct">Sofort freigeben</option>
          </select>
        </label>
        <button type="button" className="button quiet small" onClick={openTextFilter}>Wortfilter einstellen</button>
      </>}
      {slide.type === "open" && <>
        <OpenResponseLayoutSelect layout={slide.responseLayout} change={(responseLayout) => change({ ...slide, responseLayout })} />
        <label className="inline-check">
          <input type="checkbox" checked={Boolean(slide.responseVoting)} disabled={visibility === "private" && !slide.responseVoting}
            onChange={(event) => change({ ...slide, responseVoting: event.target.checked ? defaultResponseVoting : undefined })} />
          Über Beiträge abstimmen
        </label>
        {slide.responseVoting && <ResponseVotingSettings slide={slide} change={change} />}
      </>}
      {grouping && <label>Ergebnisse im Host-Bereich gruppieren
        <select value={grouping.preset ?? (slide.resultGroupSource ? "missing" : "")} onChange={(event) => {
          const value = event.target.value;
          grouping.select(value ? Number(value) : undefined);
        }}>
          <option value="">Ohne Vorwahl</option>
          {slide.resultGroupSource && grouping.preset === undefined && <option value="missing" disabled>Gruppenfrage derzeit nicht verfügbar</option>}
          {grouping.sources.map(({ index, title }) => <option key={index} value={index}>{index + 1}. {title.trim() || "Unbenannte Abstimmung"}</option>)}
        </select>
      </label>}
      {showsResults(slide.type) && !isQuiz(slide.type) && slide.type !== "form" && <label>Ergebnisse auf dieser Folie
        <select value={visibility} onChange={(event) => {
          const results = event.target.value as NonNullable<Slide["presentation"]>["results"];
          change({ ...slide, presentation: { ...slide.presentation, results } });
        }}>
          {slide.type !== "guess" && <><option value="inherit">Vorgabe der Präsentation</option>
            <option value="live">Sofort anzeigen</option></>}
          <option value="manual">Auf Klick freigeben</option>
          <option value="private" disabled={slide.type === "open" && Boolean(slide.responseVoting)}>Nur im Host-Bereich</option>
        </select>
      </label>}
      {slide.type !== "instructions" && <label className="inline-check">
        <input type="checkbox" checked={slide.presentation?.joinCode !== false}
          onChange={(event) => change({ ...slide, presentation: { ...slide.presentation, joinCode: event.target.checked } })} />
        Raumcode auf dem Beamer anzeigen
      </label>}
    </aside>
  </div>;
}

function ResponseVotingSettings({ slide, change }: {
  slide: Extract<Slide, { type: "open" }>; change: (slide: Slide) => void;
}) {
  const rules = slide.responseVoting ?? defaultResponseVoting;
  return <>
    <label>Stimmen pro Person
      <select value={rules.limit} onChange={(event) => change({
        ...slide, responseVoting: { ...rules, limit: Number(event.target.value) },
      })}>
        {Array.from({ length: maxResponseVotes }, (_, index) => index + 1)
          .map((limit) => <option value={limit} key={limit}>{limit}</option>)}
      </select>
    </label>
    <label className="inline-check">
      <input type="checkbox" checked={rules.stack} onChange={(event) => change({
        ...slide, responseVoting: { ...rules, stack: event.target.checked },
      })} />
      Mehrere Stimmen pro Beitrag erlauben
    </label>
  </>;
}

function SlideAccentSettings({ slide, design, change }: {
  slide: Slide; design?: PresentationDesign; change: (slide: Slide) => void;
}) {
  const { accent, ...layout } = slide.presentation ?? {};
  const palette = paletteStyles[design?.palette ?? "classic"];
  const color = accent ?? design?.accent ?? palette.accent;
  const adjusted = accent && accent !== legibleAccent(accent, palette);

  function setAccent(next?: string) {
    change({ ...slide, presentation: next || Object.keys(layout).length ? { ...layout, accent: next } : undefined });
  }

  return <div className="slide-accent-settings">
    <label>Folienakzent
      <input type="color" className="color-swatch-input" value={color}
        onChange={(event) => setAccent(event.target.value)} />
    </label>
    {accent && <button className="icon-button" type="button" title="Akzent der Präsentation übernehmen"
      aria-label="Akzent der Präsentation übernehmen" onClick={() => setAccent()}>
      <IconArrowBackUp size={18} aria-hidden="true" />
    </button>}
    {adjusted && <p className="field-note">Die Anzeige passt die Farbe für besseren Kontrast an.</p>}
  </div>;
}

function ComparisonSources({ slide, preceding, select }: {
  slide: ComparisonSlide; preceding: Slide[]; select: (slot: 0 | 1, index?: number) => void;
}) {
  const prefix = useId();
  const options = preceding.flatMap((source, index) => canCompareSlide(source) ? [{ source, index }] : []);
  return <div className="comparison-source-fields">
    {([0, 1] as const).map((slot) => {
      const current = options.find(({ source }) => source.referenceId && source.referenceId === slide.sources[slot]);
      const other = slide.sources[slot === 0 ? 1 : 0];
      const missing = slide.sources[slot] && !current;
      const label = `${prefix}-${slot}`;
      return <label key={slot}><span id={label}>{slot === 0 ? "Erste Quellfolie" : "Zweite Quellfolie"}</span>
        <select value={current?.index ?? ""} aria-labelledby={label} aria-describedby={missing ? `${label}-hint` : undefined}
          onChange={(event) => select(slot, event.target.value === "" ? undefined : Number(event.target.value))}>
          <option value="">Folie auswählen</option>
          {options.map(({ source, index }) => <option key={index} value={index} disabled={Boolean(other && other === source.referenceId)}>
            {index + 1}. {source.title.trim() || slideDetails[source.type].label}
          </option>)}
        </select>
        {missing && <small className="field-note" id={`${label}-hint`}>Wähle eine frühere Quellfolie.</small>}
      </label>;
    })}
    {options.length < 2 && <p className="canvas-note">Füge vor dieser Folie zwei Fragen mit sichtbaren Ergebnissen ein.</p>}
  </div>;
}

function GuessField({ label, value, change }: { label: string; value?: number; change: (value?: number) => void }) {
  const formatted = value === undefined ? "" : String(value).replace(".", ",");
  const [field, setField] = useState({ value, text: formatted });
  if (field.value !== value) setField({ value, text: formatted });

  return <label>{label}
    <input type="text" inputMode="decimal" maxLength={14} value={field.value === value ? field.text : formatted}
      onBlur={() => setField({ value, text: formatted })}
      onChange={(event) => {
        const text = event.target.value;
        const parsed = readGuessNumber(text);
        setField({ value: parsed, text });
        change(parsed);
      }} />
  </label>;
}

function GuessSettings({ slide, change }: { slide: GuessSlide; change: (slide: GuessSlide) => void }) {
  return <div className="scale-settings">
    <div className="scale-range">
      <GuessField label="Kleinster Wert" value={slide.min} change={(min) => change({ ...slide, min })} />
      <GuessField label="Größter Wert" value={slide.max} change={(max) => change({ ...slide, max })} />
    </div>
    <GuessField label="Richtige Zahl" value={slide.solution} change={(solution) => change({ ...slide, solution })} />
    <GuessField label="Toleranz (±)" value={slide.tolerance} change={(tolerance) => change({ ...slide, tolerance })} />
    <label>Einheit
      <input value={slide.unit ?? ""} maxLength={32} placeholder="Optional" onChange={(event) => change({ ...slide, unit: event.target.value })} />
    </label>
  </div>;
}

const scalePoints = Array.from({ length: scaleBounds.max - scaleBounds.min + 1 }, (_, index) => scaleBounds.min + index);

function RangeFields({ min, max, change }: { min: number; max: number; change: (bounds: { min: number; max: number }) => void }) {
  return <>
    <div className="scale-range">
      <label>Kleinster Wert
        <select value={min} onChange={(event) => change({ min: Number(event.target.value), max })}>
          {scalePoints.map((point) => <option key={point}>{point}</option>)}
        </select>
      </label>
      <label>Größter Wert
        <select value={max} onChange={(event) => change({ min, max: Number(event.target.value) })}>
          {scalePoints.map((point) => <option key={point}>{point}</option>)}
        </select>
      </label>
    </div>
    {!validScaleRange({ min, max }) && <p role="status">Die Werte müssen aufsteigen und dürfen höchstens {scaleBounds.maxSpan} auseinanderliegen.</p>}
  </>;
}

function GridAxisSettings({ title, axis, change }: { title: string; axis: GridAxis; change: (axis: GridAxis) => void }) {
  return <fieldset className="grid-axis-settings">
    <legend>{title}</legend>
    <label>Name <input value={axis.label} maxLength={48} onChange={(event) => change({ ...axis, label: event.target.value })} /></label>
    <RangeFields min={axis.min} max={axis.max} change={(bounds) => change({ ...axis, ...bounds })} />
  </fieldset>;
}

function GridSettings({ slide, change }: { slide: GridSlide; change: (slide: GridSlide) => void }) {
  return <div className="scale-settings">
    <GridAxisSettings title="Horizontale Achse" axis={slide.x} change={(x) => change({ ...slide, x })} />
    <GridAxisSettings title="Vertikale Achse" axis={slide.y} change={(y) => change({ ...slide, y })} />
    <label className="inline-check"><input type="checkbox" checked={slide.allowSkip}
      onChange={(event) => change({ ...slide, allowSkip: event.target.checked })} /> Überspringen erlauben</label>
  </div>;
}

function ScaleSettings({ slide, change }: { slide: ScaleSlide; change: (slide: ScaleSlide) => void }) {
  return <div className="scale-settings">
    <RangeFields min={slide.min} max={slide.max} change={(bounds) => change({ ...slide, ...bounds })} />
    <label>Beschriftung für {slide.min}
      <input value={slide.minLabel ?? ""} maxLength={48} placeholder="Optional"
        onChange={(event) => change({ ...slide, minLabel: event.target.value })} />
    </label>
    <label>Beschriftung für {slide.max}
      <input value={slide.maxLabel ?? ""} maxLength={48} placeholder="Optional"
        onChange={(event) => change({ ...slide, maxLabel: event.target.value })} />
    </label>
    <label className="inline-check"><input type="checkbox" checked={slide.allowSkip}
      onChange={(event) => change({ ...slide, allowSkip: event.target.checked })} /> Überspringen erlauben</label>
  </div>;
}

function remapOptionDetails<T extends { option: number }>(details: T[] | undefined, remap?: (position: number) => number | undefined) {
  const mapped = remap && details ? details.flatMap((entry) => {
    const option = remap(entry.option);
    return option === undefined ? [] : [{ ...entry, option }];
  }).sort((a, b) => a.option - b.option) : details;
  return mapped?.length ? mapped : undefined;
}

function SlideItems({ slide, change, colors, inputs }: {
  slide: Extract<Slide, { type: "choice" | "quiz" | "quiz-text" | "scale" | "ranking" | "points" | "grid" }>;
  change: (slide: Slide) => void; colors?: CSSProperties;
  inputs: RefObject<(HTMLInputElement | null)[]>;
}) {
  const actionButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const [focus, setFocus] = useState<number>();
  const [pasteError, setPasteError] = useState("");
  const [imageEditor, setImageEditor] = useState<number>();
  const [activeActions, setActiveActions] = useState<number>();
  const [drag, setDrag] = useState<{ from: number; over?: number }>();
  const imagePanelId = useId();
  const actionsId = useId();
  const items = slide.type === "scale" ? slide.statements : slide.type === "quiz-text" ? slide.acceptedAnswers : slide.options;
  const name = slide.type === "scale" ? "Aussage" : slide.type === "ranking" ? "Eintrag" : slide.type === "quiz-text" ? "Variante" : "Option";
  const names = slide.type === "scale" ? "Aussagen" : slide.type === "ranking" ? "Einträge" : slide.type === "quiz-text" ? "Antworten" : "Optionen";
  const min = slide.type === "scale" || slide.type === "grid" || slide.type === "quiz-text" ? 1 : 2;
  const max = slide.type === "choice" ? maxChoiceOptions : slide.type === "ranking" ? maxRankedOptions : slide.type === "points" ? maxPointOptions
    : slide.type === "grid" ? maxGridOptions : slide.type === "scale" ? maxScaleStatements
    : slide.type === "quiz-text" ? maxAcceptedQuizAnswers : maxQuizOptions;
  const itemLength = slide.type === "quiz-text" ? maxQuizAnswerLength : 100;
  const correctOptions = slide.type === "choice" || slide.type === "quiz" ? slide.correctOptions : undefined;
  const optionImages = slide.type === "choice" ? slide.optionImages : undefined;
  const optionColors = slide.type === "choice" ? slide.optionColors : undefined;

  function itemLabel(index: number) {
    if (slide.type === "quiz-text") return index === 0 ? "Richtige Antwort" : `Akzeptierte Variante ${index}`;
    return `${name} ${index + 1}`;
  }

  useEffect(() => {
    if (focus === undefined) return;
    inputs.current[focus]?.focus();
    setFocus(undefined);
  }, [focus, inputs]);

  function update(options: string[], remap?: (position: number) => number | undefined, clearEmptySolution = false) {
    setPasteError("");
    if (remap) setActiveActions(undefined);
    const correct = remap && correctOptions
      ? [...new Set(correctOptions.map(remap).filter((index) => index !== undefined))].sort((a, b) => a - b) : correctOptions;
    if (slide.type === "quiz") change({ ...slide, options, correctOptions: correct,
      correctIndex: correct?.[0] ?? (remap ? remap(slide.correctIndex) ?? 0 : slide.correctIndex) });
    else if (slide.type === "choice") {
      if (remap) setImageEditor(undefined);
      change({ ...slide, options, maxSelections: Math.min(slide.maxSelections ?? 1, options.length),
        correctOptions: clearEmptySolution && !correct?.length ? undefined : correct,
        optionImages: remapOptionDetails(optionImages, remap), optionColors: remapOptionDetails(optionColors, remap) });
    }
    else if (slide.type === "scale") change({ ...slide, statements: options });
    else if (slide.type === "quiz-text") change({ ...slide, acceptedAnswers: options });
    else change({ ...slide, options });
  }

  function markCorrectOption(index: number, checked: boolean) {
    if (!correctOptions || (slide.type !== "choice" && slide.type !== "quiz")) return;
    const correct = checked ? [...correctOptions, index].sort((a, b) => a - b) : correctOptions.filter((position) => position !== index);
    if (slide.type === "quiz") change({ ...slide, correctOptions: correct, correctIndex: correct[0] ?? slide.correctIndex });
    else change({ ...slide, correctOptions: correct });
  }

  function changeOptionImage(position: number, image?: ChoiceOptionImage) {
    if (slide.type !== "choice") return;
    const images = (optionImages ?? []).filter(({ option }) => option !== position);
    if (image) images.push(image);
    change({ ...slide, optionImages: images.length ? images.sort((a, b) => a.option - b.option) : undefined });
  }

  function changeOptionColor(position: number, color?: string) {
    if (slide.type !== "choice") return;
    const next = (optionColors ?? []).filter(({ option }) => option !== position);
    if (color) next.push({ option: position, color });
    change({ ...slide, optionColors: next.length ? next.sort((a, b) => a.option - b.option) : undefined });
  }

  function add() {
    if (items.length >= max) return;
    update([...items, ""]);
    setFocus(items.length);
  }

  function remove(index: number) {
    const options = items.filter((_, i) => i !== index);
    update(options, (position) => position === index ? undefined : position - Number(position > index));
    setFocus(Math.min(index, options.length - 1));
  }

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= items.length) return;
    const order = items.map((_, i) => i);
    order.splice(from, 1);
    order.splice(to, 0, from);
    const positions = new Map(order.map((i, position) => [i, position]));
    update(order.map((i) => items[i]), (position) => positions.get(position));
    setFocus(to);
  }

  function closeActions(index: number) {
    setActiveActions(undefined);
    actionButtons.current[index]?.focus();
  }

  function paste(event: ClipboardEvent<HTMLInputElement>, index: number) {
    const lines = splitOptionLines(event.clipboardData.getData("text/plain"));
    if (lines.length < 2) return;
    event.preventDefault();
    const before = items.slice(0, index);
    const after = items.slice(index + 1);
    const originalAfter = after.length;
    // Replace unused rows before shifting options the host already filled in.
    while (after[0] === "" && before.length + lines.length + after.length > items.length) {
      const position = index + 1 + originalAfter - after.length;
      if (optionImages?.some(({ option }) => option === position) || optionColors?.some(({ option }) => option === position)) break;
      after.shift();
    }
    const options = [...before, ...lines, ...after];
    if (options.length > max || lines.some((line) => line.length > itemLength)) {
      setPasteError(`Bis zu ${max} ${names} mit je ${itemLength} Zeichen sind möglich.`);
      return;
    }
    const shifted = originalAfter - after.length;
    update(options, (position) => {
      if (position <= index) return position;
      if (position <= index + shifted) return slide.type === "quiz" ? index : undefined;
      return position + lines.length - 1 - shifted;
    });
    setFocus(index + lines.length - 1);
  }

  return <fieldset className="canvas-options">
    <legend>{slide.type === "choice" || slide.type === "quiz" ? "Antwortoptionen" : slide.type === "quiz-text" ? "Akzeptierte Antworten" : names}</legend>
    {items.length > max && <p className="field-note" role="status">Diese Folie unterstützt bis zu {max} {names}. Entferne die überschüssigen Einträge vor der Präsentation.</p>}
    {slide.type === "quiz" && <p className="field-note">{correctOptions ? "Jede markierte Option zählt als richtig. Teilnehmende wählen eine Option."
      : "Markiere die richtige Antwort."}</p>}
    {slide.type === "quiz-text" && <p className="field-note">Auf dem Beamer erscheint die erste Antwort als Lösung. Groß- und Kleinschreibung spielt bei der Bewertung keine Rolle.</p>}
    <ol>{items.map((option, index) => {
      const photo = optionImages?.find((image) => image.option === index);
      const editingImage = slide.type === "choice" && imageEditor === index;
      const actionsOpen = activeActions === index;
      const label = itemLabel(index);
      return <li className="canvas-option" key={index}
        data-dragging={drag?.from === index || undefined}
        data-drop={drag?.over === index && drag.from !== index ? drag.from < index ? "after" : "before" : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape" && actionsOpen) {
            event.stopPropagation();
            closeActions(index);
          }
        }}
        onDragOver={(event) => {
          if (!drag) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (drag.over !== index) setDrag({ from: drag.from, over: index });
        }}
        onDragLeave={(event) => {
          if (drag?.over === index && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDrag({ from: drag.from });
          }
        }}
        onDrop={(event) => {
          if (!drag) return;
          event.preventDefault();
          move(drag.from, index);
          setDrag(undefined);
        }}>
        <span className="option-grip" draggable={items.length > 1} aria-hidden="true"
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("application/x-openlivepoll-option", String(index));
            setDrag({ from: index });
          }}
          onDragEnd={() => setDrag(undefined)}>
          <IconGripVertical size={16} />
        </span>
        {slide.type === "quiz" && !correctOptions ? <input type="radio" name="correct-option" aria-label={`Option ${index + 1} ist richtig`}
          checked={slide.correctIndex === index} onChange={() => change({ ...slide, correctIndex: index })} /> :
          correctOptions ? <input type="checkbox" aria-label={`Option ${index + 1} ist richtig`}
            disabled={!option.trim() && !correctOptions.includes(index)} checked={correctOptions.includes(index)}
            onChange={(event) => markCorrectOption(index, event.target.checked)} /> :
          <span className="option-position" aria-hidden="true">{index + 1}</span>}
        <input ref={(element) => { inputs.current[index] = element; }} className="canvas-input" value={option} maxLength={itemLength}
          aria-label={label} placeholder={label}
          onFocus={() => setActiveActions(undefined)}
          onChange={(event) => update(items.map((value, i) => i === index ? event.target.value : value))}
          onPaste={(event) => paste(event, index)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (index + 1 < items.length) setFocus(index + 1);
            else if (option.trim()) add();
          }} />
        <div className="option-row-actions">
          {slide.type === "choice" && <input type="color" className="color-swatch-input"
            aria-label={`Farbe für ${label}`} title={`Farbe für ${label}`} value={choiceSwatchColor(slide, index, colors)}
            onFocus={() => setActiveActions(undefined)} onChange={(event) => changeOptionColor(index, event.target.value)} />}
          <button ref={(element) => { actionButtons.current[index] = element; }} type="button" className="icon-button option-action-toggle"
            aria-label={`Aktionen für ${label}`} aria-expanded={actionsOpen} aria-controls={actionsOpen ? actionsId : undefined}
            title={`Aktionen für ${label}`} onClick={() => setActiveActions(actionsOpen ? undefined : index)}>
            {photo && <img src={imageUrl(photo.imageId)} alt="" />}
            <IconDots size={18} aria-hidden="true" />
          </button>
        </div>
        {actionsOpen && <div id={actionsId} className="option-actions" role="group" aria-label={`Aktionen für ${label}`}>
          {slide.type === "choice" && <button type="button" className="button quiet small"
            aria-expanded={editingImage} aria-controls={editingImage ? imagePanelId : undefined}
            onClick={() => { setImageEditor(editingImage ? undefined : index); closeActions(index); }}>
            <IconPhotoPlus size={16} aria-hidden="true" /> {photo ? "Bild bearbeiten" : "Bild hinzufügen"}
          </button>}
          {optionColors?.some(({ option }) => option === index) && <button type="button" className="button quiet small"
            onClick={() => { changeOptionColor(index); closeActions(index); }}>
            <IconArrowBackUp size={16} aria-hidden="true" /> Standardfarbe
          </button>}
          <button type="button" className="button quiet small" disabled={index === 0} onClick={() => move(index, index - 1)}
            aria-label={`${label} nach oben`}><IconArrowUp size={16} aria-hidden="true" /> Nach oben</button>
          <button type="button" className="button quiet small" disabled={index + 1 === items.length} onClick={() => move(index, index + 1)}
            aria-label={`${label} nach unten`}><IconArrowDown size={16} aria-hidden="true" /> Nach unten</button>
          <button type="button" className="button quiet small" disabled={items.length <= min} onClick={() => remove(index)}
            aria-label={`${label} löschen`}><IconTrash size={16} aria-hidden="true" /> Löschen</button>
        </div>}
        {editingImage && <section id={imagePanelId} className="option-image-editor" aria-label={`Bild für Option ${index + 1} bearbeiten`}>
          <OptionPhoto image={photo} />
          <ImageFilePicker imageId={photo?.imageId} onUpload={(id) => changeOptionImage(index, {
            option: index, imageId: id, imageAlt: photo?.imageId === id ? photo.imageAlt : "",
          })} />
          {photo && <>
            <label>Bildbeschreibung
              <input value={photo.imageAlt} maxLength={240} placeholder="Beschreibe kurz, was zu sehen ist"
                onChange={(event) => changeOptionImage(index, { ...photo, imageAlt: event.target.value })} />
            </label>
            <button type="button" className="button quiet small" onClick={() => changeOptionImage(index)}>Bild entfernen</button>
          </>}
        </section>}
      </li>;
    })}</ol>
    <div className="option-footer">
      <button className="button quiet" type="button" disabled={items.length >= max} onClick={add}><IconPlus size={17} aria-hidden="true" /> {name} hinzufügen</button>
      {slide.type === "choice" && <OptionListEditor items={items} itemLength={itemLength}
        marked={new Set([...(correctOptions ?? []), ...(optionImages ?? []).map(({ option }) => option), ...(optionColors ?? []).map(({ option }) => option)])}
        apply={(options, remap) => update(options, remap, Boolean(correctOptions?.length))} />}
      {slide.type === "choice" && <label className="inline-check">
        <input type="checkbox" checked={correctOptions !== undefined}
          onChange={(event) => change({ ...slide, correctOptions: event.target.checked ? [] : undefined })} />
        Richtige Antworten markieren
      </label>}
      {slide.type === "quiz" && <label className="inline-check">
        <input type="checkbox" checked={correctOptions !== undefined}
          onChange={(event) => change({ ...slide, correctOptions: event.target.checked ? [slide.correctIndex] : undefined })} />
        Mehrere Optionen als richtig markieren
      </label>}
    </div>
    <p className="field-note">Mit Enter weiter. Beim Einfügen wird jede Zeile einzeln übernommen.</p>
    {pasteError && <p className="feedback error" role="alert">{pasteError}</p>}
  </fieldset>;
}

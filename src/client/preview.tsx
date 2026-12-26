import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { IconArrowLeft, IconArrowRight, IconCheck, IconDeviceMobile, IconPencil, IconPresentation } from "@tabler/icons-react";
import { adjacentPresentationSlide, answerEntryLimit, audienceSlide, comparisonSource, comparisonSourceError, configuredAnswerSeconds, defaultSettings, isCorrectQuizAnswer, isPoll, isQuiz, isRequiredSurveyQuestion, maxQuizPoints, resultPolicy, showsResults, slideSchema, supportsDeviceResults, type AnswerValue, type ComparisonResult, type DeckDraft, type LiveState, type Question, type Slide } from "../shared/model";
import { ComparisonAudienceNote, Countdown, GuestAnswer, GuestResults, ResultComparison, Results, SurveyNavigation } from "./live";
import { GuestQuestions, ModerationQueue, Spotlight, type RoomAction } from "./live-questions";
import { SlideIcon, slideDetails } from "./ui";
import { imageSource, SlidePicture } from "./image-poll";
import { slideErrorText } from "./authoring";
import { ChoiceSolution } from "./choice-results";
import { previewContributions, previewLeaderboard, previewPin, previewResults, previewVisibleAnswer, savePreviewAnswer } from "./poll-preview-data";
import { ChoiceOptionGallery } from "./choice-option-images";
import { InvitationDetails } from "./invitation";
import { SlideVideo, VideoAudienceNote } from "./video-slide";
import type { ReactionKind } from "../shared/reactions";
import { ReactionButtons, ReactionTotals } from "./reactions";
import { SpeakerNotes } from "./speaker-notes";
import { presentationSurface } from "./presentation-design";
import { slideLayout, SlideTitleAndImage } from "./slide-layout";
import { ParticipantInfo } from "./participant-info";
import { defaultResponseVoting, rankResponseVotes, type ResponseVoteAllocation, type ResponseVotingState } from "../shared/response-voting";
import { ResponseBallot, ResponseVoteResults, responseVotingLabel } from "./response-voting";
import { QuizLeaderboard } from "./quiz-leaderboard";
import { PlayerWall } from "./participant-names";

const examplePlayers = [{ number: 1, name: "Mia" }, { number: 2, name: "Quizfuchs" }, { number: 3 }, { number: 4, name: "Team Blau" }];

type PracticeResponseVoting = ResponseVotingState & { candidates: NonNullable<ResponseVotingState["candidates"]> };

export function DeckPreview({ deck, start, back }: {
  deck: DeckDraft; start: number; back: (index: number, problem?: string) => void;
}) {
  const settings = deck.settings ?? defaultSettings;
  const [index, setIndex] = useState(start);
  const [deadlines, setDeadlines] = useState<Partial<Record<number, number>>>(() => {
    const seconds = configuredAnswerSeconds(deck.slides[start], settings.pace);
    return seconds ? { [start]: Date.now() + seconds * 1000 } : {};
  });
  const [showExample, setExample] = useState(false);
  const [rehearsalReactions, setRehearsalReactions] = useState<Record<number, ReactionKind[]>>({});
  const [answers, setAnswers] = useState<Record<number, AnswerValue>>({});
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [solutions, setSolutions] = useState<Record<number, boolean>>({});
  const [resultsVisibility, setResultsVisibility] = useState<Record<number, boolean>>({});
  const [responseVoting, setResponseVoting] = useState<Record<number, PracticeResponseVoting>>({});
  const [view, setView] = useState<"audience" | "screen">("audience");
  const [surveyDone, setSurveyDone] = useState(false);
  const backButton = useRef<HTMLButtonElement>(null);
  const audienceHeading = useRef<HTMLHeadingElement>(null);
  const panelId = useId();
  const checked = useMemo(() => deck.slides.map((entry) => slideSchema.safeParse(entry)), [deck.slides]);
  const draftSlide = deck.slides[index];
  const previous = adjacentPresentationSlide(deck.slides, index, -1);
  const next = adjacentPresentationSlide(deck.slides, index, 1);
  const check = checked[index];
  const sources = draftSlide.type === "compare" ? draftSlide.sources.map((id) => comparisonSource(deck.slides, index, id)) : undefined;
  const problem = !check.success ? slideErrorText(draftSlide, check.error.issues[0]?.path ?? [])
    : sources?.some((source) => !source) ? comparisonSourceError
    : sources?.some((source) => source && !checked[source.index].success) ? "Vervollständige zuerst die beiden Quellfolien." : undefined;
  const slide = check.success && !problem ? check.data : undefined;
  const title = deck.title.trim() || "Unbenannte Präsentation";
  const design = presentationSurface(settings.design, draftSlide.presentation?.accent);
  const policy = resultPolicy(slide, settings.results);
  const ballot = responseVoting[index];
  const allowResponseVoting = slide?.type === "open" && settings.pace !== "survey" && policy !== "private";
  const pin = slide?.type === "pin";
  const compare = slide?.type === "compare";
  const hasSolution = isQuiz(slide?.type) || pin || slide?.type === "guess";
  const offerSolution = hasSolution && policy !== "private";
  const revealed = offerSolution && (solutions[index] ?? (pin && policy === "live"));
  const choiceHasSolution = slide?.type === "choice" && Boolean(slide.correctOptions?.length);
  const choiceSolutionRevealed = choiceHasSolution && Boolean(solutions[index]);
  const choiceClosed = choiceHasSolution && Object.hasOwn(solutions, index);
  const deviceResults = settings.resultsOnDevices && supportsDeviceResults(slide?.type) && policy !== "private";
  const canToggleResults = deviceResults && !hasSolution && !ballot;
  const resultsVisible = resultsVisibility[index] ?? policy === "live";
  const hideResults = policy === "private" || (hasSolution && !revealed) || (canToggleResults && !resultsVisible);
  const comparisonVisible = compare && policy !== "private" && (solutions[index] ?? policy === "live");
  const comparison = comparisonVisible ? sources?.flatMap((source): ComparisonResult[] => {
    if (!source) return [];
    const parsed = checked[source.index];
    if (!parsed.success) return [];
    const entry = parsed.data;
    const protectedResult = entry.type === "pin" || entry.type === "guess";
    const shown = solutions[source.index] ?? resultPolicy(entry, settings.results) === "live";
    const solved = entry.type === "choice" && Boolean(solutions[source.index]);
    return [{
      index: source.index, slide: audienceSlide(entry, shown, solved), revealed: shown, choiceSolutionRevealed: solved,
      results: !protectedResult || shown
        ? previewResults(entry, previewVisibleAnswer(entry, answers[source.index], settings.textFilter), showExample) : undefined,
    }];
  }) : undefined;

  useEffect(() => { backButton.current?.focus(); }, []);

  const action: RoomAction = async (path, method, data) => {
    if (path === "/questions" && method === "POST") {
      const { submission, body } = data as { submission: string; body: string };
      setQuestions((current) => [...current, {
        id: submission, body, status: settings.moderateQuestions ? "pending" : "visible", votes: 0, voted: false, slideTitle: slide?.title,
      }]);
    } else if (path.endsWith("/votes")) {
      const [, , id] = path.split("/");
      setQuestions((current) => current.map((item) => item.id === id && !item.voted ? { ...item, voted: true, votes: item.votes + 1 } : item));
    } else if (path === "/spotlight") {
      setSelected((data as { question: string | null }).question);
    } else if (method === "PATCH") {
      const id = path.split("/").at(-1);
      const { status } = data as Pick<Question, "status">;
      setQuestions((current) => current.map((item) => item.id === id ? { ...item, status } : item));
    }
    return true;
  };

  function move(position: number | undefined) {
    if (position === undefined) return;
    const seconds = configuredAnswerSeconds(deck.slides[position], settings.pace);
    if (seconds && deadlines[position] === undefined) {
      setDeadlines((current) => ({ ...current, [position]: Date.now() + seconds * 1000 }));
    }
    setIndex(position);
    setSurveyDone(false);
    setSelected(null);
  }

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      back(index);
    } else if (!target.closest(".preview-columns") && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      move(event.key === "ArrowLeft" ? previous : next);
    }
  }

  function changeResponseVoting() {
    if (slide?.type !== "open" || !allowResponseVoting) return;
    const contributions = previewContributions(previewVisibleAnswer(slide, answers[index], settings.textFilter));
    const samples = ["Zeit für Rückfragen einplanen", "Ergebnisse gemeinsam dokumentieren", "Nächste Schritte festhalten"];
    const next: PracticeResponseVoting = ballot ? { ...ballot, phase: ballot.phase === "voting" ? "finished" : "voting" } : {
      phase: "voting", rules: slide.responseVoting ?? defaultResponseVoting,
      candidates: [
        ...samples.map((text, position) => ({ id: String(position), text, selected: 0, own: false })),
        ...contributions.map((text, position) => ({ id: `own-${position}`, text, selected: 0, own: true })),
      ],
    };
    setResponseVoting((current) => ({ ...current, [index]: next }));
  }

  function saveResponseAllocation(allocation: ResponseVoteAllocation) {
    if (!ballot) return;
    const byId = new Map(allocation.map(({ id, votes }) => [id, votes]));
    setResponseVoting((current) => ({
      ...current, [index]: { ...ballot, candidates: ballot.candidates.map((entry) => ({ ...entry, selected: byId.get(entry.id) ?? 0 })) },
    }));
  }

  function renderSlide(slide: Slide) {
    const answer = answers[index];
    const visibleAnswer = previewVisibleAnswer(slide, answer, settings.textFilter);
    const answerCorrect = isQuiz(slide.type) && answer !== undefined ? isCorrectQuizAnswer(slide, answer) : undefined;
    const leaderboard = slide.type === "leaderboard" ? previewLeaderboard(deck.slides, index, answers, showExample) : undefined;
    const selectedReactions = rehearsalReactions[index] ?? [];
    const visibleSlide = audienceSlide(slide, revealed, choiceSolutionRevealed);
    const pictureSource = imageSource(slide);
    const ownPin = previewPin(slide, answer);
    const time = Date.now();
    const until = deadlines[index];
    const clock = until ? new Date(until).toISOString() : null;
    const spotlight = questions.find(({ id, status }) => id === selected && status === "visible")
      ?? (slide.type === "qa" ? questions.find(({ status }) => status === "visible") : undefined) ?? null;
    const voteResults = ballot?.phase === "finished" ? rankResponseVotes(ballot.candidates.map(({ text, selected }) =>
      ({ text, votes: selected }))) : undefined;
    const results = hideResults || !isPoll(slide.type) ? undefined : previewResults(slide, visibleAnswer, showExample);
    if (results && ballot) {
      results.texts = ballot.candidates.map(({ text }) => text);
      results.responseVotes = voteResults;
    }
    const state: LiveState = {
      title, code: null, phase: "slide", slide: visibleSlide, index, slideCount: deck.slides.length,
      acceptsAnswers: isPoll(slide.type) && (pin || !revealed) && !choiceClosed && !ballot && (until === undefined || time < until),
      revealed, choiceSolutionRevealed, deadline: clock, serverTime: new Date(time).toISOString(),
      submitted: answer !== undefined, ownPin, questions, spotlight, automaticSpotlight: slide.type === "qa",
      openAnswerCount: slide.type === "open" ? previewContributions(answer).length : undefined,
      ownCloudWords: slide.type === "cloud" && answerEntryLimit(slide) > 1 ? previewContributions(answer) : undefined,
      answerCorrect: revealed ? answerCorrect : undefined, answerPoints: revealed && answerCorrect ? maxQuizPoints : undefined,
      results,
      questionsOpen: settings.questions === "always" || (settings.questions === "slides" && slide.type === "qa"),
      moderateQuestions: settings.moderateQuestions,
    };
    const audienceState = { ...state, results: deviceResults && state.submitted && !ballot ? results : undefined };
    const surveySlides = settings.pace === "survey" ? deck.slides.flatMap((entry, position) => entry.presentation?.skip ? [] : [position]) : [];
    const surveyPosition = surveySlides.indexOf(index);
    const surveyNavigation: LiveState["surveyNavigation"] = surveyPosition >= 0 ? {
      position: surveyPosition + 1, total: surveySlides.length, previous, next,
      needsAnswer: isRequiredSurveyQuestion(slide) && !state.submitted ? true : undefined,
    } : undefined;
    function moveSurvey(target?: number) {
      const required = surveySlides.find((position) => position < (target ?? deck.slides.length) &&
        isRequiredSurveyQuestion(deck.slides[position]) && answers[position] === undefined);
      if (required !== undefined) move(required);
      else if (target === undefined) setSurveyDone(true);
      else move(target);
      requestAnimationFrame(() => audienceHeading.current?.focus());
    }
    function nextParticipant() {
      setAnswers({});
      setQuestions([]);
      setRehearsalReactions({});
      moveSurvey(surveySlides[0]);
    }

    return <div className="preview-columns" data-view={view}>
      <div id={`${panelId}-screen`} className="preview-screen">
        <section className="live-panel" aria-label="Beamer-Vorschau" {...design} {...slideLayout(slide)}>
          <span className="slide-tag"><IconPresentation size={17} aria-hidden="true" /> Beamer-Vorschau</span>
          <SlideTitleAndImage slide={slide} pictureSource={pictureSource} />
          {clock && <Countdown deadline={clock} received={time} serverTime={state.serverTime} closed={!state.acceptsAnswers} />}
          <ParticipantInfo key={index} slide={slide} disclose />
          {slide.type === "text" && <p className="slide-body">{slide.body}</p>}
          {slide.type === "video" && <SlideVideo key={index} videoUrl={slide.videoUrl} title={slide.title} />}
          {slide.type === "instructions" && <InvitationDetails />}
          {slide.type === "quiz-lobby" && <PlayerWall players={examplePlayers} />}
          {slide.type === "leaderboard" && <QuizLeaderboard key={`${index}:${showExample}`} entries={leaderboard} animate />}
          {slide.type === "qa" && !spotlight && <p>Freigegebene Fragen erscheinen hier.</p>}
          {slide.type === "compare" && (policy === "private" ? <p className="stage-note">Die Ergebnisse sind nur für den Host sichtbar.</p>
            : <ResultComparison comparison={comparison} design={settings.design} />)}
          {spotlight && <Spotlight question={spotlight} design={settings.design} />}
          {visibleAnswer !== answer && <p className="field-note" role="status">Der Wortfilter blendet Treffer in den Testantworten aus.</p>}
          {ballot?.phase === "voting" && <p className="stage-note">Das Publikum stimmt über die Beiträge ab.</p>}
          {isPoll(slide.type) && (hideResults ? <>
            {visibleSlide.type === "pin" && <SlidePicture slide={visibleSlide} source={pictureSource} />}
            {visibleSlide.type === "choice" && (choiceSolutionRevealed
              ? <ChoiceSolution slide={visibleSlide} /> : <ChoiceOptionGallery slide={visibleSlide} />)}
            <p className="stage-note">{policy === "private" ? "Die Ergebnisse sind nur für den Host sichtbar." : "Die Ergebnisse sind verborgen."}</p>
          </> : <Results state={state} slide={visibleSlide} pictureSource={pictureSource} projector={slide.type === "open" || slide.type === "choice"} />)}
          <ReactionTotals totals={selectedReactions.map((kind) => ({ kind, count: 1 }))} />
        </section>
        {state.questionsOpen && <ModerationQueue state={state} enabled pending={false} action={action} />}
      </div>
      <div id={`${panelId}-audience`} className="preview-audience">
        <section className="live-panel" aria-label="Teilnahme-Vorschau" {...design} {...slideLayout(slide)}>
          <span className="slide-tag"><IconDeviceMobile size={17} aria-hidden="true" /> Teilnahme-Vorschau</span>
          {surveyDone ? <>
            <h2 className="stage-title" ref={audienceHeading} tabIndex={-1}>Danke für deine Teilnahme</h2>
            <div className="actions">
              {settings.sharedDevice && Object.keys(answers).length > 0 && <button type="button" className="button primary"
                onClick={nextParticipant}>Nächste Person starten <IconArrowRight size={17} aria-hidden="true" /></button>}
              <button type="button" className="button outline" onClick={() => moveSurvey(index)}>Zur letzten Folie</button>
            </div>
          </> : <>
            <SlideTitleAndImage slide={slide} pictureSource={pictureSource} headingRef={audienceHeading} focusable />
            {clock && <Countdown deadline={clock} received={time} serverTime={state.serverTime} closed={!state.acceptsAnswers} />}
            <ParticipantInfo slide={slide} />
            <span className="slide-tag"><SlideIcon type={slide.type} /> {slideDetails[slide.type].label}</span>
            {slide.type === "text" && <p>{slide.body}</p>}
            {slide.type === "video" && (settings.pace === "survey"
              ? <SlideVideo key={index} videoUrl={slide.videoUrl} title={slide.title} /> : <VideoAudienceNote />)}
            {slide.type === "instructions" && <p>Du bist schon dabei.</p>}
            {slide.type === "leaderboard" && <QuizLeaderboard key={`${index}:${showExample}`} entries={leaderboard} animate />}
            {slide.type === "quiz-lobby" && <p className="stage-note">Gleich geht es los.</p>}
            {slide.type === "compare" && <ComparisonAudienceNote />}
            {ballot?.phase === "voting" && <ResponseBallot key={index} voting={ballot} pending={false}
              save={async (_previous, allocation) => { saveResponseAllocation(allocation); return true; }} />}
            {voteResults && <ResponseVoteResults results={voteResults} />}
            {isPoll(slide.type) && !ballot && <GuestAnswer key={index} slide={visibleSlide} state={audienceState} pending={false} received={time}
              pictureSource={pictureSource}
              send={async (value) => {
                setAnswers((current) => ({ ...current, [index]: savePreviewAnswer(slide, current[index], value) }));
                return true;
              }} />}
            {audienceState.results && <GuestResults state={audienceState} slide={visibleSlide} pictureSource={pictureSource} />}
            {settings.reactions?.length ? <ReactionButtons options={settings.reactions} selected={selectedReactions} pending={false}
              change={(kind, enabled) => setRehearsalReactions((current) => {
                const reactions = new Set(current[index]);
                if (enabled) reactions.add(kind);
                else reactions.delete(kind);
                return { ...current, [index]: [...reactions] };
              })} /> : null}
            {surveyNavigation && <SurveyNavigation state={surveyNavigation} index={index} pending={false}
              skipping={isPoll(slide.type) && state.acceptsAnswers && !state.submitted} onMove={moveSurvey} />}
          </>}
        </section>
        {!surveyDone && <GuestQuestions state={{ ...state, questions: questions.filter(({ status }) => status === "visible" || status === "answered") }}
          pending={false} action={action} />}
      </div>
    </div>;
  }

  return <section className="preview-workspace" aria-label="Präsentation testen" onKeyDown={navigate}>
    <button ref={backButton} className="button quiet" onClick={() => back(index)}><IconArrowLeft size={17} aria-hidden="true" /> Zurück zum Editor</button>
    <div className="page-heading"><div><h1>{title}</h1>
      <p>Vorschau · Testantworten werden verworfen, sobald du die Vorschau schließt.</p></div></div>
    <div className="preview-controls">
      <div className="preview-slide-navigation">
        <button className="button outline small" disabled={previous === undefined} onClick={() => move(previous)} aria-label="Vorherige Folie"><IconArrowLeft size={17} aria-hidden="true" /></button>
        <label>Folie <select value={index} onChange={(event) => move(Number(event.target.value))}>
          {deck.slides.map((entry, i) => <option value={i} key={i}>
            {i + 1}. {entry.title.trim() || slideDetails[entry.type].label}{entry.presentation?.skip && " (Reservefolie)"}{!checked[i].success && " (Entwurf)"}
          </option>)}
        </select></label>
        <button className="button outline small" disabled={next === undefined} onClick={() => move(next)} aria-label="Nächste Folie"><IconArrowRight size={17} aria-hidden="true" /></button>
      </div>
      {slide && (showsResults(slide.type) || slide.type === "leaderboard") && policy !== "private" && !ballot && <label className="inline-check">
        <input type="checkbox" checked={showExample} onChange={(event) => setExample(event.target.checked)} /> Beispielantworten
      </label>}
      {allowResponseVoting && <button className="button outline small" type="button" onClick={changeResponseVoting}>
        {responseVotingLabel(ballot?.phase)}
      </button>}
      {offerSolution && <button className="button outline small" onClick={() => setSolutions({ ...solutions, [index]: !revealed })}>
        {pin ? revealed ? "Markierungen ausblenden" : "Markierungen freigeben" : revealed ? "Lösung ausblenden" : "Lösung freigeben"}
      </button>}
      {canToggleResults && <button className="button outline small" type="button"
        onClick={() => setResultsVisibility((current) => ({ ...current, [index]: !resultsVisible }))}>
        {resultsVisible ? "Ergebnisse ausblenden" : "Ergebnisse freigeben"}
      </button>}
      {compare && policy !== "private" && <button className="button outline small" onClick={() => setSolutions({ ...solutions, [index]: !comparisonVisible })}>
        {comparisonVisible ? "Ergebnisse ausblenden" : "Ergebnisse freigeben"}
      </button>}
      {choiceHasSolution && <button className="button outline small" onClick={() => setSolutions({ ...solutions, [index]: !choiceSolutionRevealed })}>
        <IconCheck size={17} aria-hidden="true" /> {choiceSolutionRevealed ? "Richtige Antworten ausblenden" : "Richtige Antworten zeigen"}
      </button>}
      {choiceClosed && <button className="button outline small" onClick={() => {
        setSolutions((current) => {
          const next = { ...current };
          delete next[index];
          return next;
        });
      }}>Abstimmung öffnen</button>}
    </div>
    {draftSlide.presentation?.skip && <p className="field-note preview-reserve-note">Diese Reservefolie wird beim Weiterblättern übersprungen.</p>}
    {slide ? <>
      <div className="preview-view-switch" role="group" aria-label="Vorschauansicht">
        <button className="button quiet small" aria-pressed={view === "audience"} aria-controls={`${panelId}-audience`} onClick={() => setView("audience")}>
          <IconDeviceMobile size={17} aria-hidden="true" /> Teilnahme
        </button>
        <button className="button quiet small" aria-pressed={view === "screen"} aria-controls={`${panelId}-screen`} onClick={() => setView("screen")}>
          <IconPresentation size={17} aria-hidden="true" /> Beamer
        </button>
      </div>
      {renderSlide(slide)}
    </> : <section className="live-panel preview-draft" aria-label="Unfertige Folie" {...design}>
      <span className="slide-tag"><SlideIcon type={draftSlide.type} /> {slideDetails[draftSlide.type].label}</span>
      <h2 className="stage-title">{draftSlide.title.trim() || "Unfertige Folie"}</h2>
      <p>{problem}</p>
      <button className="button outline" onClick={() => back(index, problem)}><IconPencil size={17} aria-hidden="true" /> Folie bearbeiten</button>
    </section>}
    <SpeakerNotes notes={draftSlide.speakerNotes} />
  </section>;
}

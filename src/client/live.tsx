import { useEffect, useEffectEvent, useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { IconArrowLeft, IconArrowRight, IconCheck, IconDownload, IconExternalLink, IconPlayerStop, IconClock, IconDoorEnter, IconEye, IconEyeOff, IconMessages, IconBroadcast, IconMaximize, IconHistory, IconUsers, IconQrcode } from "@tabler/icons-react";
import { api, ApiError, message } from "./api";
import { draftId } from "./editor-draft";
import { answerEntryLimit, configuredAnswerSeconds, defaultInstructionsTitle, isPoll, isQuiz, isRequiredSurveyQuestion, maxDeckSlides, maxQuizAnswerLength, needsResponseReview, normalizeWord, pollCountdownOptions, quizAnswerOptions, showsResults, slidePictureId, surveyContextHeader, type AnswerResetScope, type AnswerValue, type ComparisonResult, type LiveSlide, type LiveState, type OpenResponseLayout, type Viewer } from "../shared/model";
import { Brand, ErrorText, Loading, SlideIcon, slideDetails } from "./ui";
import { GuestQuestions, ModerationQueue, ModeratorInvite, Spotlight, type RoomAction } from "./live-questions";
import { AnswerModeration, HostWordCloud } from "./answer-moderation";
import { OpenResponseLayoutSelect, OpenResponseResults } from "./open-response-results";
import { AnswerForm, GuessAnswer, GuessResults, GuessSolution, PointsAnswer, PointsResults, RankingAnswer, RankingResults, ScaleAnswer, ScaleResults } from "./survey-polls";
import { GridAnswer, GridResults } from "./grid-poll";
import { TextQuizResults, TextQuizReview, TextQuizSolution } from "./text-quiz";
import { imageSource, imageUrl, PinAnswer, PinResults, SlidePicture } from "./image-poll";
import { ChoiceResults, ChoiceSolution } from "./choice-results";
import { ChoiceChartSettings } from "./choice-chart-settings";
import { QuizFeedback } from "./quiz-feedback";
import { HostParticipants, ParticipantNameForm, PlayerWall } from "./participant-names";
import { ProjectorMusic } from "./quiz-music";
import { ProjectorControls } from "./projector-controls";
import { QuizLeaderboard } from "./quiz-leaderboard";
import { ChoiceOptionGallery, OptionPhoto, type OptionImageSource } from "./choice-option-images";
import { FormAnswer, FormResults } from "./form-poll";
import { InvitationDetails } from "./invitation";
import { SlideVideo, VideoAudienceNote } from "./video-slide";
import { ReactionButtons, ReactionTotals } from "./reactions";
import { SpeakerNotes } from "./speaker-notes";
import { ResultShareControls } from "./result-share-controls";
import { ResultGroups } from "./result-groups";
import { ResetAnswers } from "./reset-answers";
import { ResponseBallot, ResponseVoteResults, responseVotingLabel } from "./response-voting";
import { LiveQuestionText } from "./live-question-text";
import { ParticipantInfo } from "./participant-info";
import { useGuestAnswerDraft } from "./guest-answer-draft";
import type { PresentationDesign } from "../shared/presentation-design";
import { WordCloud } from "./word-cloud";
import { presentationSurface } from "./presentation-design";
import { slideLayout, SlideTitleAndImage } from "./slide-layout";

function useLive(room: string, view: Viewer, selected?: string) {
  const [snapshot, setSnapshot] = useState<{ state: LiveState; received: number; selected?: string }>();
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const refresh = useRef<() => void>(() => {});
  const readSelection = useEffectEvent(() => selected);
  useEffect(() => {
    const controller = new AbortController();
    const path = `/live/${room}`;
    const stream = new EventSource(`/api${path}/events?view=${view}`);
    let running = false;
    let rerun = false;
    let open = false;
    let stopped = false;
    let lastRead = 0;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

    async function read() {
      if (stopped) return;
      if (running) { rerun = true; return; }
      running = true;
      lastRead = Date.now();
      try {
        const query = new URLSearchParams({ view });
        const selected = readSelection();
        if (selected !== undefined) query.set("slide", selected);
        const state = await api<LiveState>(`${path}/state?${query}`, "GET", undefined, controller.signal);
        if (!stopped) {
          setSnapshot({ state, received: Date.now(), selected });
          setError("");
          clearTimeout(deadlineTimer);
          if (state.acceptsAnswers && state.deadline) {
            const remaining = Date.parse(state.deadline) - Date.parse(state.serverTime);
            deadlineTimer = setTimeout(update, Math.max(50, remaining + 80));
          }
        }
      } catch (failure) {
        if (stopped) return;
        setError(message(failure));
        if (failure instanceof ApiError && [401, 403, 404].includes(failure.status)) {
          stopped = true;
          stream.close();
          setSnapshot(undefined);
        }
      } finally {
        running = false;
        if (rerun) { rerun = false; void read(); }
      }
    }

    const update = () => { void read(); };
    refresh.current = update;
    stream.onopen = () => { open = true; setConnected(true); update(); };
    stream.onerror = () => { open = false; setConnected(false); update(); };
    stream.addEventListener("change", update);
    window.addEventListener("online", update);
    const fallback = setInterval(() => { if (!open || Date.now() - lastRead >= 30000) update(); }, 4000);
    return () => {
      stopped = true;
      controller.abort();
      stream.close();
      clearInterval(fallback);
      clearTimeout(deadlineTimer);
      window.removeEventListener("online", update);
    };
  }, [room, view]);
  useEffect(() => { refresh.current(); }, [room, view, selected]);
  return { ...snapshot, connected, error, refresh };
}

export function HostRoom() {
  const { room = "" } = useParams();
  const [params] = useSearchParams();
  const review = params.get("slide") ?? undefined;
  return <LiveRoom key={room} id={room} view="host" review={review} />;
}
export function ScreenRoom() {
  const { room = "" } = useParams();
  return <LiveRoom key={room} id={room} view="screen" />;
}
export function GuestRoom() {
  const { room = "" } = useParams();
  const [params] = useSearchParams();
  const index = params.get("slide");
  const selected = index !== null && /^\d{1,3}$/u.test(index) && Number(index) < maxDeckSlides ? index : undefined;
  return <LiveRoom key={room} id={room} view="guest" review={selected} surveyComplete={params.get("done") === "1"} />;
}

export function ModeratorRoom() {
  const { room = "" } = useParams();
  return <ModeratorAccess key={room} room={room} />;
}

function ModeratorAccess({ room }: { room: string }) {
  const [token] = useState(() => window.location.hash.slice(1));
  const [ready, setReady] = useState(!token);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    api(`/live/${room}/moderation`, "POST", { token }).then(() => {
      if (cancelled) return;
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setReady(true);
    }).catch((failure) => { if (!cancelled) setError(message(failure)); });
    return () => { cancelled = true; };
  }, [room, token]);
  if (ready) return <LiveRoom id={room} view="moderator" />;
  return <main className="live-content">{error ? <ErrorText>{error}</ErrorText> : <Loading />}</main>;
}

function LiveRoom({ id, view, review, surveyComplete }: { id: string; view: Viewer; review?: string; surveyComplete?: boolean }) {
  const navigate = useNavigate();
  const live = useLive(id, view, review);
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState(false);
  const actionLock = useRef(false);
  const guestHeading = useRef<HTMLHeadingElement>(null);
  const projectorMain = useRef<HTMLElement>(null);
  const previousSurveyContext = useRef<string>(undefined);
  const handoffRequest = useRef<{ context: string; id: string }>(undefined);
  const { state: current, received } = live;
  const participation = useGuestAnswerDraft(current, received);
  const state = participation.stage;
  const host = view === "host";
  const guest = view === "guest";
  const screen = view === "screen";
  const moderator = view === "moderator";
  const base = `/live/${id}`;
  const surveyNav = state?.surveyNavigation;
  const surveyParticipant = state?.surveyParticipant;
  const context = surveyParticipant?.context;
  const surveyLoading = Boolean(surveyNav && live.selected !== review);
  const surveyDone = Boolean(surveyParticipant?.handedOff ||
    (surveyComplete && surveyNav && surveyNav.next === undefined && !surveyNav.needsAnswer));
  const surveyIndex = !surveyLoading && surveyNav ? state?.index : undefined;
  const requiredIndex = surveyNav?.needsAnswer ? surveyIndex : undefined;

  useEffect(() => {
    if (requiredIndex !== undefined && (surveyComplete || (review !== undefined && Number(review) > requiredIndex))) {
      navigate(`?slide=${requiredIndex}`, { replace: true });
    }
  }, [navigate, requiredIndex, review, surveyComplete]);

  useEffect(() => {
    if (!context) return;
    if (previousSurveyContext.current && previousSurveyContext.current !== context) window.location.replace(base);
    previousSurveyContext.current = context;
  }, [base, context]);

  useEffect(() => {
    if (surveyIndex !== undefined) guestHeading.current?.focus();
  }, [surveyIndex, surveyDone]);

  const action: RoomAction = async (path, method, body) => {
    if (actionLock.current) return false;
    actionLock.current = true;
    setPending(true);
    setActionError("");
    try {
      const query = moderator ? "?view=moderator" : surveyNav && path.startsWith("/questions") ? `?slide=${state?.index}` : "";
      await api(`${base}${path}${query}`, method, body, undefined, context ? { [surveyContextHeader]: context } : undefined);
      live.refresh.current();
      return true;
    } catch (failure) {
      setActionError(message(failure));
      live.refresh.current();
      return false;
    } finally {
      actionLock.current = false;
      setPending(false);
    }
  };

  async function nextParticipant() {
    if (!state || !context) return;
    const storageKey = `openlivepoll-handoff:${id}:${context}`;
    const legacyStorageKey = `openmeter-handoff:${id}:${context}`;
    let requestId = handoffRequest.current?.context === context ? handoffRequest.current.id : undefined;
    try { requestId ??= sessionStorage.getItem(storageKey) ?? sessionStorage.getItem(legacyStorageKey) ?? undefined; } catch {}
    requestId ??= draftId();
    handoffRequest.current = { context, id: requestId };
    try { sessionStorage.setItem(storageKey, requestId); } catch {}
    if (await action("/next-participant", "POST", { index: state.index, requestId })) {
      try {
        sessionStorage.removeItem(storageKey);
        sessionStorage.removeItem(legacyStorageKey);
      } catch {}
      window.location.replace(base);
    }
  }

  function control(name: string, target?: number, seconds?: number) {
    if (!state || (name === "end" && !window.confirm(state.survey ? "Möchtest du die Umfrage schließen?" : "Möchtest du die Live-Sitzung beenden?"))) return;
    if (screen && (name === "next" || name === "previous")) projectorMain.current?.focus({ preventScroll: true });
    void action("/control", "POST", { action: name, index: state.index, target, seconds });
  }

  const keyboard = useEffectEvent((event: KeyboardEvent) => {
    if (!state || pending || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        !(event.target instanceof HTMLElement) || event.target.closest("dialog,input,textarea,select,[contenteditable=true]")) return;
    if (event.key === "ArrowRight" && state.canGoNext) {
      event.preventDefault();
      control("next");
    }
    if (event.key === "ArrowLeft" && state.canGoPrevious) {
      event.preventDefault();
      control("previous");
    }
    if (host && event.key.toLowerCase() === "q") {
      event.preventDefault();
      document.getElementById("room-moderation")?.focus();
    }
    if (host && event.key.toLowerCase() === "n" && state.speakerNotes?.trim()) {
      event.preventDefault();
      document.getElementById("host-speaker-notes")?.focus();
    }
    if (!event.repeat && event.key.toLowerCase() === "h" && showsResults(state.slide?.type) && !state.resultsPrivate
      && (!isQuiz(state.slide?.type) || state.deadline)) {
      event.preventDefault();
      control(state.revealed ? "hide" : "reveal");
    }
    if (!event.repeat && state.slide && state.slide.type !== "instructions"
      && (event.key.toLowerCase() === "i" || (state.showInstructions && event.key === "Escape"))) {
      event.preventDefault();
      control(state.showInstructions ? "hide-instructions" : "show-instructions");
    }
    if (event.key === "0" && !event.repeat && state.deadline && state.acceptsAnswers && !isQuiz(state.slide?.type)) {
      event.preventDefault();
      control("cancel-timer");
    }
    if (event.key === "Enter" && !event.repeat && !event.target.closest("button,a,summary")) {
      if (screen) {
        if (isQuiz(state.slide?.type) && !state.deadline) {
          event.preventDefault();
          control("start-quiz");
        }
      } else if (state.spotlight) {
        event.preventDefault();
        void action(`/questions/${state.spotlight.id}`, "PATCH", { status: "answered" });
      } else if (state.slide?.type === "choice" && state.slide.correctOptions?.length) {
        event.preventDefault();
        control(state.choiceSolutionRevealed ? "hide-choice-solution" : "show-choice-solution");
      } else if (state.slide?.type === "open" && !state.survey && !state.resultsPrivate &&
        state.responseVoting?.phase !== "finished" && (state.responseVoting || state.results?.texts.length)) {
        event.preventDefault();
        control(state.responseVoting ? "finish-response-voting" : "start-response-voting");
      }
    }
  });
  const presenting = (host || screen) && Boolean(state && state.phase !== "ended");
  useEffect(() => {
    if (!presenting) return;
    const listen = (event: KeyboardEvent) => keyboard(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [presenting]);

  if (!state) return <div className="live-shell">
    <header className="live-header"><Brand /></header>
    <main className="live-content">{live.error ? <><ErrorText>{live.error}</ErrorText><Link to={guest ? "/join" : "/decks"} className="button outline">Zurück</Link></> : <Loading />}</main>
  </div>;

  const finished = state.phase === "ended";
  const { slide, resultGroupSources } = state;
  const poll = isPoll(state.slide?.type);
  const self = current?.participant;
  const nameGate = Boolean(self && self.mode === "required" && !self.name);
  const imageAccess = state.answerTicket ? {
    index: state.index, ticket: state.answerTicket.token, entry: state.ownCloudWords?.length ?? state.openAnswerCount,
  } : undefined;
  const pictureSource = imageSource(state.slide, id, view, imageAccess);
  const optionSource: OptionImageSource = (imageId) => imageUrl(imageId, id, view, imageAccess);
  const reviewing = state.historical;
  const joinPath = state.survey ? `/survey/${id}` : undefined;
  const instructionCode = screen && state.showInstructions ? state.code : null;
  const spotlight = screen && !instructionCode ? state.spotlight : null;
  const canEditQuestion = host && !finished && poll;
  const visibleDeadline = finished || (isQuiz(slide?.type) && state.revealed) ? null : state.deadline;
  const { participantCount, respondentCount } = state;
  const attendance = respondentCount !== undefined && participantCount !== undefined
    ? `${respondentCount} von ${participantCount} ${respondentCount === 1 ? "hat" : "haben"} geantwortet`
    : participantCount !== undefined ? `${participantCount} im Raum` : undefined;
  const design = presentationSurface(state.design);
  const stageDesign = slide?.presentation?.accent ? presentationSurface(state.design, slide.presentation.accent) : design;
  const fullImage = screen && state.phase === "slide" && !spotlight && !instructionCode && state.slide?.type === "image" && state.slide.layout === "full";
  const liveResults = !guest && slide && state.results && (host && !finished && slide.type === "cloud" && state.moderation
    ? <HostWordCloud key={`${state.index}:${state.answerRound ?? 0}`} words={state.results.words}
      entries={state.moderation} index={state.index} pending={pending} action={action} />
    : <Results state={state} slide={slide} pictureSource={pictureSource} optionSource={optionSource} projector={screen} />);

  return <div className={`live-shell ${view}`}>
    <header className="live-header">
      {host ? <Link className="back-link" to={state.deckId ? `/decks/${state.deckId}` : "/decks"}><IconArrowLeft size={17} aria-hidden="true" /> Editor</Link> : <Brand />}
      {!finished && !live.connected && <span className="connection-status" role="status">Verbindung wird wiederhergestellt …</span>}
      {host && !finished && <a className="button quiet" href="#room-moderation"><IconMessages size={16} aria-hidden="true" /> Moderation</a>}
      {host && !finished && <Link className="button outline" to={`/screen/${id}`} target="_blank" rel="noopener">
        <IconExternalLink size={16} aria-hidden="true" /> Beameransicht</Link>}
      {screen && <div className="projector-tools">
        {!finished && state.quizMusic && <ProjectorMusic music={state.quizMusic}
          question={isQuiz(slide?.type) && state.acceptsAnswers && state.deadline ? `${state.index}:${state.deadline}` : undefined}
          endsIn={state.deadline ? Date.parse(state.deadline) - Date.parse(state.serverTime) : undefined} />}
        {!finished && <ProjectorControls state={state} pending={pending} control={control} />}
        <button type="button" className="button quiet small" onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
          else void document.documentElement.requestFullscreen?.()
            .then(() => projectorMain.current?.focus({ preventScroll: true })).catch(() => {});
        }}><IconMaximize size={17} aria-hidden="true" /> Vollbild</button>
      </div>}
      {attendance && <span className="presence"><IconUsers size={18} aria-hidden="true" /> {attendance}</span>}
    </header>
    <main ref={screen ? projectorMain : undefined} className={`live-content ${host ? "host-content" : ""}`} tabIndex={host || screen ? -1 : undefined}
      data-projector-image={fullImage ? "full" : undefined} {...(screen ? design : {})}>
      {(host || moderator) && <div className="page-heading"><div><h1>{state.title}</h1>
        <p>{moderator ? "Moderation der Publikumsfragen" : reviewing ? "Ergebnisse der beendeten Sitzung" :
          state.phase === "slide" ? `Folie ${state.index + 1} von ${state.slideCount}`
            : state.phase === "lobby" ? state.survey ? "Umfrage geöffnet" : "Warteraum" : state.survey ? "Umfrage geschlossen" : "Sitzung beendet"}</p></div>
        {state.code && host && state.slide?.type !== "instructions" && <div className="room-pill"><span>Raumcode</span><strong>{state.code}</strong></div>}
      </div>}
      <ErrorText>{actionError || live.error}</ErrorText>
      {participation.notice && <p className="finish-answer-notice" role="status">{participation.notice}</p>}
      {moderator ? <ModerationQueue state={state} enabled={!finished} pending={pending} action={action} /> :
        <div className={host ? "host-columns" : "live-column"}>
          <div className="live-main">
            {finished && !reviewing && <Ending state={state} guest={guest} />}
            {state.phase === "lobby" && !spotlight && !nameGate && (guest ? <div className="live-panel lobby-guest" {...design}>
              <IconBroadcast className="entry-icon" size={25} aria-hidden="true" /><h1>{state.title}</h1>
              <p>Du bist im Warteraum. Die Präsentation beginnt, sobald der Host die erste Folie öffnet.</p>
            </div> : state.code && <section className="live-panel" {...design}>
              <span className="slide-tag"><IconDoorEnter size={17} aria-hidden="true" /> {state.survey ? "Teilnahme im eigenen Tempo" : "Warteraum"}</span>
              <h2 className="stage-title">{state.title}</h2>
              <div className={screen && state.participants ? "player-lobby" : undefined}>
                <InvitationDetails key={state.code} code={state.code} joinPath={joinPath} copyLink={host} />
                {screen && state.participants && <PlayerWall players={state.participants} />}
              </div>
            </section>)}
            {spotlight && <Spotlight question={spotlight} design={state.design} />}
            {instructionCode && <section className="live-panel" aria-label="Teilnahmehinweise" {...design}>
              <h1 className="stage-title">{defaultInstructionsTitle}</h1>
              <InvitationDetails key={instructionCode} code={instructionCode} joinPath={joinPath} />
            </section>}
            {nameGate && self && <>
              <h1 className="stage-title">{state.title}</h1>
              <ParticipantNameForm participant={self} gate pending={pending} action={action} />
            </>}
            {surveyLoading && !nameGate && <Loading label="Folie wird geladen …" />}
            {surveyDone && !surveyLoading && !nameGate && <section className="live-panel ending" {...design}>
              <h1 ref={guestHeading} tabIndex={-1}>Danke für deine Teilnahme</h1>
              <p>{state.title}</p>
              <div className="actions">
                {(surveyParticipant?.canHandOff || surveyParticipant?.handedOff) && <button className="button primary" type="button"
                  disabled={pending} onClick={() => void nextParticipant()}>
                  Nächste Person starten <IconArrowRight size={17} aria-hidden="true" />
                </button>}
                {!surveyParticipant?.handedOff && <Link className="button outline" to={`?slide=${state.index}`}>
                  <IconArrowLeft size={17} aria-hidden="true" /> Zur letzten Folie
                </Link>}
              </div>
            </section>}
            {(state.phase === "slide" || reviewing) && state.slide && !spotlight && !instructionCode && !surveyLoading && !surveyDone && !nameGate && <section
              className={state.slide.type === "video" ? "live-panel video-stage" : "live-panel"} {...stageDesign} {...slideLayout(state.slide)}>
              <div className="stage-top">
                <span className="slide-tag"><SlideIcon type={state.slide.type} /> {slideDetails[state.slide.type].label}</span>
                {surveyNav && <span className="survey-progress">Folie {surveyNav.position} von {surveyNav.total}</span>}
                {(canEditQuestion || visibleDeadline) && <div className="stage-tools">
                  {canEditQuestion && <LiveQuestionText key={state.index} slide={state.slide} disabled={pending}
                    save={async (expected, text) => {
                      try {
                        await api(`${base}/question-text`, "PATCH", { index: state.index, expected, text });
                      } finally { live.refresh.current(); }
                    }} />}
                  {visibleDeadline && <Countdown key={visibleDeadline} deadline={visibleDeadline}
                    received={received!} serverTime={state.serverTime} closed={!state.acceptsAnswers} />}
                </div>}
              </div>
              {participation.finishing && <div className="finish-answer-notice">
                <p role="status">Der Host hat die Folie gewechselt. Du kannst diese Antwort noch abgeben.</p>
                <button className="button quiet small" type="button" onClick={() => {
                  participation.follow();
                  setActionError("");
                  requestAnimationFrame(() => guestHeading.current?.focus());
                }}>Zur aktuellen Folie <IconArrowRight size={16} aria-hidden="true" /></button>
              </div>}
              <SlideTitleAndImage slide={state.slide} as={host ? "h2" : "h1"} headingRef={guest ? guestHeading : undefined}
                focusable={guest} pictureSource={pictureSource} />
              <ParticipantInfo key={state.index} slide={state.slide} disclose={screen} />
              {host && !finished && state.slide.type === "choice" && <details className="choice-live-settings" key={`choice-chart-${state.index}`}>
                <summary>Diagramm und Werte</summary>
                <ChoiceChartSettings settings={state.slide} disabled={pending}
                  change={(choiceResults) => void action("/control", "POST", { action: "set-choice-results", index: state.index, choiceResults })} />
              </details>}
              {state.slide.type === "text" && state.slide.body && <p className="slide-body">{state.slide.body}</p>}
              {state.slide.type === "video" && (guest && !state.survey ? <VideoAudienceNote /> : guest || screen || reviewing
                ? <SlideVideo key={state.index} videoUrl={state.slide.videoUrl} title={state.slide.title} />
                : <p>Öffne die Beameransicht, um das Video abzuspielen.</p>)}
              {state.slide.type === "instructions" && (guest ? <p>Du bist schon dabei.</p> : state.code
                ? <InvitationDetails key={state.code} code={state.code} joinPath={joinPath} copyLink={host} />
                : <p>Der Raumcode ist abgelaufen.</p>)}
              {state.slide.type === "quiz-lobby" && (guest ? <p className="stage-note">Gleich geht es los.</p> : <div className={screen && state.code ? "player-lobby" : undefined}>
                {screen && state.code && <InvitationDetails key={state.code} code={state.code} joinPath={joinPath} />}
                {!reviewing && <PlayerWall players={state.participants ?? []} />}
              </div>)}
              {state.slide.type === "qa" && <p className="stage-note">{guest ? state.questionsOpen ? "Hier kannst du eine Frage einreichen oder für andere Fragen abstimmen." :
                "Neue Publikumsfragen sind aktuell geschlossen." :
                state.spotlight ? "Die ausgewählte Frage wird auf dem Beamer gezeigt." : "Die nächste offene Frage erscheint hier, sobald eine Frage freigegeben ist."}</p>}
              {state.slide.type === "compare" && (guest ? <ComparisonAudienceNote /> :
                <ResultComparison comparison={state.comparison} optionSource={optionSource} design={state.design} />)}
              {state.slide.type === "leaderboard" && <QuizLeaderboard key={state.index} entries={state.leaderboard} animate={!reviewing} />}
              {guest && state.responseVoting?.phase === "voting" && <ResponseBallot key={`${state.index}:${state.answerRound ?? 0}`}
                voting={state.responseVoting} pending={pending}
                save={(expected, allocation) => action("/response-votes", "PATCH", {
                  index: state.index, round: state.answerRound ?? 0, expected, allocation,
                })} />}
              {guest && state.responseVoting?.phase === "finished" && <>
                <p className="stage-note">Die Beitragsabstimmung ist beendet.</p>
                {state.responseVoteResults && <ResponseVoteResults results={state.responseVoteResults} />}
              </>}
              {guest && poll && !state.responseVoting && <div className="guest-answer"
                onChangeCapture={participation.remember}
                onClickCapture={(event) => {
                  if (event.target instanceof Element && event.target.closest("button[type=button]")) participation.remember();
                }}
                onKeyDownCapture={(event) => {
                  if (event.key.startsWith("Arrow") && event.target instanceof Element && event.target.closest(".picture-picker")) {
                    participation.remember();
                  }
                }}>
                <GuestAnswer key={`${state.index}:${state.answerRound ?? 0}`} slide={state.slide} state={state}
                  pictureSource={pictureSource} optionSource={optionSource} pending={pending} received={received!}
                  send={async (value, entry) => {
                    const saved = await action("/answers", "POST", {
                      index: state.index, round: state.answerRound ?? 0, ticket: state.answerTicket?.token, value, entry,
                    });
                    if (saved) participation.submitted();
                    return saved;
                  }} />
              </div>}
              {guest && state.results && !state.responseVoting && <GuestResults state={state} slide={state.slide}
                pictureSource={pictureSource} optionSource={optionSource} />}
              {!guest && state.responseVoting?.phase === "voting" && <p className="stage-note">Das Publikum stimmt über die Beiträge ab.</p>}
              {!guest && poll && (state.results ? liveResults : <>
                {state.slide.type === "pin" && <SlidePicture slide={state.slide} source={pictureSource} />}
                {state.slide.type === "choice" && state.choiceSolutionRevealed ? <ChoiceSolution slide={state.slide} source={optionSource} /> : <>
                  {state.slide.type === "choice" && <ChoiceOptionGallery slide={state.slide} source={optionSource} />}
                  {state.responseVoting?.phase !== "voting" && (state.slide.type === "form"
                    ? <p className="stage-note">{state.acceptsAnswers ? "Fülle das Kurzformular auf deinem Gerät aus." : "Das Kurzformular ist geschlossen."}</p>
                    : <p className="stage-note">{state.acceptsAnswers ? "Die Teilnehmenden können jetzt antworten." : isQuiz(state.slide.type) && !state.deadline ? "Die Quizfrage startet gleich." : "Die Abstimmung ist geschlossen."}</p>)}
                </>}
              </>)}
              {state.reactionOptions?.length ? <ReactionButtons options={state.reactionOptions} selected={state.ownReactions ?? []}
                pending={pending} change={(kind, selected) => void action("/reactions", "POST", { index: state.index, kind, selected })} /> : null}
              {state.reactionTotals && <ReactionTotals totals={state.reactionTotals} />}
              {screen && state.code && state.slide.type !== "instructions" && state.slide.type !== "quiz-lobby" && <div className="screen-code">Mitmachen <strong>{state.code}</strong></div>}
              {surveyNav && <SurveyNavigation state={surveyNav} index={state.index} pending={pending}
                skipping={poll && state.acceptsAnswers && !state.submitted} />}
            </section>}
            {host && !finished && <HostControls state={state} pending={pending} control={control}
              setResponseLayout={(responseLayout) => void action("/control", "POST", { action: "set-response-layout", index: state.index, responseLayout })}
              reset={(scope, index, revision) => action("/reset-answers", "POST", { scope, index, revision })} />}
            {host && (!finished || reviewing) && slide && resultGroupSources?.length
              ? <ResultGroups key={state.index} room={id} index={state.index} revision={finished ? undefined : received} sources={resultGroupSources}
                preset={state.resultGroupPreset}
                moderated={slide.type === "open" || slide.type === "cloud"} style={stageDesign.style}
                renderResults={(results) => <Results state={{ index: state.index, revealed: state.revealed, choiceSolutionRevealed: state.choiceSolutionRevealed, results }}
                  slide={slide} optionSource={optionSource} />} />
              : null}
            {host && !finished && <SpeakerNotes notes={state.speakerNotes} id="host-speaker-notes" />}
            {host && state.textQuizAnswers && (state.deadline || reviewing) && <TextQuizReview state={state} pending={pending} action={action} />}
            {host && !finished && state.phase === "slide" && state.slide?.type !== "instructions" && state.code && <details className="moderator-invite">
              <summary>Teilnahmelink und QR-Code</summary>
              <InvitationDetails key={state.code} code={state.code} joinPath={joinPath} copyLink />
              {state.slide?.presentation?.joinCode === false ? <p className="muted">Auf dieser Folie ist der Raumcode für den Beamer ausgeblendet.</p> :
                <button className="button outline small" disabled={pending} onClick={() => control("toggle-join-code")}>
                  {state.showJoinCode ? "Raumcode auf dem Beamer ausblenden" : "Raumcode auf dem Beamer anzeigen"}
                </button>}
            </details>}
            {host && finished && state.deckId && <div className="actions">
              {!reviewing && <Link className="button primary" to="?slide=0"><IconHistory size={17} aria-hidden="true" /> Ergebnisse ansehen</Link>}
              <Link className="button outline" to={`/host/${id}/participants`}><IconUsers size={17} aria-hidden="true" /> Ergebnisse pro Person</Link>
              <Link className="button outline" to={`/host/${id}/print`}>Druckansicht</Link>
              <Link className="button outline" to={`/decks/${state.deckId}/sessions`}>Sitzungsverlauf</Link>
              <a className="button outline" href={`/api/live/${id}/results.csv`}><IconDownload size={17} aria-hidden="true" /> CSV herunterladen</a>
            </div>}
            {host && finished && state.deckId && <ResultShareControls room={id} />}
          </div>
          {!screen && <aside className="live-side">
            {host && state.slideList && <SlideNavigation state={state} pending={pending} control={control} />}
            {host && !finished && state.moderation && <AnswerModeration key={state.index}
              entries={state.moderation} index={state.index} pending={pending} action={action}
              cloud={state.slide?.type === "cloud"} reviewFirst={needsResponseReview(state.slide)} filterActive={state.textFilterActive} />}
            {host && state.participants && <HostParticipants participants={state.participants} pending={pending} action={action} />}
            {host && <div id="room-moderation" tabIndex={-1}>
              {state.spotlight && <p className="spotlight-status">Auf dem Beamer: <strong>{state.spotlight.body}</strong></p>}
              {state.questionsConfigured && !finished && <button className="button outline small moderation-pause" disabled={pending}
                onClick={() => control(state.questionsPaused ? "resume-questions" : "pause-questions")}>
                {state.questionsPaused ? "Publikumsfragen wieder öffnen" : "Neue Publikumsfragen pausieren"}
              </button>}
              <ModerationQueue state={state} enabled={!finished} pending={pending} action={action} />
              {!finished && <ModeratorInvite id={id} active={Boolean(state.moderatorLinked)} refresh={live.refresh.current} />}
            </div>}
            {guest && self && !nameGate && !surveyLoading && !surveyDone && <ParticipantNameForm participant={self} pending={pending} action={action}
              waiting={current?.phase === "lobby" || current?.slide?.type === "quiz-lobby"} />}
            {guest && current && !nameGate && !surveyLoading && !surveyDone && <GuestQuestions state={current} pending={pending} action={action} />}
          </aside>}
        </div>}
    </main>
  </div>;
}

export function SurveyNavigation({ state, index, pending, skipping, onMove }: {
  state: NonNullable<LiveState["surveyNavigation"]>; index: number; pending: boolean; skipping: boolean;
  onMove?: (target?: number) => void;
}) {
  const last = state.next === undefined;
  const label = state.needsAnswer ? (last ? "Abschließen" : "Weiter")
    : last ? (skipping ? "Ohne Antwort abschließen" : "Abschließen") : (skipping ? "Überspringen" : "Weiter");
  const control = (className: string, content: ReactNode, target?: number) => onMove
    ? <button className={className} type="button" disabled={pending} onClick={() => onMove(target)}>{content}</button>
    : <Link className={className} to={target === undefined ? `?slide=${index}&done=1` : `?slide=${target}`}
      aria-disabled={pending} onClick={(event) => { if (pending) event.preventDefault(); }}>{content}</Link>;
  const next = <>{label} <IconArrowRight size={17} aria-hidden="true" /></>;
  return <nav className="survey-navigation" aria-label="Umfrage-Navigation">
    {state.needsAnswer && <p className="field-note survey-required" role="status">
      {skipping ? "Beantworte zuerst diese Pflichtfrage." : "Der Host muss diese Pflichtfrage wieder öffnen, bevor du weiterkannst."}
    </p>}
    {state.previous !== undefined && control("button outline", <><IconArrowLeft size={17} aria-hidden="true" /> Zurück</>, state.previous)}
    {state.needsAnswer ? <button className="button primary survey-next" type="button" disabled>{next}</button>
      : control(`button survey-next ${skipping ? "outline" : "primary"}`, next, state.next)}
  </nav>;
}

function SlideNavigation({ state, pending, control }: { state: LiveState; pending: boolean; control: (name: string, target?: number) => void }) {
  const finished = state.phase === "ended";
  return <nav className="live-panel live-slide-nav" aria-label="Foliennavigation">
    <h2>Folien</h2>
    <ol>{state.slideList?.map(({ title, type, skipped }, index) => {
      const current = state.index === index ? "step" : undefined;
      const label = <><span>{index + 1}</span><SlideIcon type={type} /> <span>{title}</span>
        {skipped && <IconEyeOff className="slide-reserve-icon" size={16} aria-hidden="true" />}</>;
      return <li key={index}>{finished ?
        <Link aria-current={current} aria-description={skipped ? "Reservefolie" : undefined} to={`?slide=${index}`}>{label}</Link> :
        <button type="button" disabled={pending} aria-current={current}
          aria-label={skipped ? `Reservefolie ${index + 1} anzeigen · ${title}` : undefined}
          title={skipped ? "Reservefolie anzeigen" : undefined} onClick={() => control("jump", index)}>{label}</button>}
      </li>;
    })}</ol>
  </nav>;
}

function HostControls({ state, pending, control, reset, setResponseLayout }: {
  state: LiveState; pending: boolean; control: (name: string, target?: number, seconds?: number) => void;
  reset: (scope: AnswerResetScope, index: number, revision: number) => Promise<boolean>;
  setResponseLayout: (layout: OpenResponseLayout) => void;
}) {
  const [selectedSeconds, setSeconds] = useState<number>();
  const seconds = selectedSeconds ?? configuredAnswerSeconds(state.slide, state.survey ? "survey" : "host") ?? 30;
  const quiz = isQuiz(state.slide?.type);
  const quizReady = quiz && !state.deadline;
  const guessing = state.slide?.type === "guess";
  const requiredInSurvey = state.survey && isRequiredSurveyQuestion(state.slide);
  const canReopen = !quiz && (!guessing || requiredInSurvey);
  const poll = isPoll(state.slide?.type);
  const canShowInstructions = state.phase === "slide" && state.slide?.type !== "instructions";
  const hasChoiceSolution = state.slide?.type === "choice" && Boolean(state.slide.correctOptions?.length);
  const responsePhase = state.responseVoting?.phase;
  const canVoteOnResponses = state.slide?.type === "open" && !state.survey && !state.resultsPrivate;
  return <section className="live-panel session-controls" aria-label="Präsentation steuern">
    <div className="actions">
      {state.canGoPrevious && <button className="button outline" disabled={pending} onClick={() => control("previous")}>
        <IconArrowLeft size={17} aria-hidden="true" /> Vorherige Folie</button>}
      {state.canGoNext && <button className="button primary" disabled={pending} onClick={() => control("next")}>
        {state.phase === "lobby" ? "Erste Folie öffnen" : state.slide?.type === "quiz-lobby" ? "Quiz starten" : "Nächste Folie"} <IconArrowRight size={18} aria-hidden="true" /></button>}
      {canShowInstructions && <button type="button" className="button outline" disabled={pending}
        onClick={() => control(state.showInstructions ? "hide-instructions" : "show-instructions")}>
        <IconQrcode size={17} aria-hidden="true" /> {state.showInstructions ? "Teilnahmehinweise ausblenden" : "Teilnahmehinweise zeigen"}
      </button>}
      <button className="button quiet danger-text" disabled={pending} onClick={() => control("end")}>
        <IconPlayerStop size={17} aria-hidden="true" /> {state.survey ? "Umfrage schließen" : "Sitzung beenden"}</button>
    </div>
    {showsResults(state.slide?.type) && <div className="session-visibility">
      {canVoteOnResponses && <div>
        <p><strong>{responsePhase === "voting" ? "Beitragsabstimmung läuft" : responsePhase === "finished"
          ? "Beitragsabstimmung beendet" : "Freitextbeiträge priorisieren"}</strong></p>
        <button type="button" className="button outline small" disabled={pending || (responsePhase !== "voting" && !state.results?.texts.length)}
          onClick={() => control(responsePhase === "voting" ? "finish-response-voting" : "start-response-voting")}>
          {responseVotingLabel(responsePhase)}
        </button>
      </div>}
      {poll && !state.responseVoting && <div><p><strong>{quizReady ? "Quizfrage bereit" : state.acceptsAnswers ? "Abstimmung offen" : "Abstimmung geschlossen"}</strong></p>
        {requiredInSurvey && !state.acceptsAnswers && <p className="field-note">Teilnehmende ohne Antwort warten auf diese Pflichtfrage.</p>}
        {quizReady && <button className="button primary small" disabled={pending} onClick={() => control("start-quiz")}>Quizfrage starten</button>}
        {!quizReady && (state.acceptsAnswers || canReopen) && <button className="button outline small" disabled={pending}
          onClick={() => control(state.acceptsAnswers ? "close" : "open")}>
          {state.acceptsAnswers ? "Abstimmung schließen" : "Abstimmung öffnen"}
        </button>}
        {state.acceptsAnswers && !quiz && <div className="session-timer">
          <label>Countdown <select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>
            {pollCountdownOptions.map((seconds) => <option key={seconds} value={seconds}>{seconds} Sekunden</option>)}
          </select></label>
          <button className="button outline small" disabled={pending} onClick={() => control("timer", undefined, seconds)}>{state.deadline ? "Countdown neu starten" : "Countdown starten"}</button>
          {state.deadline && <button className="button quiet small" type="button" disabled={pending}
            aria-keyshortcuts="0" onClick={() => control("cancel-timer")}>Countdown abbrechen</button>}
        </div>}
      </div>}
      <div><p><strong>Ergebnisse {state.resultsPrivate ? "nur für Hosts" : state.revealed ? "sichtbar" : "verborgen"}</strong></p>
        {!state.resultsPrivate && <button className="button outline small" disabled={pending || quizReady} onClick={() => control(state.revealed ? "hide" : "reveal")}>
          {state.revealed ? <IconEyeOff size={17} aria-hidden="true" /> : <IconEye size={17} aria-hidden="true" />}
          {state.revealed ? "Ergebnisse ausblenden" : guessing ? "Lösung freigeben" : "Ergebnisse freigeben"}
        </button>}
      </div>
      {state.slide?.type === "open" && !responsePhase && <div>
        <OpenResponseLayoutSelect layout={state.slide.responseLayout} change={setResponseLayout} disabled={pending} />
      </div>}
      {hasChoiceSolution && <div>
        <p><strong>Auflösung {state.choiceSolutionRevealed ? "sichtbar" : "verborgen"}</strong></p>
        <button className="button outline small" disabled={pending}
          onClick={() => control(state.choiceSolutionRevealed ? "hide-choice-solution" : "show-choice-solution")}>
          <IconCheck size={17} aria-hidden="true" />
          {state.choiceSolutionRevealed ? "Richtige Antworten ausblenden" : "Richtige Antworten zeigen"}
        </button>
      </div>}
    </div>}
    {state.answerResetRevision !== undefined && state.slideList?.some(({ type }) => isPoll(type)) &&
      <ResetAnswers key={state.index} currentSlide={poll} index={state.index} revision={state.answerResetRevision} pending={pending} reset={reset} />}
    <p className="shortcut-hint">← / → Folie wechseln · Q Moderation öffnen{canShowInstructions && " · I Teilnahmehinweise"}
      {Boolean(state.speakerNotes?.trim()) && " · N Moderationsnotizen"}
      {showsResults(state.slide?.type) && !state.resultsPrivate && !quizReady && " · H Ergebnisse ein- oder ausblenden"}
      {hasChoiceSolution && !state.spotlight && " · Eingabe Auflösung umschalten"}</p>
  </section>;
}

function useRemaining(deadline: string | null, received: number, serverTime: string) {
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    if (!deadline) return;
    const interval = setInterval(() => setTime(Date.now()), 250);
    return () => clearInterval(interval);
  }, [deadline]);
  if (!deadline) return null;
  const now = new Date(serverTime).getTime() + Math.max(0, time - received);
  return Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000));
}

export function Countdown({ deadline, received, serverTime, closed }: { deadline: string; received: number; serverTime: string; closed: boolean }) {
  const seconds = useRemaining(deadline, received, serverTime);
  const label = !seconds ? "Zeit abgelaufen" : closed ? "Geschlossen" : `${seconds} s`;
  return <span className="timer" role="timer"><IconClock size={17} aria-hidden="true" /> {label}</span>;
}

type SendAnswer = (value: AnswerValue, entry?: number) => Promise<boolean>;

function RepeatedTextAnswer({ limit, saved, cloud, words, closed, pending, send }: {
  limit: number; saved: number; cloud: boolean; words?: string[]; closed: boolean; pending: boolean; send: SendAnswer;
}) {
  const [text, setText] = useState("");
  const [confirmed, setConfirmed] = useState(0);
  const [submittedWords, setSubmittedWords] = useState<string[]>([]);
  const input = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const duplicateId = useId();
  const count = Math.max(confirmed, saved);
  const name = cloud ? "Begriffe" : "Beiträge";
  const normalized = cloud ? normalizeWord(text) : "";
  const duplicate = Boolean(normalized && (submittedWords.includes(normalized) || words?.some((word) => normalizeWord(word) === normalized)));
  const field = {
    ref: (element: HTMLInputElement | HTMLTextAreaElement | null) => { input.current = element; },
    value: text,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(event.target.value),
    readOnly: pending,
    required: true,
  };

  async function submit(value: AnswerValue) {
    if (!await send(value, count)) return;
    setConfirmed(count + 1);
    if (cloud) setSubmittedWords((previous) => [...previous, normalized]);
    setText("");
    if (count + 1 < limit) input.current?.focus({ preventScroll: true });
  }

  return <>
    <div role="status">
      {count > 0 && <p className="feedback success"><IconCheck size={18} aria-hidden="true" />
        {count} von {limit} {cloud ? "Begriffen" : "Beiträgen"} gesendet
      </p>}
    </div>
    {count < limit && (closed ? <p className="stage-note">Die Abstimmung ist geschlossen.</p>
      : <AnswerForm value={duplicate ? undefined : text.trim() || undefined} pending={pending} send={submit}>
        {count === 0 && <p className="field-note">Du kannst bis zu {limit} {name} senden.</p>}
        {cloud ? <label>Dein Begriff <input {...field} maxLength={40} enterKeyHint="send"
          aria-describedby={duplicate ? duplicateId : undefined} /></label>
          : <label>Deine Antwort <textarea {...field} maxLength={400} rows={4} /></label>}
        {duplicate && <p id={duplicateId} className="field-note" role="status">Diesen Begriff hast du bereits gesendet.</p>}
      </AnswerForm>)}
  </>;
}

export function GuestAnswer({ slide, state, pending, received, send, pictureSource, optionSource }: {
  slide: LiveSlide; state: LiveState; pending: boolean; received: number; send: SendAnswer;
  pictureSource?: string; optionSource?: OptionImageSource;
}) {
  const [choices, setChoices] = useState<number[]>([]);
  const [text, setText] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  const remaining = useRemaining(state.deadline, received, state.serverTime);
  const entries = answerEntryLimit(slide);
  if (entries > 1) {
    return <RepeatedTextAnswer limit={entries} cloud={slide.type === "cloud"} words={state.ownCloudWords}
      saved={state.ownCloudWords?.length ?? state.openAnswerCount ?? 0}
      closed={!state.acceptsAnswers || remaining === 0} pending={pending} send={send} />;
  }
  if (slide.type === "pin") return <PinAnswer slide={slide} source={pictureSource} state={state} pending={pending} timedOut={remaining === 0} send={send} />;
  const answered = sent || state.submitted;
  const graded = isQuiz(slide.type) && state.revealed && (!answered || state.answerCorrect !== undefined);
  if (answered || !state.acceptsAnswers || remaining === 0) return <div className="answer-summary">
    {graded ? <QuizFeedback correct={answered ? state.answerCorrect : undefined} points={state.answerPoints} /> : answered ? <p className="feedback success" role="status"><IconCheck size={18} aria-hidden="true" /> Antwort gespeichert</p> :
      <p className="stage-note">{slide.type === "form" ? "Das Kurzformular ist geschlossen."
        : isQuiz(slide.type) && !state.deadline ? "Die Quizfrage startet gleich." : "Die Abstimmung ist geschlossen."}</p>}
    {slide.type === "quiz" && <QuizOptionSolution slide={slide} />}
    {!state.results && slide.type === "choice" && state.choiceSolutionRevealed && <ChoiceSolution slide={slide} source={optionSource} />}
    {!state.results && slide.type === "guess" && <GuessSolution slide={slide} />}
    {slide.type === "quiz-text" && <TextQuizSolution solution={slide.solution} />}
  </div>;
  if (!isPoll(slide.type)) return null;
  async function submit(value: AnswerValue) {
    if (await send(value)) setSent(true);
  }
  if (slide.type === "form") return <FormAnswer slide={slide} pending={pending} send={submit} />;
  if (slide.type === "scale") return <ScaleAnswer slide={slide} pending={pending} send={submit} />;
  if (slide.type === "ranking") return <RankingAnswer slide={slide} pending={pending} send={submit} />;
  if (slide.type === "points") return <PointsAnswer slide={slide} pending={pending} send={submit} />;
  if (slide.type === "guess") return <GuessAnswer slide={slide} pending={pending} send={submit} />;
  if (slide.type === "grid") return <GridAnswer slide={slide} pending={pending} send={submit} />;
  if (slide.type === "quiz-text") return <AnswerForm value={text[0]?.trim() || undefined} pending={pending} send={submit}>
    <label>Deine Antwort<input value={text[0] ?? ""} maxLength={maxQuizAnswerLength} autoComplete="off" spellCheck={false}
      onChange={(event) => setText([event.target.value])} /></label>
  </AnswerForm>;
  const limit = slide.type === "choice" ? slide.maxSelections ?? 1 : 1;
  const words = slide.type === "cloud" ? slide.maxWords ?? 1 : 0;
  const selectedWords = [...new Map(text.filter((item) => item?.trim()).map((item) => [normalizeWord(item), item.trim()])).values()];
  const optionImages = slide.type === "choice" ? slide.optionImages : undefined;
  const input = slide.type === "choice" || slide.type === "quiz" ?
    <fieldset className={optionImages?.length ? "guest-options with-images" : "guest-options"}><legend className={limit > 1 ? "" : "sr-only"}>
      {limit > 1 ? `Wähle bis zu ${limit} Optionen` : "Wähle deine Antwort"}
    </legend>
      {slide.options.map((option, i) => <label key={i} className={choices.includes(i) ? "checked" : ""}>
        <input type={limit > 1 ? "checkbox" : "radio"} name="answer" checked={choices.includes(i)}
          disabled={limit > 1 && choices.length >= limit && !choices.includes(i)}
          onChange={(event) => setChoices(limit === 1 ? [i] : event.target.checked ? [...choices, i] : choices.filter((item) => item !== i))}
        /> <span>{option}</span>
        <OptionPhoto image={optionImages?.find(({ option }) => option === i)} source={optionSource} />
      </label>)}
    </fieldset> : words > 1 ?
      <fieldset className="guest-words"><legend>Gib bis zu {words} Begriffe ein</legend>
        {Array.from({ length: words }, (_, index) => <label key={index}>Begriff {index + 1}
          <input value={text[index] ?? ""} maxLength={40} onChange={(event) => {
            const next = [...text]; next[index] = event.target.value; setText(next);
          }} />
        </label>)}
      </fieldset> : <label>Deine Antwort <textarea value={text[0] ?? ""} onChange={(event) => setText([event.target.value])}
        maxLength={slide.type === "cloud" ? 40 : 400} rows={slide.type === "cloud" ? 2 : 4} required /></label>;

  const value = slide.type === "choice" || slide.type === "quiz"
    ? (limit > 1 ? choices : choices[0])
    : (words > 1 ? selectedWords : text[0]?.trim());
  const empty = value === "" || (Array.isArray(value) && value.length === 0);
  return <AnswerForm value={empty ? undefined : value} pending={pending} send={submit}>{input}</AnswerForm>;
}

type ResultsProps = {
  state: Pick<LiveState, "results" | "index" | "revealed" | "choiceSolutionRevealed" | "formAnswers">;
  slide: LiveSlide; pictureSource?: string; optionSource?: OptionImageSource;
  projector?: boolean; print?: boolean;
  editChoiceOption?: (index: number) => void;
};

function QuizOptionSolution({ slide }: { slide: Extract<LiveSlide, { type: "quiz" }> }) {
  const correct = quizAnswerOptions(slide);
  if (correct.length === 0) return null;
  if (correct.length === 1) return <p>Richtige Antwort <strong>{slide.options[correct[0]]}</strong></p>;
  return <ChoiceSolution slide={{ options: slide.options, correctOptions: correct }} />;
}

export function GuestResults(props: ResultsProps) {
  return <section className="guest-results" aria-label="Ergebnisse">
    <h2>Ergebnisse</h2>
    <Results {...props} />
  </section>;
}

export function Results({ state, slide, pictureSource, optionSource, projector, print, editChoiceOption }: ResultsProps) {
  const { results } = state;
  if (!results) return null;
  if (slide.type === "form") return <FormResults slide={slide} answers={state.formAnswers ?? []} />;
  if (slide.type === "scale") return <ScaleResults slide={slide} results={results} />;
  if (slide.type === "ranking") return <RankingResults slide={slide} results={results} />;
  if (slide.type === "points") return <PointsResults slide={slide} results={results} />;
  if (slide.type === "guess") return <GuessResults slide={slide} results={results} />;
  if (slide.type === "pin") return <PinResults slide={slide} source={pictureSource} total={results.total} pins={results.pins} revealed={state.revealed} />;
  if (slide.type === "grid") return <GridResults key={state.index} slide={slide} rows={results.grid ?? []} />;
  if (slide.type === "quiz-text") return <TextQuizResults slide={slide} state={state} />;
  if (slide.type === "choice") return <ChoiceResults key={state.index} slide={slide} counts={results.options} total={results.total}
    showSolution={state.choiceSolutionRevealed} source={optionSource} editOption={editChoiceOption} projector={projector && !print} />;
  if (slide.type === "quiz") {
    const solution = state.revealed ? quizAnswerOptions(slide) : [];
    return <div className="results">
      {slide.options.map((option, i) => {
        const percent = results.total ? Math.round(results.options[i] / results.total * 100) : 0;
        const correct = solution.includes(i);
        return <div className={`result-row ${correct ? "correct" : ""}`} key={i}>
          <span>{correct && <><IconCheck size={18} aria-hidden="true" /><span className="sr-only">Richtig: </span></>} <span>{option}</span></span>
          <strong>{results.options[i]} · {percent} %</strong>
          <div className="result-track" aria-hidden="true"><div style={{ width: `${percent}%` }} /></div>
        </div>;
      })}
      <p className="muted result-total">{results.total} {results.total === 1 ? "Antwort" : "Antworten"}</p>
    </div>;
  }
  if (slide.type === "cloud" && results.words.length > 0) return <WordCloud key={state.index}
    words={results.words} projector={projector} print={print} />;
  if (slide.type === "open" && results.responseVotes) return <ResponseVoteResults results={results.responseVotes} />;
  if (slide.type === "open" && results.texts.length > 0) return <OpenResponseResults key={state.index}
    texts={results.texts} layout={slide.responseLayout} projector={projector && !print} />;
  return <p className="stage-note">Es gibt noch keine freigegebenen Antworten.</p>;
}

export function ComparisonAudienceNote() {
  return <p className="stage-note">Auf dieser Folie werden die Ergebnisse zweier Fragen verglichen.</p>;
}

export function ResultComparison({ comparison, optionSource = imageUrl, print, design }: {
  comparison?: ComparisonResult[]; optionSource?: OptionImageSource; print?: boolean; design?: PresentationDesign;
}) {
  if (!comparison?.length) return <p className="stage-note">Der Vergleich wartet auf Freigabe.</p>;
  return <div className="comparison-results" aria-label="Ergebnisse nebeneinander" role="group">
    {comparison.map((entry) => {
      const { index, slide } = entry;
      const pictureId = slidePictureId(slide);
      const pictureSource = pictureId && entry.results ? optionSource(pictureId) : undefined;
      const accent = slide.presentation?.accent;
      return <section className="comparison-panel" key={index} aria-label={`Folie ${index + 1} · ${slide.title}`}
        style={accent ? presentationSurface(design, accent).style : undefined}>
        <p className="slide-tag"><SlideIcon type={slide.type} /> Folie {index + 1} · {slideDetails[slide.type].label}</p>
        <SlideTitleAndImage slide={slide} as="h3" pictureSource={pictureSource} />
        {entry.results ? <Results state={entry} slide={slide} pictureSource={pictureSource} optionSource={optionSource} print={print} />
          : <p className="stage-note">Gib die Ergebnisse auf der Quellfolie frei.</p>}
      </section>;
    })}
  </div>;
}

function Ending({ state, guest }: { state: LiveState; guest: boolean }) {
  return <section className="live-panel ending" {...presentationSurface(state.design)}><h1>{state.survey ? "Umfrage geschlossen" : "Sitzung beendet"}</h1><p>{state.title}</p>
    {Boolean(state.leaderboard?.length) && <QuizLeaderboard entries={state.leaderboard} heading animate />}
    {guest && <Link to="/join" className="button outline">Einer anderen Sitzung beitreten</Link>}
  </section>;
}

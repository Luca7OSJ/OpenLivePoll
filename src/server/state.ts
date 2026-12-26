import { and, count, countDistinct, desc, eq, inArray, sql } from "drizzle-orm";
import { readFormAnswer } from "../shared/form-fields";
import { adjacentPresentationSlide, answerEntryLimit, audienceSlide, canGroupBySlide, comparisonSource, defaultSettings, isPoll, isQuiz, isTextResponseSlide, normalizeWord, participantLabel, participantNameMode, preferredResultGroupSource, quizPlace, resultGroupSources, resultPolicy, supportsResultGroups, withoutSpeakerNotes, type ComparisonResult, type LiveState, type QuizResult, type ResultGroup, type Slide, type TextQuizAnswerGroup } from "../shared/model";
import { summarizeGrid, summarizeGuess, summarizePins, summarizePoints, summarizeRanking, summarizeScale } from "../shared/poll-results";
import { defaultResponseVoting, rankResponseVotes, type ResponseVotingState } from "../shared/response-voting";
import { db, type Transaction } from "./db";
import { HttpError } from "./http";
import { accepting, answerResetRevision, answerRound, answerTicket, canHandOffSurvey, databaseTime, ended, finishingAnswers, firstUnansweredRequiredQuestion, guestContext, questionsOpen, questionVotingOpen, readParticipant, readRoom, sharesResultsOnDevices, textQuizAutoRevealed, usesSharedDevice, type Access, type Room } from "./rooms";
import { readResponses } from "./response-data";
import { readResponseVotes } from "./response-voting";
import { readSlideReactions } from "./reactions";
import { answers, participants, questions, votes } from "./schema";

export async function currentResults(tx: Transaction, room: Room, slide: Slide, host: boolean, index: number):
  Promise<Pick<LiveState, "results" | "formAnswers" | "moderation" | "textQuizAnswers">> {
  if (slide.type === "form" && !host) return {};
  const summary = summarizeResponses(slide, host, await readResponses(tx, room.id, index, {
    includeWords: slide.type === "cloud", byPublication: slide.type === "open",
  }));
  const phase = room.slideStates[index]?.responseVoting;
  if (slide.type === "open" && phase && (phase === "finished" || ended(room, new Date()))) {
    summary.results.responseVotes = rankResponseVotes((await readResponseVotes(tx, room.id, index))
      .map(({ text, votes }) => ({ text, votes })));
  }
  return summary;
}

export function comparisonEntries(room: Room, index: number) {
  const { slides } = room.content;
  const comparison = slides[index];
  if (comparison?.type !== "compare") return [];
  return comparison.sources.flatMap((id) => {
    const source = comparisonSource(slides, index, id);
    if (!source) return [];
    const stored = source.index === room.slideIndex ? room : room.slideStates[source.index];
    const revealed = stored?.revealed === true;
    const hasSolution = source.slide.type === "pin" || source.slide.type === "guess";
    return [{
      ...source, revealed, visible: !hasSolution || revealed,
      choiceSolutionRevealed: room.slideStates[source.index]?.choiceSolutionRevealed === true,
    }];
  });
}

export async function readComparison(tx: Transaction, room: Room, index: number): Promise<ComparisonResult[]> {
  return Promise.all(comparisonEntries(room, index).map(async ({ slide, index, revealed, visible, choiceSolutionRevealed }) => ({
    index, revealed, slide: audienceSlide(slide, revealed, choiceSolutionRevealed), choiceSolutionRevealed,
    results: visible ? (await currentResults(tx, room, slide, false, index)).results : undefined,
  })));
}

type Responses = Awaited<ReturnType<typeof readResponses>>;

function summarizeResponses(slide: Slide, host: boolean, { rows, entries }: Responses) {
  const response: NonNullable<LiveState["results"]> = { total: 0, options: [], words: [], texts: [] };
  if (slide.type === "form") {
    const formAnswers = rows.flatMap(({ id, body }) => {
      const values = readFormAnswer(slide.fields, body);
      return values ? [{ id, values }] : [];
    });
    response.total = formAnswers.length;
    return { results: response, formAnswers };
  }
  if (slide.type === "choice" || slide.type === "quiz") {
    response.options = slide.options.map(() => 0);
    for (const { choice, selections } of rows) {
      for (const option of selections ?? (choice === null ? [] : [choice])) {
        if (option !== null) response.options[option]++;
      }
    }
    response.total = rows.length;
    return { results: response };
  }
  if (slide.type === "quiz-text") {
    response.total = rows.length;
    response.quizCorrect = rows.filter(({ correct }) => correct).length;
    if (!host) return { results: response };
    const groups = new Map<string, TextQuizAnswerGroup>();
    for (const { id, body, correct } of rows) {
      if (body === null) continue;
      const key = normalizeWord(body);
      const group = groups.get(key);
      if (group) group.count++;
      else groups.set(key, { id, body, count: 1, correct });
    }
    const textQuizAnswers = [...groups.values()].sort((a, b) => b.count - a.count || a.body.localeCompare(b.body, "de"));
    return { results: response, textQuizAnswers };
  }
  if (slide.type === "scale" || slide.type === "ranking" || slide.type === "points" || slide.type === "guess" || slide.type === "grid" || slide.type === "pin") {
    const submissions = rows.flatMap(({ selections }) => selections ? [selections] : []);
    response.total = submissions.length;
    if (slide.type === "scale") response.scales = summarizeScale(slide, submissions);
    if (slide.type === "ranking") response.ranking = summarizeRanking(slide, submissions);
    if (slide.type === "points") response.points = summarizePoints(slide, submissions);
    if (slide.type === "guess") response.guess = summarizeGuess(slide, submissions);
    if (slide.type === "grid") response.grid = summarizeGrid(slide, submissions);
    if (slide.type === "pin") response.pins = summarizePins(slide, submissions);
    return { results: response };
  }
  const texts = [...rows, ...entries].flatMap(({ id, body, status }) => body === null ? [] : [{ id, body, status }]);
  const visible = texts.filter(({ status }) => status === "visible");
  response.total = host ? texts.length : visible.length;
  if (slide.type === "open") response.texts = visible.map(({ body }) => body);
  if (slide.type === "cloud") {
    const words = new Map<string, number>();
    for (const { body } of visible) {
      const key = normalizeWord(body);
      words.set(key, (words.get(key) ?? 0) + 1);
    }
    response.words = Array.from(words, ([text, count]) => ({ text, count }))
      .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "de"));
  }
  return host ? { results: response, moderation: texts } : { results: response };
}

export async function getResultGroups(id: string, owner: string, index: number, sourceIndex: number): Promise<ResultGroup[]> {
  return db.transaction(async (tx) => {
    const room = await readRoom(tx, id, { viewer: "host", owner });
    const slide = room.content.slides[index];
    const source = room.content.slides[sourceIndex];
    if (!supportsResultGroups(slide?.type) || !canGroupBySlide(source) || sourceIndex >= index) {
      throw new HttpError(409, "Wähle eine frühere Abstimmung mit Einfachauswahl.");
    }
    if (room.slideIndex !== index && !ended(room, await databaseTime(tx))) {
      throw new HttpError(409, "Diese Folie wird gerade nicht angezeigt.");
    }

    const sourceAnswers = await tx.select({ participantKey: answers.participantKey, choice: answers.choice, selections: answers.selections })
      .from(answers).where(and(eq(answers.roomId, id), eq(answers.slideIndex, sourceIndex)));
    const optionsByParticipant = new Map(sourceAnswers.map(({ participantKey, choice, selections }) =>
      [participantKey, selections?.[0] ?? choice]));
    const { rows, entries } = await readResponses(tx, id, index, {
      includeWords: slide.type === "cloud", byPublication: slide.type === "open",
    });
    const groups: Responses[] = source.options.map(() => ({ rows: [], entries: [] }));
    const unassigned: Responses = { rows: [], entries: [] };
    const groupsByAnswer = new Map<string, Responses>();
    for (const row of rows) {
      const option = optionsByParticipant.get(row.participantKey);
      const group = (option == null ? undefined : groups[option]) ?? unassigned;
      group.rows.push(row);
      groupsByAnswer.set(row.id, group);
    }
    for (const entry of entries) groupsByAnswer.get(entry.answerId)?.entries.push(entry);

    const result = (option: number | null, label: string, responses: Responses): ResultGroup =>
      ({ option, label, results: summarizeResponses(slide, false, responses).results });
    const labeled = groups.map((group, option) => result(option, source.options[option], group));
    const withoutGroup = result(null, "Ohne Antwort auf die Gruppenfrage", unassigned);
    return withoutGroup.results.total ? [...labeled, withoutGroup] : labeled;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function roomQuestions(tx: Transaction, id: string, includeHidden: boolean, guestKey?: string, slideIndex?: number) {
  const ownVote = guestKey
    ? sql<boolean>`coalesce(bool_or(${votes.participantKey} = ${guestKey}), false)`
    : sql<boolean>`false`;
  return tx.select({
    id: questions.id, body: questions.body, slideIndex: questions.slideIndex, status: questions.status, votes: count(votes.questionId), voted: ownVote,
  }).from(questions).leftJoin(votes, eq(votes.questionId, questions.id))
    .where(and(eq(questions.roomId, id), includeHidden ? undefined : inArray(questions.status, ["visible", "answered"]),
      slideIndex === undefined ? undefined : eq(questions.slideIndex, slideIndex)))
    .groupBy(questions.id).orderBy(desc(count(votes.questionId)), questions.createdAt, questions.id);
}

const earnedPoints = sql<number>`case when ${answers.correct} then coalesce(${answers.speedPoints}, 1) else 0 end`;

async function quizLeaderboard(tx: Transaction, id: string, indices?: number[], earlier: number[] = [], named = true): Promise<QuizResult[]> {
  if (indices?.length === 0) return [];
  const score = sql<number>`coalesce(sum(${earnedPoints}), 0)`.mapWith(Number);
  const previousScore = earlier.length
    ? sql<number>`coalesce(sum(${earnedPoints}) filter (where ${inArray(answers.slideIndex, earlier)}), 0)`.mapWith(Number) : sql<number>`0`.mapWith(Number);
  const results = await tx.select({ number: participants.number, name: participants.name, score, previousScore }).from(participants)
    .leftJoin(answers, and(eq(answers.participantKey, participants.key), eq(answers.roomId, id),
      indices ? inArray(answers.slideIndex, indices) : undefined))
    .where(eq(participants.roomId, id)).groupBy(participants.number, participants.name)
    .having(indices ? sql`count(${answers.id}) > 0` : undefined)
    .orderBy(desc(score), participants.number);
  const scores = results.map(({ score }) => score);
  const previousScores = results.map(({ previousScore }) => previousScore);
  return results.slice(0, 10).map(({ number, name, score, previousScore }) => ({
    number, name: participantLabel({ number, name: named && name || undefined }), score, place: quizPlace(scores, score),
    previous: earlier.length ? { score: previousScore, place: quizPlace(previousScores, previousScore) } : undefined,
  }));
}

export function leaderboardBefore(tx: Transaction, room: Room, index: number, named = true) {
  const { slides } = room.content;
  const quizzesBefore = (end: number) => slides.slice(0, end).flatMap(({ type }, position) => isQuiz(type) ? [position] : []);
  const last = slides.findLastIndex(({ type }, position) => type === "leaderboard" && position < index);
  return quizLeaderboard(tx, room.id, quizzesBefore(index), quizzesBefore(Math.max(0, last)), named);
}

export async function getState(id: string, access: Access, requestedSlide?: number): Promise<LiveState> {
  return db.transaction(async (tx) => {
    const room = await readRoom(tx, id, access);
    const now = await databaseTime(tx);
    const finished = ended(room, now);
    const host = access.viewer === "host";
    const moderator = access.viewer === "moderator";
    const screen = access.viewer === "screen";
    const survey = room.content.settings?.pace === "survey";
    const surveyGuest = survey && access.viewer === "guest";
    const surveySlides = surveyGuest ? room.content.slides.flatMap((slide, i) => slide.presentation?.skip ? [] : [i]) : undefined;
    const requiredIndex = surveyGuest && !finished ? await firstUnansweredRequiredQuestion(tx, room, access.key) : undefined;
    const requestedPosition = surveySlides && requestedSlide !== undefined ? Math.max(0, surveySlides.indexOf(requestedSlide)) : 0;
    const position = surveySlides && requiredIndex !== undefined ? Math.min(requestedPosition, surveySlides.indexOf(requiredIndex)) : requestedPosition;
    const historical = finished && host && requestedSlide !== undefined;
    const index = surveySlides ? surveySlides[position] ?? -1
      : historical ? Math.min(requestedSlide, room.content.slides.length - 1) : room.slideIndex;
    let surveyParticipant: LiveState["surveyParticipant"];
    if (surveyGuest && !finished && usesSharedDevice(room)) {
      const { handoffId } = await readParticipant(tx, id, access.key);
      surveyParticipant = {
        context: guestContext(access.key),
        handedOff: handoffId ? true : undefined,
        canHandOff: !handoffId && await canHandOffSurvey(tx, room, access.key, index, requiredIndex) ? true : undefined,
      };
    }
    const slide = room.content.slides[index];
    const answerLimit = answerEntryLimit(slide);
    const followupCloud = slide?.type === "cloud" && answerLimit > 1;
    const guestAnswers = access.viewer === "guest" && slide ? await tx.select({
      correct: answers.correct, points: earnedPoints.mapWith(Number), selections: answers.selections, body: followupCloud ? answers.body : sql<null>`null`,
    }).from(answers)
      .where(and(eq(answers.roomId, id), eq(answers.slideIndex, index), eq(answers.participantKey, access.key)))
      .limit(answerLimit) : [];
    const submitted = guestAnswers[0];
    const [ownX, ownY] = slide?.type === "pin" ? submitted?.selections ?? [] : [];
    const policy = resultPolicy(slide, (room.content.settings ?? defaultSettings).results);
    const separateSlide = surveyGuest && index !== room.slideIndex;
    const revealed = (separateSlide ? room.slideStates[index]?.revealed === true
      : room.revealed || textQuizAutoRevealed(room, slide, now)) && policy !== "private";
    const revealToGuest = !surveyGuest || Boolean(submitted);
    const showDeviceResults = access.viewer === "guest" && !finished && Boolean(submitted) && sharesResultsOnDevices(room, index);
    const showInstructions = !finished && (host || screen) && room.showInstructions;
    const hideScreenCode = screen && room.slideIndex >= 0 && !showInstructions && slide?.type !== "instructions"
      && (!room.showJoinCode || slide?.presentation?.joinCode === false);
    const choiceSolutionRevealed = revealToGuest && slide?.type === "choice" && room.slideStates[index]?.choiceSolutionRevealed === true;
    const showResults = slide && isPoll(slide.type) && (host || (screen && revealed) || showDeviceResults);
    const quiz = room.content.slides.some(({ type }, i) => isQuiz(type) && (i === room.slideIndex || room.slideStates[i]));
    const leaderboard = !moderator && slide?.type === "leaderboard" && (!finished || historical)
      ? await leaderboardBefore(tx, room, index)
      : finished && quiz && (host || screen) ? await quizLeaderboard(tx, id) : undefined;
    const extra = showResults ? await currentResults(tx, room, slide, host, index) : {};
    const comparison = slide?.type === "compare" && (host || (screen && revealed)) ? await readComparison(tx, room, index) : undefined;
    const reactionOptions = slide && !moderator && (!finished || historical) ? room.content.settings?.reactions : undefined;
    const reactionState = reactionOptions?.length ? await readSlideReactions(tx, id, index, access) : {};
    const showResponseProgress = slide && !finished && isPoll(slide.type)
      && (host || (screen && slide.type !== "form" && policy !== "private"));
    const respondents = tx.select({ total: countDistinct(answers.participantKey) }).from(answers)
      .where(and(eq(answers.roomId, id), eq(answers.slideIndex, index)));
    const [attendance] = host || screen ? await tx.select({
      participants: count(),
      respondents: showResponseProgress ? sql<number>`(${respondents})`.mapWith(Number) : sql<null>`null`,
    }).from(participants).where(eq(participants.roomId, id)) : [];
    const nameMode = finished || moderator ? undefined : participantNameMode(room.content);
    const [self] = nameMode && access.viewer === "guest" ? await tx.select({ number: participants.number, name: participants.name })
      .from(participants).where(and(eq(participants.roomId, id), eq(participants.key, access.key))) : [];
    const showsPlayers = host ? nameMode !== undefined : screen && (slide?.type === "quiz-lobby"
      || (nameMode !== undefined && !slide && !survey && room.content.slides.some(({ type }) => isQuiz(type))));
    const everyone = showsPlayers && !finished ? (await tx.select({ number: participants.number, name: participants.name }).from(participants)
      .where(eq(participants.roomId, id)).orderBy(participants.number)).map(({ number, name }) => ({ number, name: name ?? undefined })) : undefined;
    const allQuestions = (await roomQuestions(tx, id, host || moderator, access.viewer === "guest" ? access.key : undefined))
      .filter(({ slideIndex }) => requiredIndex === undefined || slideIndex === null || slideIndex <= requiredIndex)
      .map(({ slideIndex, ...question }) => ({
        ...question,
        slideTitle: slideIndex === null ? undefined : room.content.slides[slideIndex]?.title,
      }));
    const spotlight = finished ? null : allQuestions.find(({ id, status }) => id === room.spotlightId && status === "visible")
      ?? (slide?.type === "qa" ? allQuestions.find(({ status }) => status === "visible") : undefined) ?? null;
    const open = questionsOpen(room, now, surveyGuest ? index : room.slideIndex);
    const acceptsAnswers = !moderator && accepting(room, slide, now, surveyGuest ? index : room.slideIndex);
    const liveGuest = access.viewer === "guest" && !survey && !finished;
    const canFinish = liveGuest && acceptsAnswers && guestAnswers.length < answerLimit && !isQuiz(slide?.type);
    const openPrevious = liveGuest ? finishingAnswers(room, now) : [];
    const votingPhase = slide?.type === "open" && !moderator && policy !== "private" ? room.slideStates[index]?.responseVoting : undefined;
    const responseVoting: ResponseVotingState | undefined = votingPhase && slide?.type === "open" ? {
      phase: finished ? "finished" : votingPhase,
      rules: slide.responseVoting ?? defaultResponseVoting,
      candidates: liveGuest && votingPhase === "voting"
        ? (await readResponseVotes(tx, id, index, access.key)).map(({ id, text, selected, own }) => ({ id, text, selected, own }))
        : undefined,
    } : undefined;
    const responseVoteResults = liveGuest && votingPhase === "finished" && revealed
      ? rankResponseVotes((await readResponseVotes(tx, id, index)).map(({ text, votes }) => ({ text, votes }))) : undefined;
    return {
      title: room.content.title,
      design: moderator ? undefined : room.content.settings?.design,
      code: finished || moderator || hideScreenCode ? null : room.code,
      phase: finished ? "ended" : slide ? "slide" : "lobby",
      slide: moderator || !slide || (surveyGuest && finished) ? null
        : host ? withoutSpeakerNotes(slide) : audienceSlide(slide, showDeviceResults || (revealed && revealToGuest), choiceSolutionRevealed, access.viewer === "guest" && !survey),
      speakerNotes: host ? slide?.speakerNotes : undefined,
      index: moderator ? -1 : index,
      slideCount: moderator ? 0 : (surveySlides?.length ?? room.content.slides.length),
      survey: survey || undefined,
      surveyNavigation: surveySlides && !finished ? {
        position: position + 1, total: surveySlides.length, previous: surveySlides[position - 1], next: surveySlides[position + 1],
        needsAnswer: requiredIndex === index ? true : undefined,
      } : undefined,
      surveyParticipant,
      acceptsAnswers,
      answerRound: access.viewer === "guest" && slide ? answerRound(room, index) : undefined,
      answerTicket: canFinish ? answerTicket(room, index, access.key, guestAnswers.length) : undefined,
      finishingAnswers: openPrevious.length ? openPrevious : undefined,
      answerResetRevision: host && !finished ? answerResetRevision(room) : undefined,
      responseVoting,
      responseVoteResults,
      revealed: !moderator && (historical || showDeviceResults || (revealed && revealToGuest)),
      choiceSolutionRevealed: !moderator && choiceSolutionRevealed ? true : undefined,
      resultsPrivate: (host || screen) && policy === "private",
      deadline: moderator ? null : (separateSlide ? room.slideStates[index]?.deadline : room.deadline?.toISOString()) ?? null,
      serverTime: now.toISOString(),
      submitted: Boolean(submitted),
      openAnswerCount: access.viewer === "guest" && slide?.type === "open" ? guestAnswers.length : undefined,
      ownCloudWords: access.viewer === "guest" && followupCloud ? guestAnswers.flatMap(({ body }) => body === null ? [] : [body]) : undefined,
      answerCorrect: revealed && isQuiz(slide?.type) ? submitted?.correct : undefined,
      answerPoints: revealed && isQuiz(slide?.type) ? submitted?.points : undefined,
      ownPin: typeof ownX === "number" && typeof ownY === "number" ? { x: ownX, y: ownY } : undefined,
      participantCount: attendance?.participants,
      participant: self && nameMode ? { mode: nameMode, number: self.number, name: self.name ?? undefined } : undefined,
      participants: everyone,
      respondentCount: attendance?.respondents ?? undefined,
      ...extra,
      textFilterActive: host && isTextResponseSlide(slide) && !!room.content.settings?.textFilter?.length || undefined,
      comparison,
      ...reactionState,
      reactionOptions: access.viewer === "guest" && reactionOptions?.length ? reactionOptions : undefined,
      leaderboard,
      quizMusic: screen && !finished ? room.content.settings?.quizMusic : undefined,
      questions: screen ? [] : allQuestions,
      questionsOpen: open,
      questionVotingOpen: questionVotingOpen(room, now, surveyGuest ? index : room.slideIndex),
      questionsPaused: host ? room.questionsPaused : undefined,
      questionsConfigured: host ? (room.content.settings ?? defaultSettings).questions !== "off" : undefined,
      showJoinCode: host ? room.showJoinCode : undefined,
      showInstructions: showInstructions || undefined,
      moderateQuestions: !screen ? (room.content.settings ?? defaultSettings).moderateQuestions : undefined,
      spotlight,
      automaticSpotlight: slide?.type === "qa",
      moderatorLinked: host ? Boolean(room.moderatorDigest) : undefined,
      slideList: host ? room.content.slides.map(({ title, type, presentation }) => ({ title, type, skipped: presentation?.skip || undefined })) : undefined,
      resultGroupSources: host && supportsResultGroups(slide?.type) ? resultGroupSources(room.content.slides, index) : undefined,
      resultGroupPreset: host && supportsResultGroups(slide?.type) ? preferredResultGroupSource(room.content.slides, index) : undefined,
      canGoPrevious: (host || screen) && !finished ? adjacentPresentationSlide(room.content.slides, index, -1) !== undefined : undefined,
      canGoNext: (host || screen) && !finished ? adjacentPresentationSlide(room.content.slides, index, 1) !== undefined : undefined,
      deckId: host ? room.deckId : undefined,
      historical,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

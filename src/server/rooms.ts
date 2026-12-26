import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, count, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { z } from "zod";
import { adjacentPresentationSlide, choiceResultSettingsSchema, deckSchema, defaultSettings, isPoll, isQuiz, isRequiredSurveyQuestion, maxDeckSlides, openingSeconds, openResponseLayouts, resultPolicy, showsResults, supportsDeviceResults, surveyContextHeader, type FinishingAnswer, type Slide, type SlideState, type Viewer } from "../shared/model";
import { config } from "./config";
import { db, type Executor, type Transaction } from "./db";
import { HttpError, hostId } from "./http";
import { notify } from "./events";
import { answers, decks, participants, rooms, session, verification } from "./schema";

const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const duration = 12 * 60 * 60 * 1000;
const day = 24 * 60 * 60 * 1000;
const guestCookie = "live_participant";
const surveyGuestCookie = "survey_participant";
const sharedDeviceCookie = "survey_device";
const legacySurveyContextHeader = "X-OpenMeter-Participant";
const surveyCookieLifetime = 365 * day;
const tokenPattern = /^[a-f0-9]{64}$/;
const finishAnswerMs = 45_000;
export const answerTicketSchema = z.string().regex(tokenPattern);
export const roomCodeSchema = z.string().trim().toUpperCase().regex(/^[2-9A-HJ-NP-Z]{6}$/);

export type Room = typeof rooms.$inferSelect;
export type Access = { viewer: "guest"; key: string; context?: string } | { viewer: "host" | "screen"; owner: string } | { viewer: "moderator"; digest: string };
export type ModerationAccess = Extract<Access, { viewer: "moderator" | "host" | "screen" }>;

export async function databaseTime(executor: Executor) {
  const result = await executor.execute<{ now: string }>(sql`SELECT clock_timestamp() AS now`);
  return new Date(result.rows[0].now);
}

export async function createRoom(deckId: string, ownerId: string, { expectedUpdatedAt, startAt }: {
  expectedUpdatedAt?: string; startAt?: number;
}) {
  return db.transaction(async (tx) => {
    const [deck] = await tx.select().from(decks).where(and(eq(decks.id, deckId), eq(decks.ownerId, ownerId))).for("update");
    if (!deck) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
    const now = await databaseTime(tx);
    await tx.update(rooms).set({ endedAt: rooms.expiresAt, code: null, spotlightId: null, moderatorDigest: null })
      .where(and(eq(rooms.deckId, deckId), isNull(rooms.endedAt), lte(rooms.expiresAt, now)));
    const [active] = await tx.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.deckId, deckId), isNull(rooms.endedAt)));
    if (active) return active;
    if (expectedUpdatedAt && deck.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw new HttpError(412, "Die Präsentation wurde zwischenzeitlich geändert. Öffne den Editor erneut, bevor du präsentierst.");
    }
    const parsed = deckSchema.safeParse(deck.content);
    if (!parsed.success) throw new HttpError(409, "Vervollständige die Präsentation im Editor, bevor du eine Sitzung startest.");
    if (startAt !== undefined && (!parsed.data.slides[startAt] || parsed.data.settings?.pace === "survey")) {
      throw new HttpError(409, "Die gewählte Startfolie ist für diese Präsentation nicht verfügbar.");
    }
    const first = startAt === undefined ? undefined : visitSlide(parsed.data, startAt, now);
    const expiresAt = parsed.data.settings?.pace === "survey" ? null : new Date(now.getTime() + duration);
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
      const [room] = await tx.insert(rooms).values({
        code, ownerId, deckId, content: parsed.data, startedAt: now, expiresAt,
        ...(first && startAt !== undefined && {
          slideIndex: startAt, closed: first.closed, revealed: first.revealed,
          deadline: first.deadline ? new Date(first.deadline) : null, slideStates: { [startAt]: first },
        }),
      })
        .onConflictDoNothing({ target: rooms.code }).returning({ id: rooms.id });
      if (room) return room;
    }
    throw new HttpError(503, "Ein Raumcode konnte gerade nicht erstellt werden.");
  });
}

function participantKey(roomId: string, token: string) {
  return createHash("sha256").update(roomId).update(token).digest("hex");
}

function readGuestToken(req: Request, name: string) {
  const cookie = req.cookies[name];
  if (typeof cookie === "string" && tokenPattern.test(cookie)) return cookie;
}

function participantToken(req: Request) {
  return readGuestToken(req, sharedDeviceCookie) ?? readGuestToken(req, surveyGuestCookie) ?? readGuestToken(req, guestCookie);
}

function setParticipantCookie(res: Response, name: string, token: string, survey?: boolean, room?: string) {
  res.cookie(name, token, {
    httpOnly: true, secure: config.secureCookies, sameSite: "lax", maxAge: survey ? surveyCookieLifetime : duration,
    path: room ? `/api/live/${room}` : "/api/live",
  });
}

export function usesSharedDevice(room: Room) {
  return room.content.settings?.pace === "survey" && room.content.settings.sharedDevice === true;
}

export function guestContext(key: string) {
  return createHmac("sha256", config.BETTER_AUTH_SECRET).update(`survey-context:v1\0${key}`).digest("hex");
}

async function addParticipant(tx: Transaction, roomId: string, key: string) {
  const [{ total }] = await tx.select({ total: count() }).from(participants).where(eq(participants.roomId, roomId));
  if (total >= 150) throw new HttpError(409, "Dieser Raum ist voll.");
  await tx.insert(participants).values({ roomId, key, number: total + 1 });
}

export async function readParticipant(executor: Executor, room: string, key: string) {
  const [participant] = await executor.select({ handoffId: participants.handoffId, name: participants.name }).from(participants)
    .where(and(eq(participants.roomId, room), eq(participants.key, key)));
  if (!participant) throw new HttpError(403, "Tritt dieser Sitzung mit ihrem Raumcode bei.");
  return participant;
}

export async function canHandOffSurvey(executor: Executor, room: Room, key: string, index: number, required?: number) {
  const last = adjacentPresentationSlide(room.content.slides, room.content.slides.length, -1);
  if (index !== last || required !== undefined) return false;
  const [answer] = await executor.select({ id: answers.id }).from(answers).where(and(
    eq(answers.roomId, room.id), eq(answers.participantKey, key),
  )).limit(1);
  return Boolean(answer);
}

function readSurveyContext(req: Request) {
  return req.get(surveyContextHeader) ?? req.get(legacySurveyContextHeader);
}

export async function handOffSurvey(id: string, req: Request, res: Response) {
  const { index, requestId } = z.object({ index: z.number().int().min(0), requestId: z.uuid() }).parse(req.body);
  const token = participantToken(req);
  if (!token) throw new HttpError(401, "Öffne zuerst die Umfrage.");
  const key = participantKey(id, token);
  if (readSurveyContext(req) !== guestContext(key)) {
    throw new HttpError(409, "Die Teilnahme hat sich geändert. Lade die Umfrage neu.");
  }
  const nextToken = createHmac("sha256", config.BETTER_AUTH_SECRET)
    .update(`survey-handoff:v1\0${id}\0${token}\0${requestId}`).digest("hex");
  await db.transaction(async (tx) => {
    const [room] = await tx.select().from(rooms).where(eq(rooms.id, id)).for("update");
    if (!room || ended(room, await databaseTime(tx))) throw new HttpError(404, "Diese Umfrage ist geschlossen oder nicht verfügbar.");
    if (!usesSharedDevice(room)) throw new HttpError(409, "Diese Umfrage erlaubt keine weiteren Teilnahmen auf diesem Gerät.");
    const nextKey = participantKey(id, nextToken);
    const { handoffId } = await readParticipant(tx, id, key);
    if (handoffId === requestId && !(await readParticipant(tx, id, nextKey)).handoffId) return;
    if (handoffId) throw new HttpError(409, "Diese Teilnahme wurde bereits weitergegeben.");
    const required = await firstUnansweredRequiredQuestion(tx, room, key);
    if (!await canHandOffSurvey(tx, room, key, index, required)) {
      throw new HttpError(409, "Schließe zuerst deinen Durchlauf ab und sende mindestens eine Antwort.");
    }
    await addParticipant(tx, id, nextKey);
    await tx.update(participants).set({ handoffId: requestId })
      .where(and(eq(participants.roomId, id), eq(participants.key, key)));
  });
  setParticipantCookie(res, sharedDeviceCookie, nextToken, true, id);
  const initialToken = readGuestToken(req, surveyGuestCookie);
  if (initialToken) setParticipantCookie(res, surveyGuestCookie, initialToken, true);
  notify(id);
  res.sendStatus(204);
}

const joinRequest = z.union([z.object({ code: roomCodeSchema }), z.object({ survey: z.uuid() })]);

export async function joinRoom(req: Request, res: Response) {
  const invitation = joinRequest.parse(req.params.room ? { survey: req.params.room } : req.body);
  const byLink = "survey" in invitation;
  const joined = await db.transaction(async (tx) => {
    const [room] = await tx.select().from(rooms)
      .where(byLink ? eq(rooms.id, invitation.survey) : eq(rooms.code, invitation.code)).for("update");
    const survey = room?.content.settings?.pace === "survey";
    if (!room || (byLink && !survey) || ended(room, await databaseTime(tx))) {
      throw new HttpError(404, byLink ? "Diese Umfrage ist geschlossen oder nicht verfügbar." : "Dieser Raumcode ist ungültig oder abgelaufen.");
    }
    const scoped = usesSharedDevice(room) && Boolean(readGuestToken(req, sharedDeviceCookie));
    const token = participantToken(req) ?? randomBytes(32).toString("hex");
    const name = scoped ? sharedDeviceCookie : survey ? surveyGuestCookie : guestCookie;
    const key = participantKey(room.id, token);
    const [existing] = await tx.select().from(participants).where(and(eq(participants.roomId, room.id), eq(participants.key, key)));
    if (existing) return { id: room.id, survey, token, name, scoped, created: false };
    await addParticipant(tx, room.id, key);
    return { id: room.id, survey, token, name, scoped, created: true };
  });
  setParticipantCookie(res, joined.name, joined.token, joined.survey, joined.scoped ? joined.id : undefined);
  if (joined.created) notify(joined.id, "hosts");
  res.json({ id: joined.id });
}

export function guestAccess(req: Request, roomId: string): Extract<Access, { viewer: "guest" }> {
  const cookie = participantToken(req);
  if (!cookie) throw new HttpError(401, "Tritt der Sitzung mit einem Raumcode bei.");
  return { viewer: "guest", key: participantKey(roomId, cookie), context: readSurveyContext(req) };
}

export async function accessFor(req: Request, roomId: string, viewer: Viewer): Promise<Access> {
  if (viewer === "guest") return guestAccess(req, roomId);
  if (viewer === "moderator") {
    const cookie = req.cookies.live_moderator;
    if (typeof cookie !== "string" || !tokenPattern.test(cookie)) throw new HttpError(401, "Öffne den Moderationslink, um Fragen zu bearbeiten.");
    return { viewer, digest: participantKey(roomId, cookie) };
  }
  return { viewer, owner: await hostId(req) };
}

export async function readRoom(executor: Executor, id: string, access: Access) {
  const [room] = await executor.select().from(rooms).where(eq(rooms.id, id));
  return authorizeRoom(executor, room, access);
}

async function authorizeRoom(executor: Executor, room: Room | undefined, access: Access, writing = false) {
  if (!room || ("owner" in access && room.ownerId !== access.owner)) {
    throw new HttpError(404, "Die Sitzung wurde nicht gefunden.");
  }
  if (access.viewer === "moderator" && (!room.moderatorDigest || !timingSafeEqual(
    Buffer.from(room.moderatorDigest, "hex"), Buffer.from(access.digest, "hex"),
  ) || ended(room, await databaseTime(executor)))) {
    throw new HttpError(403, "Dieser Moderationslink ist ungültig oder abgelaufen.");
  }
  if (access.viewer === "guest") {
    const participant = await readParticipant(executor, room.id, access.key);
    if (writing && usesSharedDevice(room) && (participant.handoffId || access.context !== guestContext(access.key))) {
      throw new HttpError(409, "Die Teilnahme hat sich geändert. Lade die Umfrage neu.");
    }
  }
  return room;
}

export function ended(room: Room, now: Date) {
  return room.endedAt !== null || (room.expiresAt !== null && room.expiresAt <= now);
}

export function surveySlide(room: Room, index: number) {
  const slide = room.content.slides[index];
  return room.content.settings?.pace === "survey" && slide && !slide.presentation?.skip ? slide : undefined;
}

export function participantSlideIndex(room: Room, requested?: number) {
  if (room.content.settings?.pace !== "survey") return room.slideIndex;
  const index = requested ?? adjacentPresentationSlide(room.content.slides, -1, 1);
  if (index === undefined || !surveySlide(room, index)) throw new HttpError(409, "Diese Folie ist in der Umfrage nicht verfügbar.");
  return index;
}

export async function firstUnansweredRequiredQuestion(executor: Executor, room: Room, guest: string, before = room.content.slides.length) {
  if (room.content.settings?.pace !== "survey") return;
  const required = room.content.slides.slice(0, before).flatMap((slide, index) => isRequiredSurveyQuestion(slide) ? [index] : []);
  if (!required.length) return;
  const rows = await executor.selectDistinct({ index: answers.slideIndex }).from(answers).where(and(
    eq(answers.roomId, room.id), eq(answers.participantKey, guest), inArray(answers.slideIndex, required),
  ));
  const answered = new Set(rows.map(({ index }) => index));
  return required.find((index) => !answered.has(index));
}

export async function requireEarlierSurveyAnswers(executor: Executor, room: Room, guest: string, index: number) {
  if (index > 0 && await firstUnansweredRequiredQuestion(executor, room, guest, index) !== undefined) {
    throw new HttpError(409, "Beantworte zuerst die Pflichtfrage auf einer vorherigen Folie.");
  }
}

export function accepting(room: Room, slide: Slide | undefined, now: Date, index = room.slideIndex) {
  const state = index === room.slideIndex ? room : room.slideStates[index];
  const deadline = state?.deadline ? new Date(state.deadline) : null;
  return Boolean(slide && isPoll(slide.type) && (!isQuiz(slide.type) || deadline) && !state?.closed && !ended(room, now) && (!deadline || deadline > now));
}

export function sharesResultsOnDevices(room: Room, index: number) {
  const { settings, slides } = room.content;
  const slide = slides[index];
  if (!settings?.resultsOnDevices || !supportsDeviceResults(slide?.type) || room.slideStates[index]?.responseVoting) return false;
  const policy = resultPolicy(slide, settings.results);
  if (policy === "private") return false;
  if (index === room.slideIndex) return room.revealed;
  return settings.pace === "survey" && (room.slideStates[index]?.revealed ?? policy === "live");
}

export function answerRound(room: Room, index: number) {
  return room.slideStates[index]?.answerRound ?? 0;
}

function answerVisit(room: Room, index: number) {
  return room.slideStates[index]?.answerVisit ?? 0;
}

export function answerTicket(room: Room, index: number, guest: string, entry = 0) {
  const visit = answerVisit(room, index);
  const ticket = createHmac("sha256", config.BETTER_AUTH_SECRET)
    .update(`finish-answer:v1\0${room.id}\0${guest}\0${index}\0${answerRound(room, index)}\0${visit}`);
  if (entry > 0) ticket.update(`\0${entry}`);
  return { token: ticket.digest("hex"), visit };
}

function finishWindow(room: Room, index: number, now: Date) {
  const until = room.slideStates[index]?.finishUntil;
  return index !== room.slideIndex && until && new Date(until) > now ? until : undefined;
}

export function finishingAnswers(room: Room, now: Date): FinishingAnswer[] {
  return Object.keys(room.slideStates).flatMap((key) => {
    const index = Number(key);
    const until = finishWindow(room, index, now);
    return until ? [{ index, until, round: answerRound(room, index), visit: answerVisit(room, index) }] : [];
  });
}

export function canFinishAnswer(room: Room, index: number, now: Date, guest: string, token?: string, entry = 0) {
  if (!token || room.content.settings?.pace === "survey" || !finishWindow(room, index, now)) return false;
  if (!accepting(room, room.content.slides[index], now, index)) return false;
  return timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(answerTicket(room, index, guest, entry).token, "hex"));
}

export function answerResetRevision(room: Room) {
  return Math.max(0, ...Object.values(room.slideStates).map((slide) => slide.answerRound ?? 0));
}

export function textQuizAutoRevealed(room: Room, slide: Slide | undefined, now: Date) {
  return Boolean(slide?.type === "quiz-text" && slide.autoReveal && !room.closed && room.deadline && room.deadline <= now);
}

export async function lockedRoom(tx: Transaction, id: string, access: Access, lock: "update" | "share") {
  const [room] = await tx.select().from(rooms).where(eq(rooms.id, id)).for(lock);
  const authorized = await authorizeRoom(tx, room, access, true);
  return { room: authorized, now: await databaseTime(tx) };
}

const controlSchema = z.object({
  action: z.enum(["next", "previous", "jump", "close", "open", "reveal", "hide", "show-choice-solution", "hide-choice-solution",
    "start-quiz", "start-response-voting", "finish-response-voting", "timer", "cancel-timer", "pause-questions", "resume-questions",
    "toggle-join-code", "show-instructions", "hide-instructions", "set-response-layout", "set-choice-results", "end"]),
  index: z.number().int().min(-1).max(maxDeckSlides - 1),
  target: z.number().int().min(0).max(maxDeckSlides - 1).optional(),
  seconds: z.number().int().min(10).max(120).optional(),
  responseLayout: z.enum(openResponseLayouts).optional(),
  choiceResults: choiceResultSettingsSchema.optional(),
});

function currentSlideState(room: Room): SlideState {
  return {
    ...room.slideStates[room.slideIndex],
    closed: room.closed,
    revealed: room.revealed,
    deadline: room.deadline?.toISOString() ?? null,
  };
}

function visitSlide(content: Room["content"], index: number, now: Date, stored?: SlideState): SlideState {
  const slide = content.slides[index];
  const visit = stored?.answerVisit ?? 0;
  const timed = (visit === 0 || isQuiz(slide.type)) && !stored?.closed ? openingSeconds(slide, content.settings?.pace) : undefined;
  const liveResults = showsResults(slide.type) && !isQuiz(slide.type)
    && resultPolicy(slide, (content.settings ?? defaultSettings).results) === "live";
  const state: SlideState = {
    ...stored, closed: stored?.closed ?? false, revealed: stored?.revealed ?? liveResults,
    deadline: stored?.deadline ?? (timed ? new Date(now.getTime() + timed * 1000).toISOString() : null),
    answerVisit: visit + 1,
  };
  delete state.finishUntil;
  return state;
}

function storeChoiceSolution(room: Room, visible: boolean) {
  return { ...room.slideStates, [room.slideIndex]: { ...currentSlideState(room), choiceSolutionRevealed: visible } };
}

export function questionVotingOpen(room: Room, now: Date, index = room.slideIndex) {
  const mode = (room.content.settings ?? defaultSettings).questions;
  return !ended(room, now) && (mode === "always" || (mode === "slides" && room.content.slides[index]?.type === "qa"));
}

export function questionsOpen(room: Room, now: Date, index = room.slideIndex) {
  return !room.questionsPaused && questionVotingOpen(room, now, index);
}

export async function moderationLink(id: string, owner: string, create: boolean) {
  const token = create ? randomBytes(32).toString("hex") : null;
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    if (ended(room, now)) throw new HttpError(409, "Die Sitzung ist beendet.");
    await tx.update(rooms).set({ moderatorDigest: token ? participantKey(id, token) : null }).where(eq(rooms.id, id));
  });
  notify(id, "host");
  return token;
}

export async function redeemModeration(id: string, req: Request, res: Response) {
  const { token } = z.object({ token: z.string().regex(tokenPattern) }).parse(req.body);
  const room = await readRoom(db, id, { viewer: "moderator", digest: participantKey(id, token) });
  res.cookie("live_moderator", token, { httpOnly: true, secure: config.secureCookies, sameSite: "strict",
    maxAge: room.expiresAt === null ? surveyCookieLifetime : Math.max(0, room.expiresAt.getTime() - Date.now()), path: `/api/live/${id}` });
  res.sendStatus(204);
}

export async function controlRoom(id: string, owner: string, input: unknown) {
  const { action, index, target, seconds, responseLayout, choiceResults } = controlSchema.parse(input);
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    if (action === "end" && ended(room, now)) return;
    if (ended(room, now) || room.slideIndex !== index) throw new HttpError(409, "Die Sitzung hat sich geändert. Aktualisiere die Ansicht.");
    const change: Partial<Room> = {};
    if (action === "end") {
      Object.assign(change, { endedAt: now, code: null, closed: true, spotlightId: null, moderatorDigest: null, showInstructions: false,
        revealed: room.revealed || textQuizAutoRevealed(room, room.content.slides[index], now) });
    } else if (action === "next" || action === "previous" || action === "jump") {
      const next = action === "jump" ? target : adjacentPresentationSlide(room.content.slides, index, action === "next" ? 1 : -1);
      if (next === undefined || !room.content.slides[next]) throw new HttpError(409, "Diese Folie ist nicht verfügbar.");
      if (next === index) return;
      const current = currentSlideState(room);
      const departing = room.content.slides[index];
      if (room.content.settings?.pace !== "survey" && accepting(room, departing, now) && !isQuiz(departing?.type)) {
        const until = Math.min(now.getTime() + finishAnswerMs, room.deadline?.getTime() ?? Infinity, room.expiresAt?.getTime() ?? Infinity);
        current.finishUntil = new Date(until).toISOString();
      } else {
        delete current.finishUntil;
      }
      const nextState = visitSlide(room.content, next, now, room.slideStates[next]);
      Object.assign(change, {
        slideIndex: next,
        closed: nextState.closed,
        revealed: nextState.revealed,
        deadline: nextState.deadline ? new Date(nextState.deadline) : null,
        slideStates: { ...room.slideStates, ...(index >= 0 && { [index]: current }), [next]: nextState },
        spotlightId: null,
        showInstructions: false,
      });
    } else if (action === "pause-questions" || action === "resume-questions") {
      change.questionsPaused = action === "pause-questions";
    } else if (action === "toggle-join-code") {
      change.showJoinCode = !room.showJoinCode;
    } else if (action === "show-instructions" || action === "hide-instructions") {
      if (index < 0 || room.content.slides[index]?.type === "instructions") {
        throw new HttpError(409, "Die Teilnahmehinweise werden bereits angezeigt.");
      }
      change.showInstructions = action === "show-instructions";
    } else if (action === "set-choice-results") {
      const slide = room.content.slides[index];
      if (slide?.type !== "choice") throw new HttpError(409, "Diese Folie hat kein Abstimmungsdiagramm.");
      if (!choiceResults || !Object.keys(choiceResults).length) throw new HttpError(400, "Wähle eine Darstellung für die Abstimmung.");
      const slides = [...room.content.slides];
      slides[index] = { ...slide, ...choiceResults };
      change.content = { ...room.content, slides };
    } else if (action === "set-response-layout") {
      const slide = room.content.slides[index];
      if (slide?.type !== "open" || !responseLayout || room.slideStates[index]?.responseVoting) {
        throw new HttpError(409, "Die Darstellung kann auf dieser Folie gerade nicht geändert werden.");
      }
      const slides = [...room.content.slides];
      slides[index] = { ...slide, responseLayout };
      change.content = { ...room.content, slides };
    } else if (action === "start-response-voting" || action === "finish-response-voting") {
      const slide = room.content.slides[index];
      if (slide?.type !== "open" || room.content.settings?.pace === "survey" || slide.presentation?.results === "private") {
        throw new HttpError(409, "Nur öffentliche Freitextfragen erlauben eine Abstimmung über Beiträge.");
      }
      const phase = action === "start-response-voting" ? "voting" : "finished";
      const current = currentSlideState(room);
      if (current.responseVoting === phase) return;
      if (phase === "finished" && !current.responseVoting) throw new HttpError(409, "Starte zuerst die Abstimmung über Beiträge.");
      if (phase === "voting") {
        const [visible] = await tx.select({ id: answers.id }).from(answers)
          .where(and(eq(answers.roomId, id), eq(answers.slideIndex, index), eq(answers.status, "visible"), isNotNull(answers.body))).limit(1);
        if (!visible) throw new HttpError(409, "Gib zuerst mindestens einen Beitrag frei.");
      }
      Object.assign(change, {
        closed: true, revealed: true, deadline: null,
        slideStates: { ...room.slideStates, [index]: { ...current, responseVoting: phase } },
      });
    } else if (action === "reveal" || action === "hide") {
      const slide = room.content.slides[index];
      if (!slide || !showsResults(slide.type)) throw new HttpError(409, "Diese Folie hat keine Ergebnisse.");
      if (resultPolicy(slide, (room.content.settings ?? defaultSettings).results) === "private") {
        throw new HttpError(409, "Die Ergebnisse dieser Folie sind nur für den Host verfügbar.");
      }
      change.revealed = action === "reveal";
      if (action === "reveal" && isQuiz(slide.type)) {
        if (!room.deadline) throw new HttpError(409, "Starte zuerst die Quizfrage.");
        change.closed = true;
      }
      if (action === "hide" && textQuizAutoRevealed(room, slide, now)) change.closed = true;
      if (action === "reveal" && slide.type === "guess") change.closed = true;
    } else {
      const slide = room.content.slides[index];
      if (!isPoll(slide?.type)) throw new HttpError(409, "Diese Folie nimmt keine Antworten an.");
      if (action === "show-choice-solution" || action === "hide-choice-solution") {
        if (slide.type !== "choice" || !slide.correctOptions?.length) throw new HttpError(409, "Für diese Folie ist keine Auflösung festgelegt.");
        const visible = action === "show-choice-solution";
        change.slideStates = storeChoiceSolution(room, visible);
        if (visible) {
          change.closed = true;
          change.deadline = null;
        }
      }
      if (action === "start-quiz") {
        if ((slide.type !== "quiz" && slide.type !== "quiz-text") || room.deadline || room.closed) {
          throw new HttpError(409, "Für diese Folie kann kein neues Quiz gestartet werden.");
        }
        change.deadline = new Date(now.getTime() + slide.seconds * 1000);
      }
      if (action === "timer") {
        if (isQuiz(slide.type) || !accepting(room, slide, now) || !seconds) throw new HttpError(409, "Öffne zuerst die Abstimmung.");
        change.deadline = new Date(now.getTime() + seconds * 1000);
      }
      if (action === "cancel-timer") {
        if (isQuiz(slide.type) || !room.deadline || !accepting(room, slide, now)) {
          throw new HttpError(409, "Für diese Abstimmung läuft kein Countdown.");
        }
        change.deadline = null;
      }
      if (action === "close") change.closed = true;
      if (action === "open") {
        if (room.slideStates[index]?.responseVoting) throw new HttpError(409, "Starte eine neue Runde, um wieder Beiträge zu sammeln.");
        if (isQuiz(slide.type)) throw new HttpError(409, "Eine beendete Quizabstimmung kann nicht erneut geöffnet werden.");
        if (slide.type === "guess") {
          if (room.content.settings?.pace !== "survey" || !isRequiredSurveyQuestion(slide)) {
            throw new HttpError(409, "Eine geschlossene Schätzfrage kann nicht erneut geöffnet werden.");
          }
          change.revealed = false;
        }
        change.closed = false;
        change.deadline = null;
        if (slide.type === "choice" && room.slideStates[index]?.choiceSolutionRevealed) change.slideStates = storeChoiceSolution(room, false);
      }
    }
    await tx.update(rooms).set(change).where(eq(rooms.id, id));
  });
  notify(id);
}

export async function maintainRooms() {
  const now = await databaseTime(db);
  const expired = await db.update(rooms).set({ endedAt: rooms.expiresAt, code: null, spotlightId: null, moderatorDigest: null })
    .where(and(isNull(rooms.endedAt), lte(rooms.expiresAt, now))).returning({ id: rooms.id });
  for (const room of expired) notify(room.id);
  const removed = await db.delete(rooms).where(lte(rooms.endedAt, new Date(now.getTime() - 30 * day))).returning({ id: rooms.id });
  for (const room of removed) notify(room.id);
  await Promise.all([
    db.delete(session).where(lte(session.expiresAt, now)),
    db.delete(verification).where(lte(verification.expiresAt, now)),
  ]);
}

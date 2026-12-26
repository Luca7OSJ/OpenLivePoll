import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import type { Request, Response } from "express";
import { z } from "zod";
import { audienceSlide, defaultSettings, isPoll, isQuiz, maxDeckSlides, resultPolicy, showsResults, slideImageIds, type Slide } from "../shared/model";
import type { ResultPrintReport, ResultShareSettings, ResultSlideContent, SharedResultPage } from "../shared/shared-results";
import { config } from "./config";
import { db, type Executor, type Transaction } from "./db";
import { HttpError } from "./http";
import { sendImage } from "./images";
import { readReactionTotals } from "./reactions";
import { databaseTime, ended, lockedRoom, readRoom, type Room } from "./rooms";
import { answers, rooms } from "./schema";
import { comparisonEntries, currentResults, leaderboardBefore, readComparison, roomQuestions } from "./state";

const cookie = "shared_results";
const cookieLifetime = 30 * 24 * 60 * 60 * 1000;
const tokenFormat = /^[a-f0-9]{64}$/u;
const selectionSchema = z.object({ indices: z.array(z.number().int().min(0).max(maxDeckSlides - 1)).min(1).max(maxDeckSlides) });
const unavailable = () => new HttpError(404, "Dieser Ergebnislink ist ungültig oder wurde widerrufen.");
const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

function linkToken(id: string, nonce: string) {
  return createHmac("sha256", config.BETTER_AUTH_SECRET).update(`result-share:v1\0${id}\0${nonce}`).digest("hex");
}

function shareable(room: Room, slide: Slide | undefined): slide is Slide {
  return Boolean(slide && !slide.presentation?.skip && resultPolicy(slide, (room.content.settings ?? defaultSettings).results) !== "private");
}

function shareSettings(room: Room): ResultShareSettings {
  const slides = room.content.slides.flatMap((slide, index) => {
    if (!shareable(room, slide)) return [];
    const stored = index === room.slideIndex ? room : room.slideStates[index];
    return [{ index, title: slide.title, type: slide.type, suggested: stored && (!showsResults(slide.type) || stored.revealed) }];
  });
  const entry = room.resultShare;
  return { slides, link: entry ? { token: linkToken(room.id, entry.nonce), indices: entry.indices } : null };
}

function requireEnded(room: Room, now: Date) {
  if (!ended(room, now)) throw new HttpError(409, "Beende die Sitzung, um ihre Ergebnisse zu teilen.");
}

export async function getResultShare(id: string, owner: string) {
  const room = await readRoom(db, id, { viewer: "host", owner });
  requireEnded(room, await databaseTime(db));
  return shareSettings(room);
}

export async function changeResultShare(id: string, owner: string, input: unknown, revoke: boolean) {
  const selection = revoke ? null : selectionSchema.parse(input).indices;
  return db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    requireEnded(room, now);
    if (selection?.some((index) => !shareable(room, room.content.slides[index]))) {
      throw new HttpError(409, "Mindestens eine ausgewählte Folie kann nicht geteilt werden.");
    }
    const resultShare = selection ? {
      nonce: room.resultShare?.nonce ?? randomBytes(32).toString("hex"),
      indices: [...new Set(selection)].sort((a, b) => a - b),
    } : null;
    await tx.update(rooms).set({ resultShare }).where(eq(rooms.id, id));
    return shareSettings({ ...room, resultShare });
  });
}

async function sharedRoom(executor: Executor, id: string, token: unknown) {
  if (typeof token !== "string" || !tokenFormat.test(token)) throw unavailable();
  const [room] = await executor.select().from(rooms).where(eq(rooms.id, id));
  const share = room?.resultShare;
  if (!share || !timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(linkToken(room.id, share.nonce), "hex"))) throw unavailable();
  return { room, share };
}

export async function redeemResultLink(id: string, req: Request, res: Response) {
  const token: unknown = req.body?.token;
  await sharedRoom(db, id, token);
  res.cookie(cookie, token, { httpOnly: true, secure: config.secureCookies, sameSite: "strict", path: `/api/results/${id}`, maxAge: cookieLifetime });
  res.sendStatus(204);
}

function sharedSlides(room: Room, indices: number[]) {
  return indices.flatMap((index) => {
    const slide = room.content.slides[index];
    return shareable(room, slide) ? [{ index, title: slide.title, type: slide.type }] : [];
  });
}

async function resultSlide(tx: Transaction, room: Room, index: number, owner = false): Promise<ResultSlideContent> {
  const slide = room.content.slides[index];
  const stored = index === room.slideIndex ? room : room.slideStates[index];
  const revealed = owner || stored?.revealed === true;
  const choiceSolutionRevealed = room.slideStates[index]?.choiceSolutionRevealed === true;
  const protectedResult = isQuiz(slide.type) || slide.type === "pin" || slide.type === "guess";
  const aggregates = isPoll(slide.type) && slide.type !== "form" && (!protectedResult || revealed)
    ? await currentResults(tx, room, slide, false, index) : undefined;
  const comparison = slide.type === "compare" && revealed ? await readComparison(tx, room, index) : undefined;
  const leaderboard = slide.type === "leaderboard" ? await leaderboardBefore(tx, room, index, owner) : undefined;
  const visibleQuestions = slide.type === "qa" ? await roomQuestions(tx, room.id, false, undefined, index) : undefined;
  const reactionTotals = room.content.settings?.reactions?.length ? await readReactionTotals(tx, room.id, index) : undefined;
  return {
    index, slide: audienceSlide(slide, revealed, choiceSolutionRevealed), revealed, choiceSolutionRevealed, results: aggregates?.results, comparison, leaderboard,
    questions: visibleQuestions?.map(({ id, body, votes, status }) => ({ id, body, votes, answered: status === "answered" })),
    reactionTotals: reactionTotals?.map(({ kind, count }) => ({ kind, count })),
  };
}

export async function getSharedResults(id: string, req: Request, requested?: number): Promise<SharedResultPage> {
  return db.transaction(async (tx) => {
    const { room, share } = await sharedRoom(tx, id, req.cookies[cookie]);
    const slides = sharedSlides(room, share.indices);
    const index = requested ?? slides[0]?.index;
    if (index === undefined || !slides.some((slide) => slide.index === index)) throw new HttpError(404, "Diese Folie wurde nicht geteilt.");
    return { title: room.content.title, design: room.content.settings?.design, slides, ...await resultSlide(tx, room, index) };
  }, snapshot);
}

export async function getPrintReport(id: string, request: Request, owner?: string): Promise<ResultPrintReport> {
  return db.transaction(async (tx) => {
    let room: Room;
    let indices: number[];
    if (owner) {
      room = await readRoom(tx, id, { viewer: "host", owner });
      if (!ended(room, await databaseTime(tx))) throw new HttpError(409, "Beende die Sitzung, um die Ergebnisse zu drucken.");
      indices = [...room.content.slides.keys()];
    } else {
      const shared = await sharedRoom(tx, id, request.cookies[cookie]);
      room = shared.room;
      indices = sharedSlides(room, shared.share.indices).map(({ index }) => index);
    }
    const slides: ResultPrintReport["slides"] = [];
    for (const index of indices) {
      const slide = room.content.slides[index];
      const privateSlide = resultPolicy(slide, (room.content.settings ?? defaultSettings).results) === "private";
      const form = slide.type === "form" ? await tx.select({ total: count() }).from(answers)
        .where(and(eq(answers.roomId, id), eq(answers.slideIndex, index))) : undefined;
      slides.push({ ...await resultSlide(tx, room, index, Boolean(owner)), privateSlide: privateSlide || undefined,
        reserve: slide.presentation?.skip || undefined, formTotal: form?.[0].total });
    }
    return { title: room.content.title, design: room.content.settings?.design, finishedAt: (room.endedAt ?? room.expiresAt)?.toISOString(), slides };
  }, snapshot);
}

export async function getSharedImage(id: string, image: string, req: Request, res: Response) {
  const { room, share } = await sharedRoom(db, id, req.cookies[cookie]);
  const allowed = share.indices.some((index) => {
    const slide = room.content.slides[index];
    if (!shareable(room, slide)) return false;
    if (slideImageIds(slide).includes(image)) return true;
    const stored = index === room.slideIndex ? room : room.slideStates[index];
    return slide.type === "compare" && stored?.revealed && comparisonEntries(room, index).some(({ slide, visible }) => visible && slideImageIds(slide).includes(image));
  });
  if (!allowed) throw unavailable();
  await sendImage(res, image, room.ownerId);
}

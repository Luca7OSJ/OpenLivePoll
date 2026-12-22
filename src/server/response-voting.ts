import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { maxDeckSlides } from "../shared/model";
import { defaultResponseVoting, responseVoteAllocationSchema, type ResponseVoteAllocation } from "../shared/response-voting";
import { db, type Transaction } from "./db";
import { notify } from "./events";
import { HttpError } from "./http";
import { answerRound, ended, lockedRoom, type Access } from "./rooms";
import { answers, participants, responseVotes } from "./schema";

type Guest = Extract<Access, { viewer: "guest" }>;

export async function readResponseVotes(tx: Transaction, room: string, index?: number, guest?: string) {
  const selected = guest
    ? sql<number>`coalesce(sum(${responseVotes.votes}) filter (where ${responseVotes.participantKey} = ${guest}), 0)`.mapWith(Number)
    : sql<number>`0`;
  const rows = await tx.select({
    id: answers.id, index: answers.slideIndex, text: answers.body, own: guest ? sql<boolean>`${answers.participantKey} = ${guest}` : sql<boolean>`false`,
    votes: sql<number>`coalesce(sum(${responseVotes.votes}), 0)`.mapWith(Number), selected,
  }).from(answers).leftJoin(responseVotes, eq(responseVotes.answerId, answers.id))
    .where(and(eq(answers.roomId, room), eq(answers.status, "visible"), isNotNull(answers.body),
      index === undefined ? undefined : eq(answers.slideIndex, index)))
    .groupBy(answers.id).orderBy(answers.slideIndex, answers.id);
  return rows.flatMap(({ text, ...row }) => text === null ? [] : [{ ...row, text }]);
}

const request = z.object({
  index: z.number().int().min(0).max(maxDeckSlides - 1),
  round: z.number().int().nonnegative(),
  expected: responseVoteAllocationSchema,
  allocation: responseVoteAllocationSchema,
});

function matches(a: ResponseVoteAllocation, b: ResponseVoteAllocation) {
  return a.length === b.length && a.every(({ id, votes }) => b.some((other) => other.id === id && other.votes === votes));
}

export async function saveResponseVotes(id: string, guest: Guest, body: unknown) {
  const { index, round, expected, allocation } = request.parse(body);
  const saved = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, guest, "share");
    const slide = room.content.slides[index];
    if (ended(room, now) || room.slideIndex !== index || answerRound(room, index) !== round ||
      slide?.type !== "open" || room.slideStates[index]?.responseVoting !== "voting") {
      throw new HttpError(409, "Die Abstimmung über Beiträge ist nicht geöffnet.");
    }

    const rules = slide.responseVoting ?? defaultResponseVoting;
    if (allocation.reduce((total, { votes }) => total + votes, 0) > rules.limit ||
      (!rules.stack && allocation.some(({ votes }) => votes > 1))) {
      throw new HttpError(400, "Die Auswahl überschreitet die erlaubte Stimmenzahl.");
    }

    // Serialize ballot replacements for this participant across browser tabs.
    await tx.select({ key: participants.key }).from(participants)
      .where(and(eq(participants.roomId, id), eq(participants.key, guest.key))).for("update");
    const responses = await tx.select({ id: answers.id, body: answers.body, author: answers.participantKey, status: answers.status })
      .from(answers).where(and(eq(answers.roomId, id), eq(answers.slideIndex, index))).for("share");
    const available = new Set(responses.flatMap((response) =>
      response.author !== guest.key && response.body !== null && response.status === "visible" ? [response.id] : []));
    if (allocation.some(({ id }) => !available.has(id))) {
      throw new HttpError(409, "Wähle freigegebene Beiträge anderer Teilnehmender.");
    }
    const ownVotes = and(eq(responseVotes.participantKey, guest.key), inArray(responseVotes.answerId, responses.map(({ id }) => id)));
    const previous = (await tx.select({ id: responseVotes.answerId, votes: responseVotes.votes })
      .from(responseVotes).where(ownVotes)).filter(({ id }) => available.has(id));
    if (matches(previous, allocation)) return false;
    if (!matches(previous, expected)) throw new HttpError(409, "Die Stimmen wurden inzwischen geändert. Prüfe deine Auswahl erneut.");
    await tx.delete(responseVotes).where(ownVotes);
    if (allocation.length) await tx.insert(responseVotes).values(allocation.map(({ id: answerId, votes }) => ({
      answerId, votes, participantKey: guest.key,
    })));
    return true;
  });
  if (saved) notify(id);
}

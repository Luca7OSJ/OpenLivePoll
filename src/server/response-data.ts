import { and, eq, sql } from "drizzle-orm";
import type { Transaction } from "./db";
import { answers, wordEntries } from "./schema";

export async function readResponses(tx: Transaction, roomId: string, index?: number, { includeWords = true, byPublication = false } = {}) {
  const filter = and(eq(answers.roomId, roomId), index === undefined ? undefined : eq(answers.slideIndex, index));
  const rows = await tx.select({
    id: answers.id, index: answers.slideIndex, choice: answers.choice, selections: answers.selections, body: answers.body, status: answers.status, entryIndex: answers.entryIndex,
    correct: answers.correct, speedPoints: answers.speedPoints, participantKey: answers.participantKey,
  }).from(answers).where(filter).orderBy(answers.slideIndex,
    ...(byPublication ? [sql`${answers.publishedAt} asc nulls first`] : []), answers.id);
  const entries = includeWords ? await tx.select({
    id: wordEntries.id, answerId: wordEntries.answerId, index: answers.slideIndex, body: wordEntries.body, status: wordEntries.status,
  }).from(wordEntries).innerJoin(answers, eq(wordEntries.answerId, answers.id)).where(filter).orderBy(wordEntries.answerId, wordEntries.position) : [];
  return { rows, entries };
}

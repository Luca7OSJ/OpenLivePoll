import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { answerResetScopes, openingSeconds, defaultSettings, isPoll, isQuiz, maxDeckSlides, resultPolicy, type SlideState } from "../shared/model";
import { db, type Transaction } from "./db";
import { notify } from "./events";
import { HttpError } from "./http";
import { answerResetRevision, ended, lockedRoom, textQuizAutoRevealed, type Room } from "./rooms";
import { answers, decks, participants, questions, reactions, responseVotes, rooms, user, votes, wordEntries } from "./schema";

const request = z.object({
  scope: z.enum(answerResetScopes),
  index: z.number().int().min(-1).max(maxDeckSlides - 1),
  revision: z.number().int().nonnegative(),
});

async function archiveResults(tx: Transaction, room: Room, now: Date) {
  const [{ id: archive }] = await tx.insert(rooms).values({
    deckId: room.deckId, ownerId: room.ownerId, content: room.content, startedAt: room.startedAt, endedAt: now,
    archivedBeforeReset: true, slideIndex: room.slideIndex, slideStates: room.slideStates, deadline: room.deadline, closed: true,
    revealed: room.revealed || textQuizAutoRevealed(room, room.content.slides[room.slideIndex], now),
  }).returning({ id: rooms.id });

  await tx.execute(sql`
    INSERT INTO ${participants} (room_id, key, number, name)
    SELECT ${archive}, key, number, name FROM ${participants} WHERE room_id = ${room.id}
  `);
  await tx.execute(sql`
    INSERT INTO ${answers} (room_id, slide_index, participant_key, entry_index, choice, selections, body, status, correct, speed_points, published_at)
    SELECT ${archive}, slide_index, participant_key, entry_index, choice, selections, body, status, correct, speed_points, published_at
    FROM ${answers} WHERE room_id = ${room.id}
  `);
  await tx.execute(sql`
    INSERT INTO ${wordEntries} (answer_id, position, body, status)
    SELECT copy.id, term.position, term.body, term.status
    FROM ${answers} AS original
    JOIN ${answers} AS copy
      ON copy.room_id = ${archive} AND copy.slide_index = original.slide_index AND copy.participant_key = original.participant_key
      AND copy.entry_index = original.entry_index
    JOIN ${wordEntries} AS term ON term.answer_id = original.id
    WHERE original.room_id = ${room.id}
  `);
  await tx.execute(sql`
    INSERT INTO ${responseVotes} (answer_id, participant_key, votes)
    SELECT copy.id, ballot.participant_key, ballot.votes
    FROM ${answers} AS original
    JOIN ${answers} AS copy
      ON copy.room_id = ${archive} AND copy.slide_index = original.slide_index AND copy.participant_key = original.participant_key
      AND copy.entry_index = original.entry_index
    JOIN ${responseVotes} AS ballot ON ballot.answer_id = original.id
    WHERE original.room_id = ${room.id}
  `);
  await tx.execute(sql`
    WITH question_copies AS MATERIALIZED (
      SELECT id, gen_random_uuid() AS copy_id, participant_key, body, status, slide_index, created_at
      FROM ${questions} WHERE room_id = ${room.id}
    ), saved AS (
      INSERT INTO ${questions} (id, room_id, participant_key, body, status, slide_index, created_at)
      SELECT copy_id, ${archive}, participant_key, body, status, slide_index, created_at FROM question_copies
      RETURNING id
    )
    INSERT INTO ${votes} (question_id, participant_key)
    SELECT saved.id, vote.participant_key
    FROM question_copies JOIN saved ON saved.id = question_copies.copy_id
    JOIN ${votes} AS vote ON vote.question_id = question_copies.id
  `);
  await tx.execute(sql`
    INSERT INTO ${reactions} (room_id, slide_index, participant_key, kind)
    SELECT ${archive}, slide_index, participant_key, kind FROM ${reactions} WHERE room_id = ${room.id}
  `);
}

export async function resetRoomAnswers(id: string, owner: string, input: unknown) {
  const { scope, index, revision } = request.parse(input);
  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ deck: rooms.deckId }).from(rooms).where(and(eq(rooms.id, id), eq(rooms.ownerId, owner)));
    if (!existing) throw new HttpError(404, "Die Sitzung wurde nicht gefunden.");
    // Archive insertion references the account and deck. Lock the parents before the room for concurrent deletion.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, owner)).for("key share");
    await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, existing.deck)).for("key share");
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    if (ended(room, now) || room.slideIndex !== index || answerResetRevision(room) !== revision) {
      throw new HttpError(409, "Die Sitzung hat sich geändert. Prüfe die aktuelle Runde.");
    }

    const indices = room.content.slides.flatMap((slide, position) =>
      isPoll(slide.type) && (scope === "all" || position === index) ? [position] : []);
    if (!indices.length) throw new HttpError(409, "Wähle eine Folie, auf der Antworten gesammelt werden.");
    const filter = and(eq(answers.roomId, id), inArray(answers.slideIndex, indices));
    const [existingAnswer] = await tx.select({ id: answers.id }).from(answers).where(filter).limit(1);
    if (existingAnswer) {
      await archiveResults(tx, room, now);
      await tx.delete(answers).where(filter);
    }
    const slideStates = { ...room.slideStates };
    const defaultVisibility = (room.content.settings ?? defaultSettings).results;
    for (const position of indices) {
      const slide = room.content.slides[position];
      const duration = position === index ? openingSeconds(slide, room.content.settings?.pace) : undefined;
      const reset: SlideState = {
        closed: false, revealed: !isQuiz(slide.type) && resultPolicy(slide, defaultVisibility) === "live",
        deadline: duration ? new Date(now.getTime() + duration * 1000).toISOString() : null,
        answerRound: revision + 1, answerVisit: duration ? 1 : undefined,
      };
      slideStates[position] = reset;
    }
    const active = indices.includes(index) ? slideStates[index] : undefined;
    await tx.update(rooms).set({ slideStates, ...(active && {
      closed: active.closed, revealed: active.revealed, deadline: active.deadline ? new Date(active.deadline) : null,
    }) })
      .where(eq(rooms.id, id));
  });
  notify(id);
}

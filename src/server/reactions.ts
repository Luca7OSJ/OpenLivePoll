import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { maxDeckSlides } from "../shared/model";
import { reactionKindSchema } from "../shared/reactions";
import { db, type Transaction } from "./db";
import { notify } from "./events";
import { HttpError } from "./http";
import { ended, lockedRoom, participantSlideIndex, requireEarlierSurveyAnswers, type Access } from "./rooms";
import { reactions } from "./schema";

const reactionSchema = z.object({
  index: z.number().int().min(0).max(maxDeckSlides - 1),
  kind: reactionKindSchema,
  selected: z.boolean(),
});

export async function changeReaction(id: string, guest: Extract<Access, { viewer: "guest" }>, input: unknown) {
  const { index, kind, selected } = reactionSchema.parse(input);
  const changed = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, guest, "share");
    if (ended(room, now) || participantSlideIndex(room, index) !== index) {
      throw new HttpError(409, "Diese Folie nimmt keine Reaktionen mehr an.");
    }
    if (room.content.settings?.pace === "survey") await requireEarlierSurveyAnswers(tx, room, guest.key, index);
    if (!room.content.settings?.reactions?.includes(kind)) {
      throw new HttpError(403, "Diese Reaktion ist für diese Präsentation nicht aktiviert.");
    }
    const selection = { roomId: id, slideIndex: index, participantKey: guest.key, kind };
    const rows = selected
      ? await tx.insert(reactions).values(selection).onConflictDoNothing().returning({ kind: reactions.kind })
      : await tx.delete(reactions).where(and(eq(reactions.roomId, id), eq(reactions.slideIndex, index),
        eq(reactions.participantKey, guest.key), eq(reactions.kind, kind))).returning({ kind: reactions.kind });
    return rows.length > 0;
  });
  if (changed) notify(id, "hosts");
}

export async function readSlideReactions(tx: Transaction, roomId: string, index: number, access: Access) {
  const filter = and(eq(reactions.roomId, roomId), eq(reactions.slideIndex, index));
  if (access.viewer === "guest") {
    const rows = await tx.select({ kind: reactions.kind }).from(reactions)
      .where(and(filter, eq(reactions.participantKey, access.key)));
    return { ownReactions: rows.map(({ kind }) => kind) };
  }
  const rows = await readReactionTotals(tx, roomId, index);
  return { reactionTotals: rows.map(({ kind, count }) => ({ kind, count })) };
}

export function readReactionTotals(tx: Transaction, roomId: string, index?: number) {
  const filter = and(eq(reactions.roomId, roomId), index === undefined ? undefined : eq(reactions.slideIndex, index));
  return tx.select({ index: reactions.slideIndex, kind: reactions.kind, count: count() }).from(reactions)
    .where(filter).groupBy(reactions.slideIndex, reactions.kind).orderBy(reactions.slideIndex, reactions.kind);
}

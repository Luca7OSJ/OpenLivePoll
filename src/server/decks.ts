import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { json, Router, type RequestHandler } from "express";
import { z } from "zod";
import { deckDraftSchema, deckSchema } from "../shared/model";
import { assertOwnedAudio } from "./audio";
import { db } from "./db";
import { notify } from "./events";
import { assertOwnedFolder, ownsFolder } from "./folders";
import { hostId, HttpError, readId } from "./http";
import { assertOwnedImages } from "./images";
import { decks, participants, rooms, user } from "./schema";

export const deckRoutes = Router();
const draftWrite = z.object({ allowIncomplete: z.boolean().optional() });
const createDeckRequest = draftWrite.extend({ creationId: z.uuid().optional(), folderId: z.uuid().nullish().catch(null) });
const updateDeckRequest = draftWrite.extend({ expectedUpdatedAt: z.iso.datetime().optional() });
const moveDeckRequest = z.object({ folderId: z.uuid().nullable() });
const updateConflict = "Diese Präsentation wurde in einem anderen Tab geändert. Dein Entwurf ist weiterhin hier verfügbar.";
const parseDeck = json({ limit: "10mb" });
const authorizeWrite: RequestHandler = async (req, res, next) => {
  res.locals.deckOwner = await hostId(req);
  next();
};

function deckResponse({ id, content, folderId, updatedAt }: typeof decks.$inferSelect) {
  return { ...content, id, folderId: folderId ?? undefined, updatedAt };
}

deckRoutes.get("/", async (req, res) => {
  const ownerId = await hostId(req);
  const items = await db.select({ id: decks.id, folderId: decks.folderId, content: decks.content, updatedAt: decks.updatedAt, activeRoom: rooms.id })
    .from(decks)
    .leftJoin(rooms, and(eq(rooms.deckId, decks.id), isNull(rooms.endedAt), or(isNull(rooms.expiresAt), gt(rooms.expiresAt, new Date()))))
    .where(eq(decks.ownerId, ownerId)).orderBy(desc(decks.updatedAt));
  res.json(items.map(({ content, folderId, ...item }) => ({
    ...item, folderId: folderId ?? undefined, title: content.title, ready: deckSchema.safeParse(content).success, survey: content.settings?.pace === "survey" || undefined,
    slideCount: content.slides.length, types: [...new Set(content.slides.map(({ type }) => type))],
  })));
});

deckRoutes.get("/:deck/sessions", async (req, res) => {
  const ownerId = await hostId(req);
  const id = readId(req.params.deck);
  const [deck] = await db.select({ id: decks.id }).from(decks).where(and(eq(decks.id, id), eq(decks.ownerId, ownerId)));
  if (!deck) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
  const sessions = await db.select({
    id: rooms.id, title: sql<string>`${rooms.content}->>'title'`, startedAt: rooms.startedAt, endedAt: rooms.endedAt, participantCount: count(participants.key),
    archivedBeforeReset: rooms.archivedBeforeReset, slideIndex: rooms.slideIndex,
  }).from(rooms).leftJoin(participants, eq(participants.roomId, rooms.id)).where(eq(rooms.deckId, id))
    .groupBy(rooms.id).orderBy(desc(isNull(rooms.endedAt)), desc(sql`coalesce(${rooms.endedAt}, ${rooms.startedAt})`)).limit(50);
  res.json(sessions);
});

deckRoutes.get("/:deck", async (req, res) => {
  const ownerId = await hostId(req);
  const id = readId(req.params.deck);
  const [deck] = await db.select().from(decks).where(and(eq(decks.ownerId, ownerId), eq(decks.id, id)));
  if (!deck) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
  res.json(deckResponse(deck));
});

deckRoutes.post("/", authorizeWrite, parseDeck, async (req, res) => {
  const ownerId: string = res.locals.deckOwner;
  const { creationId, folderId, allowIncomplete } = createDeckRequest.parse(req.body);
  const content = (allowIncomplete ? deckDraftSchema : deckSchema).parse(req.body);
  const { deck, created } = await db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    await assertOwnedImages(tx, ownerId, content);
    await assertOwnedAudio(tx, ownerId, content);
    if (creationId) {
      const [existing] = await tx.select({
        deck: decks,
        matches: sql<boolean>`${decks.content} = ${JSON.stringify(content)}::jsonb`,
      }).from(decks).where(eq(decks.id, creationId));
      if (existing) {
        if (existing.deck.ownerId !== ownerId || !existing.matches) throw new HttpError(412, updateConflict);
        return { deck: existing.deck, created: false };
      }
    }
    const [{ total }] = await tx.select({ total: count() }).from(decks).where(eq(decks.ownerId, ownerId));
    if (total >= 100) throw new HttpError(409, "Du hast die Grenze von 100 Präsentationen erreicht.");
    // Keep the work at the top level when its folder was deleted while the editor was open.
    const folder = folderId && await ownsFolder(tx, ownerId, folderId) ? folderId : null;
    const [saved] = await tx.insert(decks).values({ id: creationId, ownerId, folderId: folder, content }).returning();
    return { deck: saved, created: true };
  });
  res.status(created ? 201 : 200).json(deckResponse(deck));
});

deckRoutes.put("/:deck", authorizeWrite, parseDeck, async (req, res) => {
  const ownerId: string = res.locals.deckOwner;
  const id = readId(req.params.deck);
  const { expectedUpdatedAt, allowIncomplete } = updateDeckRequest.parse(req.body);
  const content = (allowIncomplete ? deckDraftSchema : deckSchema).parse(req.body);
  const owned = and(eq(decks.ownerId, ownerId), eq(decks.id, id));
  const updatedAtMs = sql`date_trunc('milliseconds', ${decks.updatedAt})`;
  // The API exposes millisecond timestamps. Increment even when two writes land in the same millisecond.
  const deck = await db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    await assertOwnedImages(tx, ownerId, content);
    await assertOwnedAudio(tx, ownerId, content);
    const [updated] = await tx.update(decks).set({
      content,
      updatedAt: sql`greatest(clock_timestamp(), ${updatedAtMs} + interval '1 millisecond')`,
    }).where(and(owned, expectedUpdatedAt ? sql`${updatedAtMs} = ${expectedUpdatedAt}::timestamptz` : undefined)).returning();
    if (updated) return updated;
    const [existing] = await tx.select({
      deck: decks,
      matches: sql<boolean>`${decks.content} = ${JSON.stringify(content)}::jsonb`,
    }).from(decks).where(owned);
    if (!existing) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
    if (!existing.matches) throw new HttpError(412, updateConflict);
    return existing.deck;
  });
  res.json(deckResponse(deck));
});

deckRoutes.patch("/:deck/folder", authorizeWrite, json({ limit: "16kb" }), async (req, res) => {
  const ownerId: string = res.locals.deckOwner;
  const id = readId(req.params.deck);
  const { folderId } = moveDeckRequest.parse(req.body);
  await db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    await assertOwnedFolder(tx, ownerId, folderId);
    // The content version stays the same, so an open editor can keep saving.
    const moved = await tx.update(decks).set({ folderId }).where(and(eq(decks.ownerId, ownerId), eq(decks.id, id))).returning({ id: decks.id });
    if (!moved.length) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
  });
  res.sendStatus(204);
});

deckRoutes.delete("/:deck", async (req, res) => {
  const ownerId = await hostId(req);
  const id = readId(req.params.deck);
  const roomIds = await db.transaction(async (tx) => {
    const [deck] = await tx.select({ id: decks.id }).from(decks)
      .where(and(eq(decks.ownerId, ownerId), eq(decks.id, id))).for("update");
    if (!deck) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
    const related = await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.deckId, id));
    await tx.delete(decks).where(eq(decks.id, id));
    return related;
  });
  for (const room of roomIds) notify(room.id);
  res.sendStatus(204);
});

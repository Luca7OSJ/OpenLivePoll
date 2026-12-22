import { createHash } from "node:crypto";
import { and, eq, inArray, lt, notExists, or, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import sharp from "sharp";
import { maxImageBatchBytes, maxImageBatchFiles, maxImageUploadBytes, slideImageIds, type DeckDraft } from "../shared/model";
import { db, type Transaction } from "./db";
import { HttpError } from "./http";
import { decks, images, rooms, user } from "./schema";

const storageLimit = 64 * 1024 * 1024;
const allowedFormats = new Set(["jpeg", "png", "webp"]);
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({ operation: ["VipsForeignLoadJpegBuffer", "VipsForeignLoadPngBuffer", "VipsForeignLoadWebpBuffer"] });

async function prepareImage(body: unknown) {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, "Wähle eine Bilddatei aus.");
  try {
    const source = sharp(body, { limitInputPixels: 30_000_000, failOn: "warning" });
    const { format, pages } = await source.metadata();
    if (!format || !allowedFormats.has(format) || (pages ?? 1) !== 1) throw new Error("Unsupported format");
    return await source.rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85, effort: 3 }).toBuffer();
  } catch {
    throw new HttpError(400, "Verwende ein einzelnes JPEG-, PNG- oder WebP-Bild mit höchstens 30 Megapixeln.");
  }
}

export async function uploadImage(ownerId: string, body: unknown) {
  return (await storeImages(ownerId, [body]))[0];
}

export async function uploadImageBatch(ownerId: string, req: Request) {
  if (!Buffer.isBuffer(req.body)) throw new HttpError(400, "Wähle die zu importierenden Bildfolien aus.");
  const form = await new globalThis.Request("http://localhost", {
    method: "POST", body: new Uint8Array(req.body), headers: { "Content-Type": req.get("Content-Type") ?? "" },
  }).formData().catch(() => { throw new HttpError(400, "Die Bildfolien konnten nicht gelesen werden."); });
  const files = form.getAll("images");
  if (!files.length || files.length > maxImageBatchFiles || !files.every((file) => file instanceof File)) {
    throw new HttpError(400, "Die Anfrage enthält eine ungültige Auswahl an Bildfolien.");
  }
  if (files.some((file) => file.size > maxImageUploadBytes) || files.reduce((total, file) => total + file.size, 0) > maxImageBatchBytes) {
    throw new HttpError(413, "Die Bildfolien sind zu groß.");
  }
  return storeImages(ownerId, await Promise.all(files.map(async (file) => Buffer.from(await file.arrayBuffer()))));
}

async function storeImages(ownerId: string, bodies: unknown[]) {
  const byDigest = new Map<string, Buffer>();
  const order: string[] = [];
  for (const body of bodies) {
    const data = await prepareImage(body);
    const digest = createHash("sha256").update(data).digest("hex");
    byDigest.set(digest, data);
    order.push(digest);
  }
  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    const existing = await tx.update(images).set({ createdAt: new Date() })
      .where(and(eq(images.ownerId, ownerId), inArray(images.digest, [...byDigest.keys()])))
      .returning({ id: images.id, digest: images.digest });
    const savedByDigest = new Map(existing.map(({ digest, id }) => [digest, id]));
    const pending = [...byDigest].flatMap(([digest, data]) => savedByDigest.has(digest) ? [] : [{ ownerId, digest, data }]);
    if (!pending.length) return order.map((digest) => ({ id: savedByDigest.get(digest)! }));
    // Deck writes use the same owner lock. Room snapshots retain their images even if the deck changes later.
    const reference = sql`jsonb_build_object('slides', jsonb_build_array(jsonb_build_object('imageId', ${images.id})))`;
    const optionReference = sql`jsonb_build_object('slides', jsonb_build_array(jsonb_build_object(
      'optionImages', jsonb_build_array(jsonb_build_object('imageId', ${images.id})))))`;
    const promptReference = sql`jsonb_build_object('slides', jsonb_build_array(jsonb_build_object(
      'promptImage', jsonb_build_object('imageId', ${images.id}))))`;
    const referencesImage = (content: typeof decks.content | typeof rooms.content) =>
      or(sql`${content} @> ${reference}`, sql`${content} @> ${optionReference}`, sql`${content} @> ${promptReference}`);
    await tx.delete(images).where(and(eq(images.ownerId, ownerId),
      lt(images.createdAt, sql`now() - interval '24 hours'`),
      notExists(tx.select({ id: decks.id }).from(decks).where(and(eq(decks.ownerId, ownerId), referencesImage(decks.content)))),
      notExists(tx.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.ownerId, ownerId), referencesImage(rooms.content)))),
    ));
    const [{ used }] = await tx.select({ used: sql<number>`coalesce(sum(octet_length(${images.data})), 0)`.mapWith(Number) })
      .from(images).where(eq(images.ownerId, ownerId));
    if (used + pending.reduce((total, image) => total + image.data.length, 0) > storageLimit) {
      throw new HttpError(409, "Der Bildspeicher für dieses Konto ist ausgeschöpft.");
    }
    const saved = await tx.insert(images).values(pending).returning({ id: images.id, digest: images.digest });
    for (const { id, digest } of saved) savedByDigest.set(digest, id);
    return order.map((digest) => ({ id: savedByDigest.get(digest)! }));
  });
}

export async function assertOwnedImages(tx: Transaction, ownerId: string, content: DeckDraft) {
  const ids = [...new Set(content.slides.flatMap(slideImageIds))];
  if (!ids.length) return;
  const owned = await tx.select({ id: images.id }).from(images).where(and(eq(images.ownerId, ownerId), inArray(images.id, ids)));
  if (owned.length !== ids.length) throw new HttpError(400, "Ein Bild ist nicht verfügbar. Lade es im Editor erneut hoch.");
}

export async function sendImage(res: Response, id: string, ownerId: string) {
  const [file] = await db.select({ data: images.data }).from(images).where(and(eq(images.id, id), eq(images.ownerId, ownerId)));
  if (!file) throw new HttpError(404, "Das Bild wurde nicht gefunden.");
  res.type("image/webp").send(file.data);
}

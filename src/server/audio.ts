import { createHash } from "node:crypto";
import { and, eq, lt, notExists, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import type { DeckDraft } from "../shared/model";
import { db, type Transaction } from "./db";
import { HttpError } from "./http";
import { audioFiles, decks, rooms, user } from "./schema";

const storageLimit = 50 * 1024 * 1024;

/** Identifies the format by its content. The stored type is the only one the server ever sends back. */
function audioType(data: Buffer) {
  const text = (start: number, end: number) => data.toString("latin1", start, end);
  if (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "audio/wav";
  if (text(0, 4) === "OggS") return "audio/ogg";
  if (text(4, 8) === "ftyp" && /^(?:M4A |M4B |mp4[12]|isom|iso[2-6]|dash)$/u.test(text(8, 12))) return "audio/mp4";
  if (text(0, 3) === "ID3") return "audio/mpeg";
  // MPEG audio frame: sync bits, a valid version, layer III, and usable bit and sample rates.
  if (data.length > 4 && data[0] === 0xff && (data[1] & 0xe6) === 0xe2 && (data[1] & 0x18) !== 0x08
    && (data[2] & 0xf0) !== 0xf0 && (data[2] & 0x0c) !== 0x0c) return "audio/mpeg";
}

export async function uploadAudio(ownerId: string, data: unknown) {
  const mimeType = Buffer.isBuffer(data) ? audioType(data) : undefined;
  if (!Buffer.isBuffer(data) || !mimeType) throw new HttpError(400, "Verwende eine Audiodatei im Format MP3, M4A, OGG oder WAV.");
  const digest = createHash("sha256").update(data).digest("hex");
  return db.transaction(async (tx) => {
    // Deck writes use the same owner lock.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    const [existing] = await tx.update(audioFiles).set({ createdAt: new Date() })
      .where(and(eq(audioFiles.ownerId, ownerId), eq(audioFiles.digest, digest))).returning({ id: audioFiles.id });
    if (existing) return existing;
    const uses = (content: typeof decks.content | typeof rooms.content) =>
      sql`${content} @> jsonb_build_object('settings', jsonb_build_object('quizMusic', jsonb_build_object('audioId', ${audioFiles.id})))`;
    await tx.delete(audioFiles).where(and(eq(audioFiles.ownerId, ownerId),
      lt(audioFiles.createdAt, sql`now() - interval '24 hours'`),
      notExists(tx.select({ id: decks.id }).from(decks).where(and(eq(decks.ownerId, ownerId), uses(decks.content)))),
      notExists(tx.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.ownerId, ownerId), uses(rooms.content)))),
    ));
    const [{ used }] = await tx.select({ used: sql<number>`coalesce(sum(octet_length(${audioFiles.data})), 0)`.mapWith(Number) })
      .from(audioFiles).where(eq(audioFiles.ownerId, ownerId));
    if (used + data.length > storageLimit) {
      throw new HttpError(409, "Der Musikspeicher für dieses Konto ist ausgeschöpft.");
    }
    const [saved] = await tx.insert(audioFiles).values({ ownerId, digest, mimeType, data }).returning({ id: audioFiles.id });
    return saved;
  });
}

export async function assertOwnedAudio(tx: Transaction, ownerId: string, { settings }: DeckDraft) {
  if (settings?.quizMusic?.source !== "upload") return;
  const [owned] = await tx.select({ id: audioFiles.id }).from(audioFiles)
    .where(and(eq(audioFiles.ownerId, ownerId), eq(audioFiles.id, settings.quizMusic.audioId)));
  if (!owned) throw new HttpError(400, "Die Musikdatei ist nicht verfügbar. Lade sie in den Live-Einstellungen erneut hoch.");
}

/** Sends a file with support for byte ranges, which Safari requires for audio playback. */
export async function sendAudio(req: Request, res: Response, id: string, ownerId: string) {
  const [file] = await db.select({ mimeType: audioFiles.mimeType, data: audioFiles.data }).from(audioFiles)
    .where(and(eq(audioFiles.id, id), eq(audioFiles.ownerId, ownerId)));
  if (!file) throw new HttpError(404, "Die Musikdatei wurde nicht gefunden.");
  const size = file.data.length;
  res.set({ "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "Content-Type": file.mimeType });
  const ranges = req.range(size, { combine: true });
  if (ranges === -1) {
    res.status(416).set("Content-Range", `bytes */${size}`).end();
  } else if (Array.isArray(ranges) && ranges.type === "bytes" && ranges.length === 1) {
    const [{ start, end }] = ranges;
    res.status(206).set("Content-Range", `bytes ${start}-${end}/${size}`).end(file.data.subarray(start, end + 1));
  } else {
    res.end(file.data);
  }
}

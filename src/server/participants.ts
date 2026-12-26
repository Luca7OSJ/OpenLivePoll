import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { maxParticipantNameLength, normalizeWord, participantNameMode, type TextFilterLanguage } from "../shared/model";
import { matchesWordFilter } from "../shared/word-filter";
import { db } from "./db";
import { notify } from "./events";
import { HttpError } from "./http";
import { ended, lockedRoom, type Access } from "./rooms";
import { participants } from "./schema";

const nameSchema = z.object({
  // Control and invisible formatting characters could disguise a name or break the projector layout.
  name: z.string().max(400).transform((name) => name.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\s]+/gu, " ").trim())
    .pipe(z.string().min(1).max(maxParticipantNameLength)),
});
const nicknameFilter: TextFilterLanguage[] = ["de", "en"];

export async function setParticipantName(id: string, guest: Extract<Access, { viewer: "guest" }>, input: unknown) {
  const parsed = nameSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, `Gib einen Namen mit höchstens ${maxParticipantNameLength} Zeichen ein.`);
  const { name } = parsed.data;
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, guest, "update");
    if (ended(room, now)) throw new HttpError(409, "Die Sitzung ist beendet.");
    const mode = participantNameMode(room.content);
    if (!mode) throw new HttpError(409, "In dieser Sitzung werden keine Namen verwendet.");
    const self = and(eq(participants.roomId, id), eq(participants.key, guest.key));
    // Real names may repeat and must not reveal who else takes part. Nicknames are public on the projector.
    if (mode === "nickname") {
      if (/^gast \d+$/u.test(normalizeWord(name)) ||
          matchesWordFilter(name, [...new Set([...nicknameFilter, ...room.content.settings?.textFilter ?? []])])) {
        throw new HttpError(400, "Wähle bitte einen anderen Namen.");
      }
      const others = await tx.select({ name: participants.name }).from(participants)
        .where(and(eq(participants.roomId, id), ne(participants.key, guest.key), sql`${participants.name} is not null`));
      if (others.some((other) => normalizeWord(other.name!) === normalizeWord(name))) {
        throw new HttpError(409, "Dieser Name ist schon vergeben. Wähle einen anderen.");
      }
    }
    await tx.update(participants).set({ name }).where(self);
  });
  notify(id, "hosts");
}

export async function resetParticipantName(id: string, owner: string, number: number) {
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    if (ended(room, now)) throw new HttpError(409, "Die Sitzung ist beendet.");
    const reset = await tx.update(participants).set({ name: null })
      .where(and(eq(participants.roomId, id), eq(participants.number, number))).returning({ number: participants.number });
    if (!reset.length) throw new HttpError(404, "Diese Person ist nicht in der Sitzung.");
  });
  notify(id);
}

import { eq } from "drizzle-orm";
import { z } from "zod";
import { isPoll, maxDeckSlides, maxParticipantInfoLength, maxSlideTitleLength, supportsParticipantInfo } from "../shared/model";
import { db } from "./db";
import { notify } from "./events";
import { HttpError } from "./http";
import { ended, lockedRoom } from "./rooms";
import { rooms } from "./schema";

const questionText = z.object({
  title: z.string().trim().min(1).max(maxSlideTitleLength),
  participantInfo: z.string().trim().max(maxParticipantInfoLength).optional(),
});
const request = z.object({
  index: z.number().int().min(0).max(maxDeckSlides - 1),
  expected: questionText,
  text: questionText,
});

export async function updateLiveQuestionText(id: string, owner: string, input: unknown) {
  const { index, expected, text } = request.parse(input);
  const changed = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    const slide = room.content.slides[index];
    if (ended(room, now) || room.slideIndex !== index || !slide || !isPoll(slide.type)) {
      throw new HttpError(409, "Die Frage ist nicht mehr auf der aktuellen Folie.");
    }

    const canEditInfo = supportsParticipantInfo(slide.type);
    if (!canEditInfo && text.participantInfo) throw new HttpError(400, "Diese Frage unterstützt keinen Teilnahmehinweis.");
    const savedInfo = canEditInfo ? slide.participantInfo ?? "" : "";
    if (slide.title === text.title && savedInfo === (text.participantInfo ?? "")) return false;
    if (slide.title !== expected.title || savedInfo !== (expected.participantInfo ?? "")) {
      throw new HttpError(409, "Der Text wurde inzwischen geändert. Lade die aktuelle Fassung.");
    }

    const slides = [...room.content.slides];
    slides[index] = {
      ...slide, title: text.title,
      participantInfo: canEditInfo ? text.participantInfo || undefined : slide.participantInfo,
    };
    await tx.update(rooms).set({ content: { ...room.content, slides } }).where(eq(rooms.id, id));
    return true;
  });
  if (changed) notify(id);
}

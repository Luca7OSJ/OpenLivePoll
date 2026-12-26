import { z } from "zod";

export const quizTrackIds = ["raetselrunde", "denkpause", "kopfnicker", "endspurt"] as const;
export type QuizTrackId = (typeof quizTrackIds)[number];

interface QuizTrack { title: string; mood: string }
export const quizTracks: Record<QuizTrackId, QuizTrack> = {
  raetselrunde: { title: "Rätselrunde", mood: "neugierig, Marimba" },
  denkpause: { title: "Denkpause", mood: "ruhig, E-Piano" },
  kopfnicker: { title: "Kopfnicker", mood: "funkig, Bass" },
  endspurt: { title: "Endspurt", mood: "schnell, Spielekonsole" },
};
export const quizTrackLicense = { author: "OpenLivePoll", name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/deed.de" };

export const maxAudioUploadBytes = 10 * 1024 * 1024;
export const maxAudioNameLength = 120;

export const quizMusicSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("track"), track: z.enum(quizTrackIds) }),
  z.object({ source: z.literal("upload"), audioId: z.uuid(), name: z.string().trim().min(1).max(maxAudioNameLength) }),
]);
export type QuizMusic = z.infer<typeof quizMusicSchema>;

export function quizMusicUrl(music: QuizMusic) {
  return music.source === "track" ? `/music/${music.track}.mp3` : `/api/audio/${music.audioId}`;
}

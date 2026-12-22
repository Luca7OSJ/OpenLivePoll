import { z } from "zod";

export const reactionKinds = ["heart", "question", "thumb-up", "thumb-down", "cat"] as const;
export const reactionKindSchema = z.enum(reactionKinds);
export type ReactionKind = z.infer<typeof reactionKindSchema>;
export const reactionLabels: Record<ReactionKind, string> = {
  heart: "Herz",
  question: "Fragezeichen",
  "thumb-up": "Daumen hoch",
  "thumb-down": "Daumen runter",
  cat: "Katze",
};

export interface ReactionTotal { kind: ReactionKind; count: number }

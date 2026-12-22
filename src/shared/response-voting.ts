import { z } from "zod";

export const maxResponseVotes = 10;
export const responseVotingSchema = z.object({
  limit: z.number().int().min(1).max(maxResponseVotes),
  stack: z.boolean(),
});
export type ResponseVotingRules = z.infer<typeof responseVotingSchema>;
export const defaultResponseVoting: ResponseVotingRules = { limit: 3, stack: false };

export const responseVoteAllocationSchema = z.array(z.object({
  id: z.uuid(),
  votes: z.number().int().min(1).max(maxResponseVotes),
})).max(maxResponseVotes).refine((allocation) => new Set(allocation.map(({ id }) => id)).size === allocation.length);
export type ResponseVoteAllocation = z.infer<typeof responseVoteAllocationSchema>;

export type ResponseVotingPhase = "voting" | "finished";
export type ResponseVoteResult = { text: string; votes: number };
export interface ResponseVotingState {
  phase: ResponseVotingPhase;
  rules: ResponseVotingRules;
  candidates?: { id: string; text: string; selected: number; own: boolean }[];
}

export function rankResponseVotes(responses: ResponseVoteResult[]) {
  return responses.sort((a, b) => b.votes - a.votes || a.text.localeCompare(b.text, "de"));
}

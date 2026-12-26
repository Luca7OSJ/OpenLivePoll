import type { SlideType } from "./model";

export interface ParticipantAnswer {
  text: string | number;
  /** Set on competition quizzes. */
  quiz?: { correct: boolean; points: number };
}

export interface ParticipantResults {
  title: string;
  startedAt: string;
  endedAt?: string;
  /** Names are only listed when participants were told that the host sees them next to their answers. */
  named: boolean;
  scored: boolean;
  questions: { index: number; title: string; type: SlideType }[];
  /** `answers` follows the order of `questions`. */
  participants: { number: number; name: string; answered: number; points: number; answers: (ParticipantAnswer | null)[] }[];
}

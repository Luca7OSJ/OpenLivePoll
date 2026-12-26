import { IconCircleCheck, IconCircleX, IconClockOff } from "@tabler/icons-react";
import { formatPoints } from "../shared/model";

/** Personal result of a released quiz question. `correct` is undefined when the participant did not answer. */
export function QuizFeedback({ correct, points = 0 }: { correct?: boolean; points?: number }) {
  const Icon = correct === undefined ? IconClockOff : correct ? IconCircleCheck : IconCircleX;
  return <div className="quiz-feedback" role="status" data-result={correct === undefined ? "missed" : correct ? "correct" : "wrong"}>
    <Icon size={52} aria-hidden="true" />
    <strong>{correct === undefined ? "Du hast nicht geantwortet." : correct ? "Deine Antwort war richtig." : "Deine Antwort war falsch."}</strong>
    <span className="quiz-feedback-points">{points > 0 && "+"}{formatPoints(points)}</span>
  </div>;
}

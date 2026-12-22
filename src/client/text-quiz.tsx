import { IconCheck, IconX } from "@tabler/icons-react";
import type { LiveSlide, LiveState } from "../shared/model";
import type { RoomAction } from "./live-questions";

type QuizSlide = Extract<LiveSlide, { type: "quiz-text" }>;

export function TextQuizSolution({ solution }: { solution?: string }) {
  if (solution === undefined) return null;
  return <p className="text-quiz-solution">Richtige Antwort <strong>{solution}</strong></p>;
}

export function TextQuizResults({ slide, state }: { slide: QuizSlide; state: Pick<LiveState, "results" | "revealed"> }) {
  const total = state.results?.total ?? 0;
  const correct = state.results?.quizCorrect ?? 0;
  if (!state.revealed) return <p className="muted result-total">{total} {total === 1 ? "Antwort" : "Antworten"}</p>;
  const choices = [
    { label: "Richtig", count: correct, Icon: IconCheck },
    { label: "Falsch", count: total - correct, Icon: IconX },
  ];
  return <div className="results">
    <TextQuizSolution solution={slide.solution ?? slide.acceptedAnswers?.[0]} />
    {choices.map(({ label, count, Icon }, i) => <div key={label} className={`result-row${i === 0 ? " correct" : ""}`}>
      <span><Icon size={18} aria-hidden="true" /> {label}</span><strong>{count}</strong>
      <div className="result-track" aria-hidden="true"><div style={{ width: `${total ? count / total * 100 : 0}%` }} /></div>
    </div>)}
  </div>;
}

export function TextQuizReview({ state, pending, action }: { state: LiveState; pending: boolean; action: RoomAction }) {
  const finished = state.phase === "ended";
  const canGrade = !finished && !state.acceptsAnswers && Boolean(state.deadline);
  const answers = state.textQuizAnswers ?? [];
  return <section className="live-panel text-quiz-review" aria-label="Quizantworten prüfen">
    <h2>Quizantworten prüfen</h2>
    {state.acceptsAnswers ? <p className="muted qa-empty">Die Prüfung ist nach Ablauf des Countdowns oder nach dem Schließen der Frage möglich.</p> :
      answers.length === 0 ? <p className="muted qa-empty">Es liegen noch keine Antworten vor.</p> :
        <ul>{answers.map(({ id, body, count, correct }) => <li key={id}>
          <div className="text-quiz-review-answer">
            <p>{body}</p>
            <small>{correct ? "Richtig" : "Falsch"} · {count} {count === 1 ? "Antwort" : "Antworten"}</small>
          </div>
          {canGrade && <button className="button outline small" type="button" disabled={pending}
            onClick={() => void action(`/quiz-answers/${id}`, "PATCH", { index: state.index, correct: !correct })}>
            {correct ? "Als falsch werten" : "Als richtig werten"}
          </button>}
        </li>)}</ul>}
  </section>;
}

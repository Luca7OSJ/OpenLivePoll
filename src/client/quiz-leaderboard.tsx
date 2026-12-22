import { IconTrophy } from "@tabler/icons-react";
import type { QuizResult } from "../shared/model";

export function QuizLeaderboard({ entries, heading = false }: { entries?: QuizResult[]; heading?: boolean }) {
  if (!entries?.length) return <p className="stage-note">Es liegen noch keine Quizantworten vor.</p>;
  return <div className="leaderboard">
    {heading && <h2><IconTrophy size={23} aria-hidden="true" /> Quiz-Rangliste</h2>}
    <ol aria-label="Quizplatzierungen" role="list">
      {entries.map(({ name, score }) => <li key={name}>
        <span>{entries.findIndex((entry) => entry.score === score) + 1}.</span><strong>{name}</strong>
        <span>{score} {score === 1 ? "Punkt" : "Punkte"}</span>
      </li>)}
    </ol>
  </div>;
}

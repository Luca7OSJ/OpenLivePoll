import { useEffect, useState, type CSSProperties } from "react";
import { IconArrowDown, IconArrowUp, IconCrown, IconTrophy } from "@tabler/icons-react";
import { Avatar } from "./participant-names";
import { formatPoints, type QuizResult } from "../shared/model";

const moveDuration = 950;
const confettiColors = ["#facc15", "#3b82f6", "#ec4899", "#22c55e", "#a855f7", "#f97316"];
const confetti = Array.from({ length: 26 }, (_, i) => {
  const angle = i * 2.4;
  const reach = 5 + i * 7 % 11;
  return {
    "--piece": confettiColors[i % confettiColors.length],
    "--x": `${(Math.cos(angle) * reach * 1.7).toFixed(1)}rem`,
    "--y": `${(Math.sin(angle) * reach * .55 + 2).toFixed(1)}rem`,
    "--turn": `${i * 97 % 720 - 360}deg`,
  } as CSSProperties;
});

function CountingScore({ from, to, delay }: { from: number; to: number; delay: number }) {
  const [shown, setShown] = useState(from);
  useEffect(() => {
    const started = performance.now() + delay;
    let frame = requestAnimationFrame(function step(now) {
      const progress = Math.min(1, Math.max(0, (now - started) / moveDuration));
      setShown(Math.round(from + (to - from) * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [from, to, delay]);
  return <span aria-hidden="true">{formatPoints(shown)}</span>;
}

/** Entries start in the order of the preceding leaderboard. The first leaderboard builds up from the last place. */
export function QuizLeaderboard({ entries, heading = false, animate = false }: { entries?: QuizResult[]; heading?: boolean; animate?: boolean }) {
  const [animated] = useState(() => animate && !matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (!entries?.length) return <p className="stage-note">Es liegen noch keine Quizantworten vor.</p>;
  const continued = entries.some(({ previous }) => previous && previous.score > 0);
  const highest = Math.max(1, ...entries.map(({ score }) => score));
  const before = entries.map((_, index) => index);
  if (continued) before.sort((a, b) => (entries[a].previous?.place ?? 0) - (entries[b].previous?.place ?? 0) || a - b);
  const celebrateAt = continued ? 2300 : entries.length * 240 + 700;
  return <div className="leaderboard" data-animated={animated || undefined} style={{ "--celebrate-at": `${celebrateAt}ms` } as CSSProperties}>
    {heading && <h2><IconTrophy size={23} aria-hidden="true" /> Quiz-Rangliste</h2>}
    <ol aria-label="Quizplatzierungen" role="list">
      {entries.map(({ number, name, score, place, previous }, index) => {
        const start = before.indexOf(index);
        const earlierScore = continued && previous ? previous.score : 0;
        const shift = continued && previous ? previous.place - place : 0;
        const enterAt = continued ? start * 50 : (entries.length - 1 - index) * 240;
        const countAt = continued ? 1100 : enterAt + 150;
        const leading = place === 1 && score > 0;
        return <li key={number} data-medal={score > 0 && place <= 3 ? place : undefined} data-climbing={start > index || undefined} style={{
          "--from": start - index, "--move-at": continued ? "1100ms" : "0ms", "--enter-at": `${enterAt}ms`, "--count-at": `${countAt}ms`,
          "--share": score / highest, "--previous-share": earlierScore / highest,
        } as CSSProperties}>
          <div className="leaderboard-row">
            <span className="leaderboard-bar" aria-hidden="true" />
            <span className="leaderboard-place">{place}.</span>
            <strong className="leaderboard-name"><Avatar number={number} /><span>{name}</span>{leading && <IconCrown size="1.25em" aria-hidden="true" />}</strong>
            <span>{shift !== 0 && <span className="leaderboard-shift" data-shift={shift > 0 ? "up" : "down"}>
              {shift > 0 ? <IconArrowUp size="1.1em" aria-hidden="true" /> : <IconArrowDown size="1.1em" aria-hidden="true" />}
              <span aria-hidden="true">{Math.abs(shift)}</span>
              <span className="sr-only">{Math.abs(shift)} {Math.abs(shift) === 1 ? "Platz" : "Plätze"} {shift > 0 ? "aufgestiegen" : "abgestiegen"}</span>
            </span>}</span>
            <span className="leaderboard-score">{animated ? <>
              <span className="sr-only">{formatPoints(score)}</span><CountingScore from={earlierScore} to={score} delay={countAt} />
            </> : formatPoints(score)}</span>
            {animated && leading && index === 0 && <span className="leaderboard-confetti" aria-hidden="true">
              {confetti.map((style, piece) => <i key={piece} style={style} />)}
            </span>}
          </div>
        </li>;
      })}
    </ol>
  </div>;
}

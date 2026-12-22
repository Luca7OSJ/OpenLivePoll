import { useState, type FormEvent } from "react";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import type { ResponseVoteAllocation, ResponseVoteResult, ResponseVotingPhase, ResponseVotingState } from "../shared/response-voting";

export function responseVotingLabel(phase?: ResponseVotingPhase) {
  return phase === "voting" ? "Beitragsabstimmung beenden"
    : phase === "finished" ? "Beitragsabstimmung fortsetzen" : "Beitragsabstimmung starten";
}

export function ResponseBallot({ voting, pending, save }: {
  voting: ResponseVotingState;
  pending: boolean;
  save: (previous: ResponseVoteAllocation, allocation: ResponseVoteAllocation) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<{ baseline: string; votes: Record<string, number> }>();
  const [notice, setNotice] = useState("");
  const candidates = voting.candidates ?? [];
  const available = candidates.filter(({ own }) => !own);
  const previous = available.flatMap(({ id, selected }) => selected ? [{ id, votes: selected }] : []);
  const baseline = JSON.stringify(previous);
  const votes = draft?.baseline === baseline ? draft.votes : Object.fromEntries(previous.map(({ id, votes }) => [id, votes]));
  const allocation = available.flatMap(({ id }) => votes[id] ? [{ id, votes: votes[id] }] : []);
  const used = allocation.reduce((sum, item) => sum + item.votes, 0);
  const changed = baseline !== JSON.stringify(allocation);
  const { limit, stack } = voting.rules;

  function choose(id: string, count: number) {
    setNotice("");
    const visibleVotes = Object.fromEntries(allocation.map(({ id, votes }) => [id, votes]));
    setDraft({ baseline, votes: { ...visibleVotes, [id]: count } });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending && changed && used <= limit && await save(previous, allocation)) setNotice("Stimmen gespeichert.");
  }

  return <form className="stack response-ballot" onSubmit={(event) => void submit(event)}>
    <fieldset disabled={pending}>
      <legend>Welche Beiträge möchtest du unterstützen?</legend>
      <p className="field-note" role="status">{used} von {limit} Stimmen ausgewählt</p>
      <ul role="list">
        {candidates.map(({ id, text, own }) => {
          const count = votes[id] ?? 0;
          return <li key={id}>
            {own ? <div className="own-response"><span>{text}</span><small>Dein Beitrag</small></div>
              : stack ? <>
                <span>{text}</span>
                <div className="response-vote-actions">
                  <button type="button" className="icon-button" disabled={!count} aria-label={`Stimme für „${text}“ entfernen`}
                    onClick={() => choose(id, count - 1)}><IconMinus size={16} aria-hidden="true" /></button>
                  <span>{count}</span>
                  <button type="button" className="icon-button" disabled={used >= limit} aria-label={`Stimme für „${text}“ hinzufügen`}
                    onClick={() => choose(id, count + 1)}><IconPlus size={16} aria-hidden="true" /></button>
                </div>
              </> : <label>
                <input type="checkbox" checked={Boolean(count)} disabled={!count && used >= limit}
                  onChange={(event) => choose(id, Number(event.target.checked))} />
                <span>{text}</span>
              </label>}
          </li>;
        })}
      </ul>
      {!available.length && <p className="stage-note">Es gibt noch keine freigegebenen Beiträge von anderen Teilnehmenden.</p>}
    </fieldset>
    <div className="actions">
      <button className="button primary" disabled={pending || !changed || used > limit}>Stimmen speichern</button>
      {notice && <span className="field-note" role="status">{notice}</span>}
    </div>
  </form>;
}

export function ResponseVoteResults({ results }: { results: ResponseVoteResult[] }) {
  return results.length ? <ol className="response-vote-results" aria-label="Rangliste der Beiträge" role="list">
    {results.map(({ text, votes }, index) => <li key={index}>
      <span>{text}</span><strong>{votes} {votes === 1 ? "Stimme" : "Stimmen"}</strong>
    </li>)}
  </ol> : <p className="stage-note">Es gibt keine freigegebenen Beiträge.</p>;
}

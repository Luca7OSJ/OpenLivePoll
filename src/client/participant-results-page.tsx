import { Link, useParams } from "react-router-dom";
import { IconArrowLeft, IconCheck, IconDownload, IconX } from "@tabler/icons-react";
import type { ParticipantAnswer, ParticipantResults } from "../shared/participant-results";
import { useResource } from "./api";
import { ErrorText, Loading } from "./ui";

const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" });

export function ParticipantResultsPage() {
  const { room = "" } = useParams();
  const id = encodeURIComponent(room);
  const { data, error } = useResource<ParticipantResults>(`/live/${id}/participant-results`);
  return <main className="participant-results">
    <Link className="back-link" to={`/host/${id}?slide=0`}><IconArrowLeft size={17} aria-hidden="true" /> Zurück zu den Ergebnissen</Link>
    <ErrorText>{error}</ErrorText>
    {!data && !error && <Loading />}
    {data && <>
      <div className="page-heading"><div><h1>Ergebnisse pro Person</h1>
        <p>{data.title} · {dateFormat.format(new Date(data.startedAt))}</p></div>
        <a className="button primary" href={`/api/live/${id}/results.xlsx`}><IconDownload size={17} aria-hidden="true" /> Excel herunterladen</a>
      </div>
      {!data.named && <p className="field-note">In dieser Sitzung wurden keine Namen abgefragt. Du kannst das in den Live-Einstellungen der Präsentation einschalten.</p>}
      {!data.participants.length ? <p className="stage-note">An dieser Sitzung hat niemand teilgenommen.</p>
        : !data.questions.length ? <p className="stage-note">Diese Präsentation enthält keine Fragen.</p> : <ResultTable data={data} />}
    </>}
  </main>;
}

function ResultTable({ data }: { data: ParticipantResults }) {
  const { participants, questions, scored } = data;
  return <div className="participant-table" role="region" aria-label="Antworten aller Teilnehmenden" tabIndex={0}>
    <table>
      <thead><tr>
        <th scope="col">Teilnehmende</th><th scope="col">Beantwortet</th>{scored && <th scope="col">Quizpunkte</th>}
        {questions.map(({ index, title }) => <th scope="col" key={index}>{index + 1}. {title}</th>)}
      </tr></thead>
      <tbody>{participants.map(({ number, name, answered, points, answers }) => <tr key={number}>
        <th scope="row">{name}</th><td>{answered} von {questions.length}</td>{scored && <td>{points.toLocaleString("de-DE")}</td>}
        {answers.map((answer, position) => <td key={questions[position].index}><AnswerCell answer={answer} /></td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function AnswerCell({ answer }: { answer: ParticipantAnswer | null }) {
  if (!answer) return <span className="muted">–<span className="sr-only"> keine Antwort</span></span>;
  const text = typeof answer.text === "number" ? answer.text.toLocaleString("de-DE") : answer.text;
  if (!answer.quiz) return text;
  const { correct, points } = answer.quiz;
  return <span className="participant-quiz-answer" data-correct={correct}>
    {correct ? <IconCheck size={16} aria-hidden="true" /> : <IconX size={16} aria-hidden="true" />}
    <span className="sr-only">{correct ? "Richtig: " : "Falsch: "}</span>{text}{correct && <small>{points.toLocaleString("de-DE")}</small>}
  </span>;
}

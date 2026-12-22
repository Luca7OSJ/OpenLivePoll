import { useId, useRef, useState, type FormEvent } from "react";
import { IconCheck, IconChevronUp, IconCopy, IconEye, IconMessages, IconSend, IconX } from "@tabler/icons-react";
import type { LiveState, Question, QuestionStatus } from "../shared/model";
import type { PresentationDesign } from "../shared/presentation-design";
import { api, message } from "./api";
import { ErrorText } from "./ui";
import { presentationSurface } from "./presentation-design";

export type RoomAction = (path: string, method: "POST" | "PATCH", body?: unknown) => Promise<boolean>;
export const statusLabels = { pending: "Wartet auf Freigabe", visible: "Freigegeben", hidden: "Ausgeblendet", answered: "Beantwortet" };

export function GuestQuestions({ state, pending, action }: { state: LiveState; pending: boolean; action: RoomAction }) {
  const panel = useId();
  const [expanded, setExpanded] = useState(false);
  const [question, setQuestion] = useState("");
  const [sent, setSent] = useState(false);
  const submission = useRef<string | null>(null);
  const open = state.slide?.type === "qa" || expanded;
  if (!state.questionsOpen && !state.questions.length) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submission.current ??= crypto.randomUUID();
    if (await action("/questions", "POST", { body: question, submission: submission.current })) {
      setSent(true);
      setQuestion("");
      submission.current = null;
    }
  }

  return <section className="live-panel questions" aria-label="Publikumsfragen">
    <h2>{state.slide?.type === "qa" ? <><IconMessages size={20} aria-hidden="true" /> Publikumsfragen</> :
      <button type="button" className="qa-toggle" aria-expanded={open} aria-controls={panel} onClick={() => setExpanded(!expanded)}>
        <IconMessages size={20} aria-hidden="true" /> Publikumsfragen <span>({state.questions.length})</span>
      </button>}</h2>
    <div id={panel} hidden={!open}>
      {state.questionsOpen && <form className="stack" onSubmit={(event) => void submit(event)}>
        <label>Deine Frage <textarea rows={2} maxLength={400} value={question} onChange={(event) => {
          submission.current = null; setSent(false); setQuestion(event.target.value);
        }} required /></label>
        <button className="button outline small" type="submit" disabled={pending || !question.trim()}>
          <IconSend size={15} aria-hidden="true" /> Frage einreichen
        </button>
        {sent && <p className="feedback success" role="status">{state.moderateQuestions ? "Die Frage wurde zur Moderation eingereicht." : "Die Frage wurde veröffentlicht."}</p>}
      </form>}
      {!state.questions.length && <p className="muted qa-empty">Es gibt noch keine freigegebenen Fragen.</p>}
      {[...state.questions].sort((a, b) => Number(a.status === "answered") - Number(b.status === "answered")).map(({ id, body, status, votes, voted }) =>
        <article className="question" key={id}>
          <p>{body}</p>
          <div className="question-meta">
            <button type="button" className="button outline small vote" aria-label={`Frage hochstimmen, ${votes} Stimmen`} aria-pressed={voted}
              disabled={pending || voted || !(state.questionVotingOpen ?? state.questionsOpen) || status !== "visible"}
              onClick={() => void action(`/questions/${id}/votes`, "POST")}><IconChevronUp size={16} aria-hidden="true" /> {votes}</button>
            {status === "answered" && <small>Beantwortet</small>}
          </div>
        </article>)}
    </div>
  </section>;
}

const filters = [
  ["pending", "Eingang"], ["visible", "Offen"], ["answered", "Beantwortet"], ["hidden", "Ausgeblendet"],
] as const;

export function ModerationQueue({ state, enabled, pending, action }: {
  state: LiveState; enabled: boolean; pending: boolean; action: RoomAction;
}) {
  const list = useId();
  const [filter, setFilter] = useState<QuestionStatus>(state.moderateQuestions ? "pending" : "visible");
  const questions = state.questions.filter(({ status }) => status === filter);
  const select = (question: string | null) => void action("/spotlight", "POST", { question });

  return <section className="live-panel questions moderation-queue" aria-label="Q&A-Moderation">
    <h2><IconMessages size={20} aria-hidden="true" /> Publikumsfragen</h2>
    {enabled && <p className="muted qa-empty">Freigeben macht eine Frage für Teilnehmende sichtbar. Mit „Auf Beamer zeigen“ kommt sie auf die Leinwand.</p>}
    <div className="moderation-filters" role="group" aria-label="Fragen filtern">
      {filters.map(([id, label]) => <button key={id} type="button" className="button small outline" aria-pressed={filter === id}
        aria-controls={list} onClick={() => setFilter(id)}>{label} <span>{state.questions.filter(({ status }) => status === id).length}</span></button>)}
    </div>
    <div id={list}>
      {questions.length === 0 && <p className="muted qa-empty">In dieser Ansicht gibt es keine Fragen.</p>}
      {questions.map(({ id, body, status, votes, slideTitle }) => {
        const moderate = (next: QuestionStatus) => void action(`/questions/${id}`, "PATCH", { status: next });
        const shown = state.spotlight?.id === id;
        return <article className="question" key={id}>
          <p>{body}</p>
          <div className="question-meta">
            <small>{votes} {votes === 1 ? "Stimme" : "Stimmen"}</small>
            {slideTitle && <small>Zu „{slideTitle}“</small>}
            {shown && <small>Auf dem Beamer</small>}
          </div>
          {enabled && <div className="actions">
            {status !== "visible" && <button className="button outline small" disabled={pending} onClick={() => moderate("visible")}>
              <IconCheck size={16} aria-hidden="true" /> {status === "answered" ? "Wieder öffnen" : "Freigeben"}</button>}
            {status !== "hidden" && <button className="button quiet small" disabled={pending} onClick={() => moderate("hidden")}>
              <IconX size={16} aria-hidden="true" /> {status === "pending" ? "Ablehnen" : "Ausblenden"}</button>}
            {status === "visible" && <>
              {(!shown || !state.automaticSpotlight) && <button className="button primary small" disabled={pending} onClick={() => select(shown ? null : id)}>
                <IconEye size={16} aria-hidden="true" /> {shown ? "Von Beamer nehmen" : "Auf Beamer zeigen"}</button>}
              <button className="button outline small" disabled={pending} onClick={() => moderate("answered")}>
                <IconCheck size={16} aria-hidden="true" /> Als beantwortet markieren</button>
            </>}
          </div>}
        </article>;
      })}
    </div>
  </section>;
}

export function Spotlight({ question, design }: { question: Question; design?: PresentationDesign }) {
  return <section aria-label="Frage auf dem Beamer" className="live-panel spotlight" {...presentationSurface(design)}>
    <span className="slide-tag"><IconMessages size={19} aria-hidden="true" /> Frage aus dem Publikum</span>
    <h2 className="stage-title">{question.body}</h2>
    <p>{question.votes} {question.votes === 1 ? "Stimme" : "Stimmen"}</p>
  </section>;
}

export function ModeratorInvite({ id, active, refresh }: { id: string; active: boolean; refresh: () => void }) {
  const [link, setLink] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);

  async function change(method: "POST" | "DELETE") {
    setPending(true);
    setNotice("");
    setCopied(false);
    try {
      if (method === "POST") {
        const { token } = await api<{ token: string }>(`/live/${id}/moderation-link`, method);
        const url = new URL(`/moderate/${id}#${token}`, window.location.origin).href;
        setLink(url);
      } else {
        await api(`/live/${id}/moderation-link`, method);
        setLink("");
      }
      refresh();
    } catch (error) { setNotice(message(error)); }
    finally { setPending(false); }
  }

  return <details className="moderator-invite">
    <summary>Moderation teilen</summary>
    <p>Wer diesen Link hat, kann Fragen freigeben, ablehnen und auf dem Beamer zeigen. Ein neuer Link ersetzt den bisherigen.</p>
    <div className="actions">
      <button className="button small outline" disabled={pending} onClick={() => void change("POST")}>{active ? "Neuen Link erstellen" : "Moderationslink erstellen"}</button>
      {active && <button className="button small quiet" disabled={pending} onClick={() => void change("DELETE")}>Link widerrufen</button>}
    </div>
    {active && link && <>
      <label>Moderationslink <input readOnly value={link} onFocus={(event) => event.target.select()} /></label>
      <button className="button small outline" onClick={async () => {
        setNotice("");
        try { await navigator.clipboard.writeText(link); setCopied(true); }
        catch { setNotice("Kopiere den angezeigten Moderationslink manuell."); }
      }}><IconCopy size={16} aria-hidden="true" /> Link kopieren</button>
      {copied && <small className="copy-status" role="status">Moderationslink kopiert</small>}
    </>}
    <ErrorText>{notice}</ErrorText>
  </details>;
}

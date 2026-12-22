import { useId, useRef, useState, type FormEvent } from "react";
import { IconPencil } from "@tabler/icons-react";
import { maxSlideTitleLength, supportsParticipantInfo, type LiveSlide } from "../shared/model";
import { message } from "./api";
import { ParticipantInfoInput } from "./participant-info";
import { ErrorText } from "./ui";

type QuestionText = { title: string; participantInfo?: string };

export function LiveQuestionText({ slide, disabled, save }: {
  slide: LiveSlide; disabled: boolean; save: (expected: QuestionText, text: QuestionText) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const canEditInfo = supportsParticipantInfo(slide.type);
  const current: QuestionText = { title: slide.title, participantInfo: canEditInfo ? slide.participantInfo ?? "" : undefined };
  const [expected, setExpected] = useState(current);
  const [text, setText] = useState(current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const stale = current.title !== expected.title || current.participantInfo !== expected.participantInfo;
  const changed = text.title.trim() !== expected.title || text.participantInfo?.trim() !== expected.participantInfo;

  function loadCurrent() {
    setText(current);
    setExpected(current);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || disabled || stale || !changed || !text.title.trim()) return;
    setPending(true);
    setError("");
    try {
      await save(expected, text);
      dialog.current?.close();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setPending(false);
    }
  }

  return <>
    <button className="button quiet small" type="button" aria-haspopup="dialog" disabled={disabled} onClick={() => {
      loadCurrent();
      dialog.current?.showModal();
    }}><IconPencil size={16} aria-hidden="true" /> Frage korrigieren</button>
    <dialog ref={dialog} className="room-edit-dialog" aria-labelledby={heading}
      onCancel={(event) => { if (pending) event.preventDefault(); }}>
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <div>
          <h2 id={heading}>Frage korrigieren</h2>
          <p>Die Korrektur gilt für diese Sitzung. Vorhandene Antworten bleiben erhalten.</p>
        </div>
        <fieldset className="stack room-edit-fields" disabled={pending}>
          <label>Fragetext
            <textarea required rows={2} maxLength={maxSlideTitleLength} value={text.title}
              onChange={(event) => setText({ ...text, title: event.target.value })} />
          </label>
          {canEditInfo && <ParticipantInfoInput value={text.participantInfo}
            change={(participantInfo) => setText({ ...text, participantInfo })} />}
        </fieldset>
        <ErrorText>{stale ? "Der Text wurde inzwischen geändert." : error}</ErrorText>
        {stale && <button className="button outline small" type="button" disabled={pending} onClick={loadCurrent}>Aktuellen Text laden</button>}
        <div className="actions">
          <button className="button outline" type="button" disabled={pending} onClick={() => dialog.current?.close()}>Abbrechen</button>
          <button className="button primary" type="submit"
            disabled={pending || disabled || stale || !changed || !text.title.trim()}>Korrektur übernehmen</button>
        </div>
      </form>
    </dialog>
  </>;
}

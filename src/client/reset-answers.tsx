import { useId, useRef, useState, type FormEvent } from "react";
import { IconRotate2 } from "@tabler/icons-react";
import type { AnswerResetScope } from "../shared/model";

export function ResetAnswers({ currentSlide, index, revision, pending, reset }: {
  currentSlide: boolean;
  index: number;
  revision: number;
  pending: boolean;
  reset: (scope: AnswerResetScope, index: number, revision: number) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [scope, setScope] = useState<AnswerResetScope>(currentSlide ? "slide" : "all");
  const [confirmationRevision, setConfirmationRevision] = useState(revision);
  const [notice, setNotice] = useState("");

  function open() {
    setScope(currentSlide ? "slide" : "all");
    setConfirmationRevision(revision);
    setNotice("");
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await reset(scope, index, confirmationRevision);
    dialog.current?.close();
    if (saved) setNotice("Neue Runde gestartet.");
  }

  return <div className="reset-answers">
    <button className="button quiet small" type="button" aria-haspopup="dialog" disabled={pending} onClick={open}>
      <IconRotate2 size={16} aria-hidden="true" /> Antworten zurücksetzen
    </button>
    {notice && <span className="field-note" role="status">{notice}</span>}
    <dialog ref={dialog} className="reset-answers-dialog" aria-labelledby={heading}
      onCancel={(event) => { if (pending) event.preventDefault(); }}>
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <div>
          <h2 id={heading}>Antworten zurücksetzen</h2>
          <p>Vorhandene Antworten werden im Sitzungsverlauf archiviert. Das Publikum kann im selben Raum erneut antworten.</p>
        </div>
        {currentSlide && <fieldset className="reset-answers-scope" disabled={pending}>
          <legend>Welche Antworten zurücksetzen?</legend>
          <label className="inline-check">
            <input type="radio" name="reset-scope" checked={scope === "slide"} onChange={() => setScope("slide")} /> Diese Folie
          </label>
          <label className="inline-check">
            <input type="radio" name="reset-scope" checked={scope === "all"} onChange={() => setScope("all")} /> Alle Fragefolien
          </label>
        </fieldset>}
        {!currentSlide && <p className="field-note">Die neue Runde gilt für alle Fragefolien.</p>}
        <div className="actions">
          <button type="button" className="button outline" disabled={pending} onClick={() => dialog.current?.close()}>Abbrechen</button>
          <button type="submit" className="button primary" disabled={pending}>Runde neu starten</button>
        </div>
      </form>
    </dialog>
  </div>;
}

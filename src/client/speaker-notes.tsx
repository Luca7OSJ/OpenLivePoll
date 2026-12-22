import { IconNotes } from "@tabler/icons-react";
import { maxSpeakerNotesLength } from "../shared/model";

export function SpeakerNotesEditor({ notes, change }: { notes?: string; change: (notes?: string) => void }) {
  return <details className="speaker-notes-editor">
    <summary><IconNotes size={17} aria-hidden="true" /> Moderationsnotizen</summary>
    <label className="speaker-notes-editor-field">
      <span className="sr-only">Notizen zu dieser Folie</span>
      <textarea rows={4} maxLength={maxSpeakerNotesLength} value={notes ?? ""}
        placeholder="Was möchtest du zu dieser Folie sagen?" onChange={(event) => change(event.target.value || undefined)} />
    </label>
  </details>;
}

export function SpeakerNotes({ notes, id }: { notes?: string; id?: string }) {
  if (!notes?.trim()) return null;
  return <section id={id} tabIndex={-1} className="live-panel speaker-notes" aria-label="Moderationsnotizen">
    <h2><IconNotes size={19} aria-hidden="true" /> Moderationsnotizen</h2>
    <p>{notes}</p>
  </section>;
}

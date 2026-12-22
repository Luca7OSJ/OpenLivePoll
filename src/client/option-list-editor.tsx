import { useId, useRef, useState } from "react";
import { IconList } from "@tabler/icons-react";
import { maxChoiceOptions } from "../shared/model";

export function splitOptionLines(text: string) {
  return text.split(/\r?\n|\r/).map((line) => line.trim()).filter(Boolean);
}

function optionLine(item: string) {
  return item.replace(/\r\n|\r|\n/g, " ").trim();
}

function matchOptions(previous: string[], next: string[]) {
  const available = new Map<string, number[]>();
  for (const [index, item] of previous.entries()) {
    const label = optionLine(item);
    const matches = available.get(label) ?? [];
    matches.push(index);
    available.set(label, matches);
  }
  const positions = new Map<number, number>();
  next.forEach((label, index) => {
    const original = available.get(label)?.shift();
    if (original !== undefined) positions.set(original, index);
  });
  return positions;
}

export function OptionListEditor({ items, marked, itemLength, apply }: {
  items: string[];
  marked: Set<number>;
  itemLength: number;
  apply: (options: string[], remap: (position: number) => number | undefined) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const hint = useId();
  const [text, setText] = useState("");
  const options = splitOptionLines(text);
  const original = items.map(optionLine).join("\n");
  const remap = matchOptions(items, options);
  const problem = options.length > maxChoiceOptions ? `Bis zu ${maxChoiceOptions} Optionen sind möglich.`
    : options.some((option) => option.length > itemLength) ? `Eine Option darf höchstens ${itemLength} Zeichen lang sein.`
    : options.length < 2 ? "Gib mindestens zwei Optionen ein." : undefined;
  const removedDetails = !problem && Array.from(marked).some((index) => !remap.has(index));

  function open() {
    setText(original);
    dialog.current?.showModal();
    editor.current?.focus();
  }

  return <>
    <button ref={trigger} className="button quiet small option-list-trigger" type="button" aria-haspopup="dialog"
      aria-label="Antwortoptionen als Liste bearbeiten" onClick={open}>
      <IconList size={17} aria-hidden="true" /> Liste bearbeiten
    </button>
    <dialog ref={dialog} className="option-list-dialog" aria-labelledby={heading} onKeyDown={(event) => event.stopPropagation()}
      onClose={() => { setText(""); trigger.current?.focus({ preventScroll: true }); }}>
      <h2 id={heading}>Antwortoptionen bearbeiten</h2>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        if (problem) return;
        if (text !== original) {
          const next = [...options];
          for (const [before, after] of remap) next[after] = items[before];
          apply(next, (position) => remap.get(position));
        }
        dialog.current?.close();
      }}>
        <label>Antwortoptionen, eine pro Zeile
          <textarea ref={editor} className="canvas-input" aria-describedby={hint} value={text} rows={8}
            onChange={(event) => setText(event.target.value)} />
        </label>
        <p id={hint} className={problem && options.length ? "field-note danger-text" : "field-note"} aria-live="polite">
          {problem ?? (removedDetails ? "Bei geänderten oder entfernten Optionen entfallen die zugehörigen Bilder, Farben und Markierungen als richtige Antwort."
            : `${options.length} von ${maxChoiceOptions} möglichen Optionen`)}
        </p>
        <div className="actions">
          <button type="button" className="button quiet" onClick={() => dialog.current?.close()}>Abbrechen</button>
          <button type="submit" className="button primary" disabled={Boolean(problem)}>Optionen übernehmen</button>
        </div>
      </form>
    </dialog>
  </>;
}

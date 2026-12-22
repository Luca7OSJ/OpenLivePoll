import { useState } from "react";
import { IconCopyPlus } from "@tabler/icons-react";
import { slideSchema, type Deck, type DeckSummary, type Slide } from "../shared/model";
import { useResource } from "./api";
import { ErrorText, Loading, SlideIcon, slideDetails } from "./ui";

export function SlideImport({ currentDeckId, remaining, onImport }: {
  currentDeckId?: string;
  remaining: number;
  onImport: (slides: Slide[]) => void;
}) {
  const [pickedDeck, setPickedDeck] = useState("");
  const [selected, setSelected] = useState(() => new Set<number>());
  const { data: decks, error: listError } = useResource<DeckSummary[]>("/decks");
  const sources = decks?.filter(({ id, slideCount }) => id !== currentDeckId && slideCount > 0) ?? [];
  const sourceId = sources.some(({ id }) => id === pickedDeck) ? pickedDeck : "";
  const { data: source, error: sourceError } = useResource<Deck>(sourceId ? `/decks/${sourceId}` : null);
  const count = selected.size;

  function chooseDeck(id: string) {
    setPickedDeck(id);
    setSelected(new Set());
  }

  function chooseSlide(position: number, checked: boolean) {
    setSelected((previous) => {
      if (checked && previous.size >= remaining) return previous;
      const next = new Set(previous);
      if (checked) next.add(position);
      else next.delete(position);
      return next;
    });
  }

  return <section className="slide-import" aria-label="Eigene Folien übernehmen">
    <ErrorText>{listError || sourceError}</ErrorText>
    {!decks && !listError && <Loading />}
    {decks && sources.length === 0 && <p className="muted">Hier erscheinen deine anderen Präsentationen, sobald sie Folien enthalten.</p>}
    {sources.length > 0 && <label>Quellpräsentation
      <select value={sourceId} onChange={(event) => chooseDeck(event.target.value)}>
        <option value="">Präsentation auswählen</option>
        {sources.map(({ id, title, slideCount }) => <option value={id} key={id}>
          {title.trim() || "Unbenannte Präsentation"} · {slideCount} {slideCount === 1 ? "Folie" : "Folien"}
        </option>)}
      </select>
    </label>}
    {sourceId && !sourceError && !source && <Loading />}
    {source?.slides.length === 0 && <p className="muted">Diese Präsentation enthält keine Folien mehr.</p>}
    {source && source.slides.length > 0 && <>
      {source.slides.length > remaining && <p className="field-note">
        Es ist noch Platz für {remaining} {remaining === 1 ? "Folie" : "Folien"}.
      </p>}
      <fieldset className="slide-import-options">
        <legend>Folien auswählen</legend>
        <div className="slide-import-list">{source.slides.map((entry, position) => <label key={position} className="slide-import-option">
          <input type="checkbox" checked={selected.has(position)} disabled={count >= remaining && !selected.has(position)}
            onChange={(event) => chooseSlide(position, event.target.checked)} />
          <SlideIcon type={entry.type} size={19} />
          <span>
            <strong>{position + 1}. {entry.title.trim() || "Unbenannte Folie"}</strong>
            <small className="template-type">{slideDetails[entry.type].label}{!slideSchema.safeParse(entry).success && " · Entwurf"}</small>
          </span>
        </label>)}</div>
      </fieldset>
      <div className="actions">
        <button type="button" className="button primary" disabled={!count || count > remaining}
          onClick={() => onImport(source.slides.filter((_, position) => selected.has(position)))}>
          <IconCopyPlus size={17} aria-hidden="true" />
          {count > 0 && `${count} `}{count === 1 ? "Folie übernehmen" : "Folien übernehmen"}
        </button>
        {count > 0 && <button type="button" className="button quiet" onClick={() => setSelected(new Set())}>Auswahl leeren</button>}
        {!count && source.slides.length <= remaining && <button type="button" className="button quiet"
          onClick={() => setSelected(new Set(source.slides.keys()))}>Alle auswählen</button>}
      </div>
    </>}
  </section>;
}

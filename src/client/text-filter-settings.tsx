import type { RefObject } from "react";
import { textFilterLanguages, type TextFilterLanguage } from "../shared/model";

const languageNames = new Intl.DisplayNames("de", { type: "language" });

export function TextFilterSettings({ selected = [], change, panelRef }: {
  selected?: TextFilterLanguage[]; change: (languages?: TextFilterLanguage[]) => void;
  panelRef: RefObject<HTMLDetailsElement | null>;
}) {
  function toggle(language: TextFilterLanguage, checked: boolean) {
    const updated = checked ? [...selected, language] : selected.filter((item) => item !== language);
    change(updated.length ? updated : undefined);
  }

  return <details ref={panelRef} className="text-filter-settings">
    <summary>Wortfilter <small>{selected.length ? selected.map((language) => languageNames.of(language)).join(", ") : "Aus"}</small></summary>
    <p className="field-note">Für Wortwolken und Freitext. Treffer bleiben ausgeblendet, bis du sie unter „Antworten moderieren“ freigibst.</p>
    <fieldset>
      <legend className="sr-only">Sprachen für den Wortfilter</legend>
      {textFilterLanguages.map((language) => <label className="inline-check" key={language}>
        <input type="checkbox" checked={selected.includes(language)} onChange={(event) => toggle(language, event.target.checked)} />
        {languageNames.of(language)}
      </label>)}
    </fieldset>
  </details>;
}

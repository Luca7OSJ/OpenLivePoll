import { useId } from "react";
import { presentationFonts, presentationPalettes, type PresentationDesign } from "../shared/presentation-design";
import { legibleAccent, paletteStyles } from "./presentation-design";

const fontNames = { sans: "Sans Serif", serif: "Serif", mono: "Monospace" };

export function DesignSettings({ id, hidden, design, change }: {
  id: string; hidden: boolean; design?: PresentationDesign; change: (design?: PresentationDesign) => void;
}) {
  const paletteId = useId();
  const current: PresentationDesign = design ?? { palette: "classic" };
  const colors = paletteStyles[current.palette];
  const picked = current.accent ?? colors.accent;
  const adjusted = picked !== legibleAccent(picked, colors);

  function apply(next: PresentationDesign) {
    change(next.palette === "classic" && !next.accent && (!next.heading || next.heading === "sans") ? undefined : next);
  }

  return <section id={id} className="design-fields" aria-label="Design der Präsentation" hidden={hidden}>
    <fieldset className="design-palettes">
      <legend>Farbschema</legend>
      <div>
        {presentationPalettes.map((palette) => <label key={palette}>
          <input type="radio" name={paletteId} checked={current.palette === palette} onChange={() => apply({ ...current, palette, accent: undefined })} />
          <span className="palette-preview" aria-hidden="true" style={{ backgroundColor: paletteStyles[palette].background, color: paletteStyles[palette].accent }} />
          {paletteStyles[palette].label}
        </label>)}
      </div>
    </fieldset>
    <div className="design-options">
      <div>
        <label>Akzentfarbe <input type="color" value={picked} onChange={(event) => apply({ ...current, accent: event.target.value })} /></label>
        {current.accent && <button className="text-button" type="button" onClick={() => apply({ ...current, accent: undefined })}>Standardfarbe verwenden</button>}
        {adjusted && <p className="field-note">Die angezeigte Farbe wird für besseren Kontrast angepasst.</p>}
      </div>
      <label>Schrift der Überschriften
        <select value={current.heading ?? "sans"} onChange={(event) => apply({ ...current, heading: event.target.value as PresentationDesign["heading"] })}>
          {presentationFonts.map((font) => <option value={font} key={font}>{fontNames[font]}</option>)}
        </select>
      </label>
    </div>
  </section>;
}

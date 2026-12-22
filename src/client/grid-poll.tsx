import { useState } from "react";
import { IconCheck } from "@tabler/icons-react";
import type { AnswerValue, GridCoordinate, GridResult, GridSlide, NumericAnswer } from "../shared/model";
import { AnswerForm, RatingButtons } from "./survey-polls";

type Rating = Partial<GridCoordinate> | null;
const numberFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });

export function GridAnswer({ slide, pending, send }: { slide: GridSlide; pending: boolean; send: (value: AnswerValue) => Promise<void> }) {
  const [values, setValues] = useState<Rating[]>(() => slide.options.map(() => ({})));
  const complete = values.every((rating) => rating === null || rating.x !== undefined && rating.y !== undefined);
  const value: NumericAnswer | undefined = complete ? values.flatMap((rating) => [rating?.x ?? null, rating?.y ?? null]) : undefined;

  function choose(index: number, axis: "x" | "y", score: number) {
    setValues((current) => current.map((rating, i) => i === index ? { ...rating, [axis]: score } : rating));
  }

  return <AnswerForm pending={pending} send={send} value={value}>
    {slide.options.map((option, index) => <fieldset className="grid-item" key={index}>
      <legend>{option}</legend>
      {values[index] !== null && <div className="grid-dimensions">
        <fieldset className="rating-input">
          <legend>{slide.x.label}</legend>
          <RatingButtons min={slide.x.min} max={slide.x.max} selected={values[index]?.x} choose={(score) => choose(index, "x", score)} />
        </fieldset>
        <fieldset className="rating-input">
          <legend>{slide.y.label}</legend>
          <RatingButtons min={slide.y.min} max={slide.y.max} selected={values[index]?.y} choose={(score) => choose(index, "y", score)} />
        </fieldset>
      </div>}
      {slide.allowSkip && <button className="text-button skip-rating" type="button" aria-pressed={values[index] === null}
        onClick={() => setValues((current) => current.map((rating, i) => i === index ? rating === null ? {} : null : rating))}>
        {values[index] === null && <IconCheck size={16} aria-hidden="true" />} Überspringen
      </button>}
    </fieldset>)}
  </AnswerForm>;
}

function plotPoint(slide: GridSlide, coordinate: GridCoordinate) {
  const x = (coordinate.x - slide.x.min) / (slide.x.max - slide.x.min) * 100;
  const y = (slide.y.max - coordinate.y) / (slide.y.max - slide.y.min) * 100;
  return { left: x, top: y };
}

function groupMarkers(slide: GridSlide, rows: GridResult[]) {
  const groups: { left: number; top: number; options: number[] }[] = [];
  for (const [option, row] of rows.entries()) {
    if (!row.average) continue;
    const point = plotPoint(slide, row.average);
    // Keep labels for adjacent averages legible even when the dots overlap.
    const group = groups.find(({ left, top }) => Math.abs(left - point.left) < 6 && Math.abs(top - point.top) < 10);
    if (group) group.options.push(option);
    else groups.push({ ...point, options: [option] });
  }
  return groups;
}

function coordinates(slide: GridSlide, { x, y }: GridCoordinate) {
  return `${slide.x.label} ${numberFormat.format(x)} · ${slide.y.label} ${numberFormat.format(y)}`;
}

export function GridResults({ slide, rows }: { slide: GridSlide; rows: GridResult[] }) {
  const [selected, setSelected] = useState<number | null>(null);
  const groups = groupMarkers(slide, rows);
  const active = selected === null ? undefined : rows[selected];

  return <div className="grid-results">
    <figure className="grid-chart" aria-label="Durchschnittswerte im 2×2-Raster">
      <strong className="grid-y-title">{slide.y.label}</strong>
      <div className="grid-y-values" aria-hidden="true"><span>{slide.y.max}</span><span>{slide.y.min}</span></div>
      <div className="grid-plot">
        {active?.positions.map((point) => {
          const position = plotPoint(slide, point);
          const size = Math.min(20, 7 + point.count * 2);
          return <span key={`${point.x},${point.y}`} className="grid-distribution-point" aria-hidden="true"
            style={{ left: `${position.left}%`, top: `${position.top}%`, width: size, height: size }} />;
        })}
        {groups.map(({ left, top, options }) => {
          const focused = selected !== null && options.includes(selected);
          const position = focused && active?.average ? plotPoint(slide, active.average) : { left, top };
          const names = options.map((option) => slide.options[option]).join(", ");
          return <button type="button" className="grid-marker" key={options[0]} aria-pressed={focused}
            style={{ left: `${position.left}%`, top: `${position.top}%` }}
            title={names} aria-label={`Stimmenverteilung für ${names}`} onClick={() => setSelected(focused ? null : options[0])}>
            {options.length === 1 ? options[0] + 1 : `${options.length}×`}
          </button>;
        })}
      </div>
      <div className="grid-x-values"><span>{slide.x.min}</span><strong>{slide.x.label}</strong><span>{slide.x.max}</span></div>
    </figure>
    <div className="grid-result-summary">
      <ol className="grid-result-list" aria-label="Mittelwerte je Option">
        {rows.map(({ average, rated, skipped }, option) => <li key={option}>
          <button type="button" aria-pressed={selected === option} onClick={() => setSelected(selected === option ? null : option)}>
            <span aria-hidden="true" className="grid-legend-index">{option + 1}</span>
            <span className="grid-legend-label"><strong>{slide.options[option]}</strong>
              <span>{average ? coordinates(slide, average) : "Noch keine Bewertung"}</span>
              <small>{rated} {rated === 1 ? "Bewertung" : "Bewertungen"}{skipped > 0 && ` · ${skipped} übersprungen`}</small>
            </span>
          </button>
        </li>)}
      </ol>
      {active && selected !== null && active.positions.length > 0 && <section className="grid-breakdown" aria-label={`Stimmenverteilung für ${slide.options[selected]}`}>
        <h3>Stimmenverteilung für {slide.options[selected]}</h3>
        <ul>{active.positions.map((point) => <li key={`${point.x},${point.y}`}>
          <span>{coordinates(slide, point)}</span><strong>{point.count} {point.count === 1 ? "Stimme" : "Stimmen"}</strong>
        </li>)}</ul>
      </section>}
    </div>
  </div>;
}

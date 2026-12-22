import { useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { IconArrowDown, IconArrowUp, IconCheck, IconPlus, IconSend, IconX } from "@tabler/icons-react";
import { pointBudget, readGuessNumber, type AnswerValue, type GuessSlide, type LiveState, type PointsSlide, type RankingSlide, type ScaleSlide } from "../shared/model";

type AnswerActions = { pending: boolean; send: (value: AnswerValue) => Promise<void> };

export function AnswerForm({ value, pending, send, children, submitLabel = "Antwort senden" }: AnswerActions & {
  value?: AnswerValue; children: ReactNode; submitLabel?: string;
}) {
  return <form className="stack answer-form" onSubmit={(event) => {
    event.preventDefault();
    if (!pending && value !== undefined) void send(value);
  }}>
    {children}
    <button className="button primary" disabled={pending || value === undefined}>
      <IconSend size={17} aria-hidden="true" /> {submitLabel}
    </button>
  </form>;
}

export function RatingButtons({ min, max, selected, choose }: { min: number; max: number; selected?: number | null; choose: (value: number) => void }) {
  const name = useId();
  const points = Array.from({ length: max - min + 1 }, (_, index) => min + index);
  const columns = { "--rating-columns": points.length, "--rating-narrow-columns": points.length > 7 ? Math.ceil(points.length / 2) : points.length } as CSSProperties;
  return <div className="rating-buttons" style={columns}>
    {points.map((point) => <label key={point}>
      <input type="radio" name={name} value={point} checked={selected === point} onChange={() => choose(point)} />
      <span>{point}</span>
    </label>)}
  </div>;
}

export function ScaleAnswer({ slide, ...actions }: AnswerActions & { slide: ScaleSlide }) {
  const [values, setValues] = useState<(number | null | undefined)[]>(() => slide.statements.map(() => undefined));
  const prefix = useId();
  const value = values.every((score) => score !== undefined) ? values : undefined;

  function choose(index: number, score: number | null | undefined) {
    setValues((current) => current.map((item, i) => i === index ? score : item));
  }

  return <AnswerForm {...actions} value={value}>
    {slide.statements.map((statement, index) => {
      const name = `${prefix}-${index}`;
      const hasLabels = slide.minLabel || slide.maxLabel;
      return <fieldset className="rating-input" key={index} aria-describedby={hasLabels ? `${name}-labels` : undefined}>
        <legend>{statement}</legend>
        <RatingButtons min={slide.min} max={slide.max} selected={values[index]} choose={(point) => choose(index, point)} />
        {hasLabels && <p className="rating-labels" id={`${name}-labels`}>
          <span>{slide.minLabel && `${slide.min} · ${slide.minLabel}`}</span>
          <span>{slide.maxLabel && `${slide.max} · ${slide.maxLabel}`}</span>
        </p>}
        {slide.allowSkip && <button className="text-button skip-rating" type="button" aria-pressed={values[index] === null}
          onClick={() => choose(index, values[index] === null ? undefined : null)}>
          {values[index] === null && <IconCheck size={16} aria-hidden="true" />} Überspringen
        </button>}
      </fieldset>;
    })}
  </AnswerForm>;
}

export function RankingAnswer({ slide, ...actions }: AnswerActions & { slide: RankingSlide }) {
  const [order, setOrder] = useState<number[]>([]);
  const availableButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const removeButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const available = slide.options.map((_, option) => option).filter((option) => !order.includes(option));

  function add(option: number, fromKeyboard: boolean) {
    setOrder([...order, option]);
    if (fromKeyboard) {
      const index = available.indexOf(option);
      const next = available[index + 1] ?? available[index - 1];
      requestAnimationFrame(() => (next === undefined ? removeButtons.current[option] : availableButtons.current[next])?.focus());
    }
  }

  function move(index: number, offset: number) {
    const next = [...order];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setOrder(next);
  }

  return <AnswerForm {...actions} value={order.length ? order : undefined}>
    {order.length > 0 && <ol className="rank-input" aria-label="Deine Rangfolge">
      {order.map((option, index) => <li key={option}>
        <span className="rank-position" aria-hidden="true">{index + 1}.</span>
        <span className="rank-name">{slide.options[option]}</span>
        <div className="rank-actions">
          <button type="button" className="icon-button" disabled={index === 0}
            aria-label={`${slide.options[option]} nach oben`} onClick={() => move(index, -1)}><IconArrowUp size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-button" disabled={index === order.length - 1}
            aria-label={`${slide.options[option]} nach unten`} onClick={() => move(index, 1)}><IconArrowDown size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-button" ref={(button) => { removeButtons.current[option] = button; }}
            aria-label={`${slide.options[option]} entfernen`} onClick={(event) => {
              setOrder(order.filter((item) => item !== option));
              if (event.detail === 0) requestAnimationFrame(() => availableButtons.current[option]?.focus());
            }}><IconX size={18} aria-hidden="true" /></button>
        </div>
      </li>)}
    </ol>}
    {available.length > 0 && <fieldset className="rank-choices">
      <legend>Zur Rangfolge hinzufügen</legend>
      <div className="actions">{available.map((option) => <button key={option} type="button" className="button outline"
        ref={(button) => { availableButtons.current[option] = button; }} onClick={(event) => add(option, event.detail === 0)}>
        <IconPlus size={16} aria-hidden="true" /> {slide.options[option]}
      </button>)}</div>
    </fieldset>}
  </AnswerForm>;
}

const numberFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
type ResultData = NonNullable<LiveState["results"]>;

export function ScaleResults({ slide, results }: { slide: ScaleSlide; results: ResultData }) {
  return <div className="rating-results">
    {(slide.minLabel || slide.maxLabel) && <p className="rating-labels">
      <span>{slide.minLabel && `${slide.min} · ${slide.minLabel}`}</span>
      <span>{slide.maxLabel && `${slide.max} · ${slide.maxLabel}`}</span>
    </p>}
    <div className="results scale-results">
      {results.scales?.map(({ average, counts, rated, skipped }, index) => <section key={index} className="scale-result">
        <div className="scale-result-heading">
          <h3>{slide.statements[index]}</h3>
          {average !== null && <strong><span aria-hidden="true">Ø </span><span className="sr-only">Mittelwert </span>{numberFormat.format(average)}</strong>}
        </div>
        <ul className="rating-distribution" aria-label={`Verteilung für ${slide.statements[index]}`}>
          {counts.map((count, i) => <li key={i} title={`${slide.min + i}: ${count}`}>
            <span className="rating-track" aria-hidden="true">
              <span style={{ height: `${rated ? count / rated * 100 : 0}%` }} />
            </span>
            <span>{slide.min + i}</span><span className="sr-only">: {count} {count === 1 ? "Stimme" : "Stimmen"}</span>
          </li>)}
        </ul>
        <p className="muted result-total">{rated} {rated === 1 ? "Bewertung" : "Bewertungen"}{skipped > 0 && ` · ${skipped} übersprungen`}</p>
      </section>)}
    </div>
  </div>;
}

export function RankingResults({ slide, results }: { slide: RankingSlide; results: ResultData }) {
  const rows = results.ranking ?? [];
  const top = rows[0]?.points || 1;
  return <div className="results">
    <ol className="ranking-results" aria-label="Gemeinsame Rangfolge">
      {rows.map(({ option, points, place }) => <li className="result-row" key={option}>
        <span><span className="rank-position">{place === null ? "–" : `${place}.`}</span> {slide.options[option]}</span>
        <strong>{points} {points === 1 ? "Punkt" : "Punkte"}</strong>
        <div className="result-track" aria-hidden="true"><div style={{ width: `${points / top * 100}%` }} /></div>
      </li>)}
    </ol>
    <p className="muted result-total">{results.total} {results.total === 1 ? "Antwort" : "Antworten"}</p>
  </div>;
}

export function PointsAnswer({ slide, ...actions }: AnswerActions & { slide: PointsSlide }) {
  const [values, setValues] = useState(() => slide.options.map(() => 0));
  const remaining = pointBudget - values.reduce((sum, value) => sum + value, 0);

  function assign(option: number, next: number) {
    setValues((current) => {
      const available = pointBudget - current.reduce((sum, value, i) => i === option ? sum : sum + value, 0);
      return current.map((value, i) => i === option ? Math.min(available, Math.max(0, Math.round(next))) : value);
    });
  }

  return <AnswerForm {...actions} value={remaining === 0 ? values : undefined}>
    <p className="point-budget" role="status">{remaining ? `Noch ${remaining} von ${pointBudget} Punkten` : `Alle ${pointBudget} Punkte verteilt`}</p>
    <ul className="point-options" aria-label="Punkte verteilen">
      {slide.options.map((option, i) => {
        const decrease = Math.min(10, values[i]);
        const increase = Math.min(10, remaining);
        return <li key={i}>
          <strong>{option}</strong>
          <div className="point-actions">
            <button type="button" className="icon-button" disabled={!decrease}
              aria-label={`${decrease || 10} Punkte für ${option} abziehen`} onClick={() => assign(i, values[i] - decrease)}>−{decrease || 10}</button>
            <input type="number" inputMode="numeric" min={0} max={remaining + values[i]} step={1} placeholder="0"
              aria-label={`Punkte für ${option}`} value={values[i] || ""}
              onChange={(event) => assign(i, Number(event.target.value) || 0)} />
            <button type="button" className="icon-button" disabled={!increase}
              aria-label={`${increase || 10} Punkte für ${option} hinzufügen`} onClick={() => assign(i, values[i] + increase)}>+{increase || 10}</button>
          </div>
        </li>;
      })}
    </ul>
  </AnswerForm>;
}

export function PointsResults({ slide, results }: { slide: PointsSlide; results: ResultData }) {
  return <div className="results">
    {(results.points ?? []).map(({ option, points }) => {
      const percent = results.total ? Math.round(points / (pointBudget * results.total) * 100) : 0;
      return <div className="result-row" key={option}>
        <span>{slide.options[option]}</span><strong>{points} {points === 1 ? "Punkt" : "Punkte"} · {percent} %</strong>
        <div className="result-track" aria-hidden="true"><div style={{ width: `${percent}%` }} /></div>
      </div>;
    })}
    <p className="muted result-total">{results.total} {results.total === 1 ? "Antwort" : "Antworten"}</p>
  </div>;
}

export function GuessAnswer({ slide, ...actions }: AnswerActions & { slide: GuessSlide }) {
  const [text, setText] = useState("");
  const description = useId();
  const { min, max, unit } = slide;
  if (min === undefined || max === undefined) return null;
  const numeric = readGuessNumber(text);
  const value = numeric !== undefined && numeric >= min && numeric <= max ? numeric : undefined;
  return <AnswerForm {...actions} value={value}>
    <label>Deine Schätzung
      <input type="text" inputMode="decimal" maxLength={14} value={text} aria-describedby={description}
        aria-invalid={Boolean(text) && value === undefined} onChange={(event) => setText(event.target.value)} />
    </label>
    <p className="field-note" id={description}>Zwischen {numberFormat.format(min)} und {numberWithUnit(max, unit)}.</p>
  </AnswerForm>;
}

function numberWithUnit(value: number, unit?: string) {
  const formatted = numberFormat.format(value);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function GuessSolution({ slide }: { slide: GuessSlide }) {
  if (slide.solution === undefined) return null;
  return <p className="guess-solution">Richtige Zahl <strong>{numberWithUnit(slide.solution, slide.unit)}</strong>
    {Boolean(slide.tolerance) && ` · Toleranz ±${numberWithUnit(slide.tolerance ?? 0, slide.unit)}`}
  </p>;
}

const binLabel = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 });

export function GuessResults({ slide, results }: { slide: GuessSlide; results: ResultData }) {
  const { min, max, solution } = slide;
  if (min === undefined || max === undefined || !results.guess) return null;
  const bins = Array<number>(10).fill(0);
  const span = max - min;
  for (const { value, count } of results.guess.values) {
    const offset = (Math.round(value * 100) - Math.round(min * 100)) / (Math.round(max * 100) - Math.round(min * 100));
    const index = Math.min(bins.length - 1, Math.floor(offset * bins.length));
    bins[index] += count;
  }
  const largest = Math.max(1, ...bins);
  return <div className="guess-results">
    <GuessSolution slide={slide} />
    <div className="guess-chart">
      <ul className="guess-bars" aria-label="Verteilung der Schätzwerte">
        {bins.map((count, i) => {
          const first = binLabel.format(min + span * i / bins.length);
          const last = binLabel.format(min + span * (i + 1) / bins.length);
          const label = `${first} bis ${i < bins.length - 1 ? "unter " : ""}${last}: ${count} ${count === 1 ? "Antwort" : "Antworten"}`;
          return <li key={i} title={label}>
            <span className="sr-only">{label}</span>
            <span className="guess-bar" aria-hidden="true" style={{ height: `${count / largest * 100}%` }}>
              {count > 0 && <span className="guess-count">{count}</span>}
            </span>
          </li>;
        })}
      </ul>
      {solution !== undefined && <span className="guess-marker" aria-hidden="true" style={{ left: `${(solution - min) / span * 100}%` }} />}
    </div>
    <p className="guess-axis">
      <span>{numberWithUnit(min, slide.unit)}</span><span>{binLabel.format(min + span / 2)}</span><span>{numberWithUnit(max, slide.unit)}</span>
    </p>
    <p className="muted result-total">{results.total} {results.total === 1 ? "Antwort" : "Antworten"}
      {solution !== undefined && ` · ${results.guess.matched} im Lösungsbereich`}
    </p>
  </div>;
}

import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { IconCheck } from "@tabler/icons-react";
import type { ChoiceOptionImage, ChoiceSlide } from "../shared/model";
import { OptionPhoto, type OptionImageSource } from "./choice-option-images";
import { defaultChoiceColors } from "./presentation-design";

export const choiceChartLabels = {
  bars: "Balken",
  columns: "Säulen",
  pie: "Kreis",
  donut: "Ring",
  dots: "Punkte",
} satisfies Record<NonNullable<ChoiceSlide["chart"]>, string>;

const rankAnimationId = "choice-rank";
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function cancelRankMovement(list: HTMLUListElement) {
  for (const row of list.children) {
    row.getAnimations().find(({ id }) => id === rankAnimationId)?.cancel();
  }
}

function useRankMovement(enabled: boolean) {
  const list = useRef<HTMLUListElement>(null);
  const previous = useRef<{
    list: HTMLUListElement;
    width: number;
    rows: Map<Element, { position: number; x: number; y: number }>;
  }>(undefined);

  useLayoutEffect(() => {
    const element = list.current;
    if (!enabled || !element) {
      if (previous.current) cancelRankMovement(previous.current.list);
      previous.current = undefined;
      return;
    }

    const rows = new Map(Array.from(element.children, (child, position) => {
      const row = child as HTMLLIElement;
      return [row, { position, x: row.offsetLeft, y: row.offsetTop }] as const;
    }));
    const before = previous.current;
    const width = element.clientWidth;
    previous.current = { list: element, width, rows };
    if (before?.list !== element || before.width !== width || matchMedia(reducedMotionQuery).matches) {
      if (before) cancelRankMovement(before.list);
      return;
    }
    if (!Array.from(rows).some(([row, { position }]) => before.rows.get(row)?.position !== position)) return;

    // Measure all rows before changing animations. Offset positions exclude any motion already in flight.
    const moves = Array.from(rows).flatMap(([row, { x, y }]) => {
      const old = before.rows.get(row);
      if (!old || (old.x === x && old.y === y)) return [];
      const running = row.getAnimations().find(({ id }) => id === rankAnimationId);
      const transform = running && getComputedStyle(row).transform;
      const movement = transform && transform !== "none" ? new DOMMatrixReadOnly(transform) : undefined;
      const startX = old.x - x + (movement?.m41 ?? 0);
      const startY = old.y - y + (movement?.m42 ?? 0);
      return [{ row, running, from: `translate(${startX}px, ${startY}px)` }];
    });
    for (const { row, running, from } of moves) {
      running?.cancel();
      row.animate([{ transform: from }, { transform: "none" }], {
        id: rankAnimationId, duration: 320, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "backwards",
      });
    }
  });

  useEffect(() => {
    if (!enabled) return;
    const preference = matchMedia(reducedMotionQuery);
    const cancel = () => { if (list.current) cancelRankMovement(list.current); };
    preference.addEventListener("change", cancel);
    window.addEventListener("beforeprint", cancel);
    return () => {
      preference.removeEventListener("change", cancel);
      window.removeEventListener("beforeprint", cancel);
    };
  }, [enabled]);

  return list;
}

function choiceColorVariable(option: number, circular: boolean) {
  return circular ? `--choice-chart-${option === 0 ? "accent" : option + 1}` : "--chart-1";
}

function defaultFill(option: number, circular: boolean) {
  return circular ? defaultChoiceColors[option] ?? defaultChoiceColors[0] : "#3b82f6";
}

export function choiceSwatchColor(slide: ChoiceSlide, option: number, design?: CSSProperties) {
  const variables = design as Record<string, string> | undefined;
  const circular = slide.chart === "pie" || slide.chart === "donut";
  return slide.optionColors?.find((entry) => entry.option === option)?.color
    ?? variables?.[choiceColorVariable(option, circular)] ?? defaultFill(option, circular);
}

function ChoiceResultLabel({ label, correct, image, source, edit }: {
  label: string; correct: boolean; image?: ChoiceOptionImage; source?: OptionImageSource; edit?: () => void;
}) {
  const content = <>
    <OptionPhoto image={image} source={source} />
    {correct ? <span className="choice-option-correct"><IconCheck size="1em" aria-hidden="true" />
      <span className="sr-only">Richtig: </span>{label}
    </span> : <span>{label}</span>}
  </>;
  return edit ? <button className="choice-result-label choice-result-edit" type="button"
    title={label} aria-label={`${label} bearbeiten`} onClick={edit}>{content}</button>
    : <span className="choice-result-label" title={label}>{content}</span>;
}

export function ChoiceSolution({ slide, source }: { slide: Pick<ChoiceSlide, "options" | "correctOptions" | "optionImages">; source?: OptionImageSource }) {
  const answers = slide.options.map((label, index) => ({ label, index })).filter(({ index }) => slide.correctOptions?.includes(index));
  if (!answers.length) return null;
  const label = answers.length === 1 ? "Richtige Antwort" : "Richtige Antworten";
  return <section className="choice-solution" aria-label="Auflösung">
    <p><strong>{label}</strong></p>
    <ul role="list">
      {answers.map(({ label, index }) => <li key={index}>
        <ChoiceResultLabel label={label} correct image={slide.optionImages?.find(({ option }) => option === index)} source={source} />
      </li>)}
    </ul>
  </section>;
}

export function ChoiceResults({ slide, counts, total, showSolution = false, source, editOption, projector }: {
  slide: ChoiceSlide; counts: number[]; total: number; showSolution?: boolean; source?: OptionImageSource;
  editOption?: (index: number) => void; projector?: boolean;
}) {
  const chart = slide.chart ?? "bars";
  const valueLabels = slide.valueLabels ?? "both";
  const circular = chart === "pie" || chart === "donut";
  const multiple = (slide.maxSelections ?? 1) > 1;
  const votes = counts.reduce((sum, count) => sum + count, 0);
  const base = circular ? votes : total;
  const rankedList = Boolean(projector && slide.resultOrder === "votes");
  const list = useRankMovement(rankedList);
  const rows = slide.options.map((label, index) => {
    const count = counts[index] ?? 0;
    const percent = base ? count / base * 100 : 0;
    const formattedPercent = `${Math.round(percent)} %`;
    const value = valueLabels === "count" ? String(count)
      : valueLabels === "percent" ? formattedPercent : `${count} · ${formattedPercent}`;
    const correct = showSolution && Boolean(slide.correctOptions?.includes(index));
    const image = slide.optionImages?.find(({ option }) => option === index);
    const color = slide.optionColors?.find(({ option }) => option === index)?.color
      ?? `var(${choiceColorVariable(index, circular)}, ${defaultFill(index, circular)})`;
    const optionLabel = <ChoiceResultLabel label={label} correct={correct} image={image} source={source}
      edit={editOption ? () => editOption(index) : undefined} />;
    return { optionLabel, count, percent, value, color, index };
  });
  let end = 0;
  const slices = circular ? rows.filter(({ count }) => count > 0).map(({ color, count }) => {
    const start = end;
    end += count;
    return `${color} ${start / votes * 100}% ${end / votes * 100}%`;
  }) : [];
  if (slide.resultOrder === "votes") rows.sort((a, b) => b.count - a.count || a.index - b.index);

  return <figure className="results choice-results" data-many-options={rows.length > 8 || undefined}
    data-rank-movement={rankedList || undefined}
    aria-label={`Abstimmungsergebnisse · ${choiceChartLabels[chart]}`}>
    {circular ? <div className="choice-circular">
      <div className={`choice-circle ${chart}`} aria-hidden="true"
        style={slices.length ? { background: `conic-gradient(${slices.join(", ")})` } : undefined} />
      <ul key="legend" ref={list} className="choice-legend" role="list">
        {rows.map(({ optionLabel, color, value, index }) => <li key={index}>
          <span className="choice-swatch" style={{ backgroundColor: color }} aria-hidden="true" />
          {optionLabel}
          <strong>{value}</strong>
        </li>)}
      </ul>
    </div> : chart === "columns" ? <ul key="columns" ref={list} className="choice-columns" role="list" aria-label="Antwortoptionen" tabIndex={0}>
      {rows.map(({ optionLabel, percent, value, color, index }) => <li key={index}>
        <strong>{value}</strong>
        <span className="choice-column-track" aria-hidden="true"><span style={{ height: `${percent}%`, backgroundColor: color }} /></span>
        {optionLabel}
      </li>)}
    </ul> : <ul key="rows" ref={list} className="choice-rows" role="list">
      {rows.map(({ optionLabel, percent, value, color, index }) => <li className="result-row" key={index}>
        {optionLabel}
        <strong>{value}</strong>
        {chart === "dots" ? <span className="choice-dot-track" aria-hidden="true">
          <span style={{ "--choice-share": `${percent}%`, color } as CSSProperties} />
        </span> : <div className="result-track" aria-hidden="true"><div style={{ width: `${percent}%`, backgroundColor: color }} /></div>}
      </li>)}
    </ul>}
    <figcaption className="muted result-total">
      {total} {total === 1 ? "Antwort" : "Antworten"}
      {multiple && (circular ? ` · ${votes} ${votes === 1 ? "Stimme" : "Stimmen"}` : " · Mehrfachauswahl")}
      {multiple && circular && valueLabels !== "count" && " · Anteile nach Stimmen"}
    </figcaption>
  </figure>;
}

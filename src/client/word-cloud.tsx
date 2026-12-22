import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LiveState } from "../shared/model";
import { placeCloudWords } from "./word-cloud-layout";

type Word = NonNullable<LiveState["results"]>["words"][number];
type CloudLayout = NonNullable<ReturnType<typeof placeCloudWords>> & {
  sample: Word[]; sizes: number[]; area: { width: number; height: number }; transition?: boolean;
};
type WordActions = { hide: (term: string, button: HTMLButtonElement) => void; pending: boolean };
const maxCloudWords = 80;

function wordSizes(words: readonly Word[], width: number, height: number, scale: number) {
  const highest = words[0].count;
  const lowest = words.at(-1)!.count;
  const largest = Math.min(92, width * .13, height * .38);
  const smallest = Math.min(largest, Math.max(14, Math.min(24, width * .027)));
  const baseline = words.length === 1 ? 1 : Math.max(0, .62 - words.length * .058);
  const spread = Math.max(1, highest - lowest);
  return words.map(({ count }) => {
    const weight = baseline + (1 - baseline) * Math.sqrt((count - lowest) / spread);
    return smallest + (largest - smallest) * weight * scale;
  });
}

function voteLabel(count: number) {
  return `${count.toLocaleString("de-DE")} ${count === 1 ? "Stimme" : "Stimmen"}`;
}

function keepWordPositions(layout: CloudLayout, previous: CloudLayout | undefined): CloudLayout {
  const { width, height } = layout.area;
  if (!previous || previous.area.width !== width || previous.area.height !== height) return layout;
  const oldPositions = new Map(previous.boxes.map((box, index) => [previous.sample[index].text, { box, index }]));
  const entries = layout.boxes.map((box, index) => ({ box, word: layout.sample[index], size: layout.sizes[index],
    old: oldPositions.get(layout.sample[index].text) }));
  if (!entries.some(({ old }) => old)) return layout;

  // Keep the most frequent terms selected, then make room around the words already on screen.
  entries.sort((a, b) => (a.old?.index ?? oldPositions.size) - (b.old?.index ?? oldPositions.size));
  const measurements = entries.map(({ box }) => ({ width: box.width, height: box.height }));
  const positions = entries.map(({ old }) => old && ({
    x: old.box.x + old.box.width / 2,
    y: old.box.y + (old.box.height + height - previous.height) / 2,
  }));
  const placement = placeCloudWords(measurements, layout.area, positions);
  if (!placement || placement.boxes.length !== entries.length) return layout;
  return { ...placement, area: layout.area, sample: entries.map(({ word }) => word), sizes: entries.map(({ size }) => size) };
}

export function WordCloud({ words, projector, print, actions }: {
  words: Word[]; projector?: boolean; print?: boolean; actions?: WordActions;
}) {
  const ranked = useMemo(() => [...words].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "de")), [words]);
  return print ? <ul className="word-cloud" role="list">
    {ranked.map(({ text, count }) => <li key={text} dir="auto" style={{ fontSize: `${Math.min(2.6, 1 + Math.log2(count) * .4)}rem` }}>
      {text} <span className="sr-only">({voteLabel(count)})</span>
    </li>)}
  </ul> : <PackedCloud words={ranked} projector={projector} actions={actions} />;
}

function WordLabel({ text, count, actions, children }: Word & { children: ReactNode; actions?: WordActions }) {
  if (!actions) return children;
  return <button className="cloud-hide-word" type="button" aria-label={`„${text}“ ausblenden`}
    aria-description={voteLabel(count)} aria-disabled={actions.pending || undefined}
    onClick={(event) => { if (!actions.pending) actions.hide(text, event.currentTarget); }}>{children}</button>;
}

function PackedCloud({ words, projector, actions }: { words: Word[]; projector?: boolean; actions?: WordActions }) {
  const measure = useRef<HTMLDivElement>(null);
  const nextSample = useMemo(() => words.slice(0, maxCloudWords), [words]);
  const [sample, setSample] = useState(nextSample);
  const [layout, setLayout] = useState<CloudLayout>();
  const [showAll, setShowAll] = useState(false);
  if (nextSample !== sample && (nextSample.length !== sample.length || nextSample.some(({ text, count }, index) =>
    sample[index].text !== text || sample[index].count !== count))) setSample(nextSample);

  useLayoutEffect(() => {
    const element = measure.current;
    if (!element || sample.length === 0) return;
    const labels = Array.from(element.children) as HTMLElement[];
    let measuredWidth = 0;
    let measuredHeight = 0;
    const resize = (resultsChanged = false) => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height || (width === measuredWidth && height === measuredHeight)) return;
      measuredWidth = width;
      measuredHeight = height;
      const desiredTerms = Math.min(sample.length, Math.max(7, Math.floor(width * height / 13_000)));
      let best: CloudLayout | undefined;
      for (const scale of [1, .82, .64, .46]) {
        const sizes = wordSizes(sample, width, height, scale);
        labels.forEach((label, index) => { label.style.fontSize = `${sizes[index]}px`; });
        const placement = placeCloudWords(labels.map((label) => {
          const bounds = label.getBoundingClientRect();
          return { width: Math.min(width, Math.ceil(bounds.width)), height: Math.ceil(bounds.height) };
        }), { width, height });
        if (placement && (!best || placement.boxes.length > best.boxes.length)) best = { sample, sizes, area: { width, height }, ...placement };
        if (best && best.boxes.length >= desiredTerms) break;
      }
      setLayout((previous) => best && {
        ...keepWordPositions(best, previous),
        transition: resultsChanged && previous?.area.width === width && previous.area.height === height,
      });
    };
    resize(true);
    const observer = new ResizeObserver(() => resize());
    observer.observe(element);
    let current = true;
    if (document.fonts.status === "loading") void document.fonts.ready.then(() => {
      if (!current) return;
      measuredWidth = 0;
      resize();
    });
    return () => { current = false; observer.disconnect(); };
  }, [sample]);

  const displayed = (layout?.sample ?? sample).slice(0, layout?.boxes.length);
  const remaining = Math.max(0, words.length - displayed.length);
  return <div className="word-cloud-frame">
    <div className="word-cloud-metrics" ref={measure} aria-hidden="true">
      {sample.map(({ text }) => <span key={text} dir="auto">{text}</span>)}
    </div>
    <ul className="word-cloud" role="list" aria-label="Wortwolke" data-packed={layout ? true : undefined}
      data-transition={layout?.transition && !actions ? true : undefined} data-moderating={actions ? true : undefined}
      style={layout ? { height: layout.height } : undefined}>
      {displayed.map(({ text, count }, index) => {
        const box = layout?.boxes[index];
        return <li key={text} dir="auto" title={voteLabel(count)} style={box ? {
          translate: `${box.x}px ${box.y}px`, width: box.width, fontSize: layout?.sizes[index],
        } : { fontSize: `${Math.min(3.2, 1 + Math.log2(count) * .55)}rem` }}>
          <WordLabel text={text} count={count} actions={actions}>
            {text} <span className="sr-only">({voteLabel(count)})</span>
          </WordLabel>
        </li>;
      })}
    </ul>
    {remaining > 0 && (projector ? <p className="muted word-cloud-summary">{displayed.length} von {words.length} Begriffen</p>
      : <details className="word-cloud-terms" onToggle={(event) => setShowAll(event.currentTarget.open)}>
        <summary>Alle {words.length} Begriffe anzeigen</summary>
        {showAll && <ol>{words.map(({ text, count }) => <li key={text}>
          <WordLabel text={text} count={count} actions={actions}><span dir="auto">{text}</span></WordLabel>
          <small>{voteLabel(count)}</small>
        </li>)}</ol>}
      </details>)}
  </div>;
}

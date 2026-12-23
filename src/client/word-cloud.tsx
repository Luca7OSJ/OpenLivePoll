import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LiveState } from "../shared/model";
import { placeCloudWords } from "./word-cloud-layout";

type Word = NonNullable<LiveState["results"]>["words"][number];
type Size = { width: number; height: number };
type CloudItem = { word: Word; fontSize: number; angle: number; label: Size };
type CloudLayout = NonNullable<ReturnType<typeof placeCloudWords>> & { items: CloudItem[]; area: Size; transition?: boolean };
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

function textHash(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash ^ (hash >>> 15)) >>> 0;
}

function angleFits(angle: number, label: Size, area: Size) {
  if (Math.abs(angle) === 90) return label.width <= area.height * .45;
  return angle === 0 || label.width <= area.width * .45;
}

/** Gives a term the same lean on every screen. The most frequent term and long terms start out horizontal. */
function wordAngle(text: string, rank: number, label: Size, area: Size) {
  if (rank === 0) return 0;
  const variant = textHash(text) % 16;
  const angle = variant < 3 ? -90 : variant < 5 ? 90 : variant < 10 ? (variant % 2 ? -8 : 8) : 0;
  return angleFits(angle, label, area) ? angle : 0;
}

function rotatedSize({ width, height }: Size, angle: number, area: Size): Size {
  const cos = Math.abs(Math.cos(angle * Math.PI / 180));
  const sin = Math.abs(Math.sin(angle * Math.PI / 180));
  return { width: Math.min(area.width, Math.ceil(width * cos + height * sin)), height: Math.ceil(width * sin + height * cos) };
}

/** Pulls each term towards its own side of the cloud. */
function wordDrift(text: string, area: Size) {
  const direction = (textHash(text) >>> 4) % 360 * Math.PI / 180;
  return { x: Math.cos(direction) * area.width * .16, y: Math.sin(direction) * area.height * .16 };
}

function voteLabel(count: number) {
  return `${count.toLocaleString("de-DE")} ${count === 1 ? "Stimme" : "Stimmen"}`;
}

function keepWordPositions(layout: CloudLayout, previous: CloudLayout | undefined): CloudLayout {
  const { width, height } = layout.area;
  if (!previous || previous.area.width !== width || previous.area.height !== height) return layout;
  const oldPositions = new Map(previous.boxes.map((box, index) => [previous.items[index].word.text, { box, index }]));
  const entries = layout.boxes.map((_, index) => {
    const old = oldPositions.get(layout.items[index].word.text);
    const angle = old && previous.items[old.index].angle;
    // A term turns only when its new size no longer fits its current direction.
    const item = { ...layout.items[index] };
    if (angle !== undefined && angleFits(angle, item.label, layout.area)) item.angle = angle;
    return { item, old };
  });
  if (!entries.some(({ old }) => old)) return layout;

  // Keep the most frequent terms selected, then make room around the words already on screen.
  entries.sort((a, b) => (a.old?.index ?? oldPositions.size) - (b.old?.index ?? oldPositions.size));
  const measurements = entries.map(({ item }) => rotatedSize(item.label, item.angle, layout.area));
  const positions = entries.map(({ old }) => old && ({
    x: old.box.x + old.box.width / 2,
    y: old.box.y + (old.box.height + height - previous.height) / 2,
  }));
  const items = entries.map(({ item }) => item);
  const placement = placeCloudWords(measurements, layout.area, positions, items.map(({ word }) => wordDrift(word.text, layout.area)));
  if (!placement || placement.boxes.length !== entries.length) return layout;
  return { ...placement, area: layout.area, items };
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
        const area = { width, height };
        const items = labels.map((element, index): CloudItem => {
          const bounds = element.getBoundingClientRect();
          const label = { width: Math.min(width, Math.ceil(bounds.width)), height: Math.ceil(bounds.height) };
          return { word: sample[index], fontSize: sizes[index], angle: wordAngle(sample[index].text, index, label, area), label };
        });
        // Narrow areas may only hold enough terms when they are packed tightly and horizontally.
        for (const varied of [true, false]) {
          if (best && best.boxes.length >= desiredTerms) break;
          const arranged = varied ? items : items.map((item) => ({ ...item, angle: 0 }));
          const placement = placeCloudWords(arranged.map(({ label, angle }) => rotatedSize(label, angle, area)), area, undefined,
            varied ? arranged.map(({ word }) => wordDrift(word.text, area)) : undefined);
          if (placement && (!best || placement.boxes.length > best.boxes.length)) best = { items: arranged, area, ...placement };
        }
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

  const displayed = layout ? layout.boxes.map((_, index) => layout.items[index].word) : sample;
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
        const item = layout?.items[index];
        return <li key={text} dir="auto" title={voteLabel(count)} style={box && item ? {
          translate: `${box.x + (box.width - item.label.width) / 2}px ${box.y + (box.height - item.label.height) / 2}px`,
          rotate: `${item.angle}deg`, width: item.label.width, fontSize: item.fontSize,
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

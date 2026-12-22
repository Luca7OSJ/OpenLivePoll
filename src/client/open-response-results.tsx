import { useEffect, useRef, useState } from "react";
import { openResponseLayouts, type OpenResponseLayout } from "../shared/model";

const layoutLabels = {
  list: "Liste",
  cards: "Karten",
  stream: "Karten mit automatischem Scrollen",
} satisfies Record<OpenResponseLayout, string>;

export function OpenResponseLayoutSelect({ layout, change, disabled }: {
  layout?: OpenResponseLayout; change: (layout: OpenResponseLayout) => void; disabled?: boolean;
}) {
  return <label>Darstellung der Antworten
    <select value={layout ?? "list"} disabled={disabled} onChange={(event) => change(event.target.value as OpenResponseLayout)}>
      {openResponseLayouts.map((option) => <option key={option} value={option}>{layoutLabels[option]}</option>)}
    </select>
  </label>;
}

export function OpenResponseResults({ texts, layout = "list", projector }: {
  texts: string[]; layout?: OpenResponseLayout; projector?: boolean;
}) {
  const [following, setFollowing] = useState(true);
  const listRef = useRef<HTMLUListElement>(null);
  const canFollow = projector && layout === "stream";
  const latest = texts.at(-1);
  const count = texts.length;

  useEffect(() => {
    const list = listRef.current;
    if (!canFollow || !following || !list) return;
    list.scrollTo({ top: list.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [canFollow, following, latest, count]);

  function toggleFollowing() {
    const list = listRef.current;
    if (following && list) list.scrollTo({ top: list.scrollTop, behavior: "auto" });
    setFollowing(!following);
  }

  const occurrences = new Map<string, number>();
  const list = <ul ref={canFollow ? listRef : undefined} className="open-results" data-layout={layout}
    role="list" aria-label="Freitextantworten" tabIndex={canFollow ? 0 : undefined}>
    {texts.map((text) => {
      const position = (occurrences.get(text) ?? 0) + 1;
      occurrences.set(text, position);
      return <li key={`${position}:${text}`} dir="auto">{text}</li>;
    })}
  </ul>;
  return canFollow ? <div className="open-results-follow">
    {list}
    <button className="button quiet small" type="button" aria-pressed={following} onClick={toggleFollowing}>
      Neuen Beiträgen folgen
    </button>
  </div> : list;
}

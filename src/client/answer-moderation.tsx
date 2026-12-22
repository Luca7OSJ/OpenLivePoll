import { useRef, useState } from "react";
import { IconEyeOff } from "@tabler/icons-react";
import { normalizeWord, type LiveState, type TextStatus } from "../shared/model";
import { statusLabels, type RoomAction } from "./live-questions";
import { WordCloud } from "./word-cloud";

type Answers = NonNullable<LiveState["moderation"]>;
type Props = { entries: Answers; index: number; pending: boolean; action: RoomAction };
type Term = { id: string; label: string; key: string; totals: Record<TextStatus, number> };

const statuses = [["pending", "Zu prüfen"], ["visible", "Freigegeben"], ["hidden", "Ausgeblendet"]] as const;
const filters = [["all", "Alle"], ...statuses] as const;
type Filter = typeof filters[number][0];
const moderationPanel = "room-answer-moderation";

export function HostWordCloud({ words, entries, index, pending, action }: Props & { words: NonNullable<LiveState["results"]>["words"] }) {
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const visible = new Map(entries.filter(({ status }) => status === "visible").map(({ id, body }) => [normalizeWord(body), id]));
  const hasHiddenWords = entries.some(({ status }) => status === "hidden");

  async function hide(text: string, button: HTMLButtonElement) {
    const id = visible.get(text);
    if (!id) return;
    setNotice("");
    const hidden = await action(`/words/${id}`, "PATCH", { index, action: "hide" });
    if (!hidden) return;
    setNotice(`„${text}“ ausgeblendet.`);
    if (document.activeElement === button || document.activeElement === document.body) toggle.current?.focus();
  }

  return <>
    {(words.length > 0 || editing || hasHiddenWords) && <div className="cloud-edit-tools" role="group" aria-label="Wortwolke bearbeiten">
      {(words.length > 0 || editing) && <button ref={toggle} className="button quiet small" type="button" aria-pressed={editing}
        onClick={() => setEditing(!editing)}><IconEyeOff size={16} aria-hidden="true" /> Begriffe ausblenden</button>}
      {hasHiddenWords && <a className="button quiet small" href={`#${moderationPanel}`}>Antworten moderieren</a>}
    </div>}
    <span className="sr-only" role="status">{notice}</span>
    {words.length > 0 ? <WordCloud words={words} actions={editing ? { hide: (text, button) => void hide(text, button), pending } : undefined} />
      : <p className="stage-note">Es gibt noch keine freigegebenen Antworten.</p>}
  </>;
}

export function AnswerModeration({ entries, index, pending, action, cloud, reviewFirst, filterActive }: Props & {
  cloud: boolean; reviewFirst: boolean; filterActive?: boolean;
}) {
  return <section className="live-panel moderation" id={moderationPanel} tabIndex={-1} aria-label="Antworten moderieren">
    <h2>Antworten moderieren</h2>
    <p className="muted qa-empty">{reviewFirst ? "Beiträge erscheinen nach der Freigabe in den Ergebnissen."
      : filterActive ? "Beiträge ohne Filtertreffer erscheinen direkt."
        : "Neue Beiträge erscheinen direkt in den Ergebnissen. Du kannst sie hier ausblenden."}
      {filterActive && " Treffer des Wortfilters bleiben ausgeblendet und können hier freigegeben werden."}</p>
    {entries.length === 0 ? <p className="muted">Es liegen noch keine Antworten vor.</p> : cloud
      ? <WordModeration entries={entries} index={index} pending={pending} action={action} />
      : entries.map(({ id, body, status }) => <article key={id} className="question">
        <p>{body}</p><small>{statusLabels[status]}</small>
        <div className="actions">
          {status !== "visible" && <button className="button outline small" disabled={pending}
            onClick={() => void action(`/answers/${id}`, "PATCH", { index, status: "visible" })}>Antwort freigeben</button>}
          {status !== "hidden" && <button className="button quiet small" disabled={pending}
            onClick={() => void action(`/answers/${id}`, "PATCH", { index, status: "hidden" })}>Antwort ausblenden</button>}
        </div>
      </article>)}
  </section>;
}

function WordModeration({ entries, index, pending, action }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const termMap = new Map<string, Term>();
  for (const { id, body, status } of entries) {
    const key = normalizeWord(body);
    const existing = termMap.get(key);
    if (existing) {
      existing.totals[status]++;
      if (body !== existing.label) existing.label = key;
    }
    else termMap.set(key, { id, key, label: body, totals: { pending: 0, visible: 0, hidden: 0, [status]: 1 } });
  }
  const terms = [...termMap.values()].sort((a, b) =>
    Number(b.totals.pending > 0) - Number(a.totals.pending > 0) || a.key.localeCompare(b.key, "de"));
  const search = normalizeWord(query);
  const matches = terms.filter(({ key }) => key.includes(search));
  const shown = matches.filter(({ totals }) => filter === "all" || totals[filter] > 0);

  return <>
    {terms.length > 1 && <>
      <label className="word-moderation-search">Begriffe suchen
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="moderation-filters" role="group" aria-label="Begriffe filtern">
        {filters.map(([id, label]) => <button key={id} type="button" className="button small outline"
          aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {label} <span>{id === "all" ? matches.length : matches.filter(({ totals }) => totals[id] > 0).length}</span>
        </button>)}
      </div>
    </>}
    {shown.length === 0 && <p className="muted qa-empty" role="status">Keine passenden Begriffe.</p>}
    {shown.map(({ id, key, label, totals }) => {
      const moderate = (next: "approve" | "hide" | "restore") => void action(`/words/${id}`, "PATCH", { index, action: next });
      return <article className="question word-moderation-row" key={key} aria-label={label}>
        <p>{label}</p>
        <small>{statuses.flatMap(([status, name]) =>
          totals[status] ? [`${totals[status]} ${name.toLocaleLowerCase("de")}`] : []).join(" · ")}</small>
        <div className="actions">
          {totals.pending > 0 && <button className="button outline small" disabled={pending} onClick={() => moderate("approve")}>
            {totals.pending === 1 ? "Antwort freigeben" : `${totals.pending} Antworten freigeben`}
          </button>}
          {totals.visible + totals.pending > 0 && <button className="button quiet small" disabled={pending} onClick={() => moderate("hide")}>Begriff ausblenden</button>}
          {totals.hidden > 0 && <button className="button outline small" disabled={pending} onClick={() => moderate("restore")}>
            {totals.hidden === 1 ? "Antwort wieder freigeben" : `${totals.hidden} Antworten wieder freigeben`}
          </button>}
        </div>
      </article>;
    })}
  </>;
}

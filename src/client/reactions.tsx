import { IconCat, IconHeart, IconQuestionMark, IconThumbDown, IconThumbUp } from "@tabler/icons-react";
import { reactionKinds, reactionLabels, type ReactionKind, type ReactionTotal } from "../shared/reactions";

const reactionIcons = {
  heart: IconHeart,
  question: IconQuestionMark,
  "thumb-up": IconThumbUp,
  "thumb-down": IconThumbDown,
  cat: IconCat,
};

export function ReactionSettings({ selected, change }: { selected?: ReactionKind[]; change: (selected: ReactionKind[]) => void }) {
  return <fieldset className="reaction-settings">
    <legend>Publikumsreaktionen</legend>
    <div className="reaction-settings-options">
      {reactionKinds.map((kind) => {
        const Icon = reactionIcons[kind];
        return <label key={kind} className="inline-check">
          <input type="checkbox" checked={selected?.includes(kind) ?? false} onChange={(event) => {
            const enabled = event.target.checked;
            change(reactionKinds.filter((option) => option === kind ? enabled : selected?.includes(option) === true));
          }} />
          <Icon size={18} aria-hidden="true" /> {reactionLabels[kind]}
        </label>;
      })}
    </div>
  </fieldset>;
}

export function ReactionButtons({ options, selected, pending, change }: {
  options: ReactionKind[]; selected: ReactionKind[]; pending: boolean; change: (kind: ReactionKind, selected: boolean) => void;
}) {
  return <fieldset className="reaction-actions">
    <legend>Reagieren</legend>
    <div className="reaction-buttons">
      {options.map((kind) => {
        const active = selected.includes(kind);
        const Icon = reactionIcons[kind];
        return <button key={kind} type="button" className="icon-button reaction-button" aria-label={reactionLabels[kind]}
          title={reactionLabels[kind]} aria-pressed={active} disabled={pending} onClick={() => change(kind, !active)}>
          <Icon size={21} aria-hidden="true" />
        </button>;
      })}
    </div>
  </fieldset>;
}

export function ReactionTotals({ totals }: { totals: ReactionTotal[] }) {
  if (!totals.length) return null;
  return <div className="reaction-totals" role="group" aria-label="Publikumsreaktionen">
    {reactionKinds.map((kind) => {
      const total = totals.find((item) => item.kind === kind);
      if (!total) return null;
      const Icon = reactionIcons[kind];
      return <span key={kind}><span key={total.count} className="reaction-total">
        <Icon size={20} aria-hidden="true" />
        <strong><span className="sr-only">{reactionLabels[kind]} </span>{total.count}</strong>
      </span></span>;
    })}
  </div>;
}

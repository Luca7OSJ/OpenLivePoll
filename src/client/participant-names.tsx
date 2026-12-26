import { useId, useState, type FormEvent } from "react";
import {
  IconAlien, IconBat, IconButterfly, IconCactus, IconCat, IconDeer, IconDog, IconFish, IconGhost2, IconHorse, IconIceCream,
  IconMushroom, IconPencil, IconPlanet, IconRobot, IconRocket, IconSnowman, IconUfo, IconUserOff, IconUsers,
} from "@tabler/icons-react";
import { maxParticipantNameLength, participantLabel, participantNameSchema, type LiveState, type Participant } from "../shared/model";
import type { RoomAction } from "./live-questions";

// Lists without a common divisor give the first 136 participants different combinations.
const avatarIcons = [
  IconCat, IconRocket, IconFish, IconRobot, IconButterfly, IconCactus, IconDog, IconUfo, IconHorse, IconMushroom, IconGhost2,
  IconDeer, IconPlanet, IconBat, IconIceCream, IconAlien, IconSnowman,
];
const avatarColors = ["#2563eb", "#c2410c", "#15803d", "#a21caf", "#b45309", "#0f766e", "#be123c", "#6d28d9"];
const maxShownPlayers = 60;

export function Avatar({ number }: { number: number }) {
  const Icon = avatarIcons[(number - 1) % avatarIcons.length];
  return <span className="avatar" style={{ background: avatarColors[(number - 1) % avatarColors.length] }} aria-hidden="true"><Icon size="1.3em" stroke={1.8} /></span>;
}

/** Name entry in the participant view. `gate` replaces the slide until the requested name is there. */
export function ParticipantNameForm({ participant, waiting = false, gate = false, pending, action }: {
  participant: NonNullable<LiveState["participant"]>; waiting?: boolean; gate?: boolean; pending: boolean; action: RoomAction;
}) {
  const { mode, name } = participant;
  const [draft, setDraft] = useState<string>();
  const hint = useId();
  // An entry in progress stays open when the host moves on.
  const editing = gate || draft !== undefined || (waiting && !name);
  const text = draft ?? name ?? "";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await action("/participant", "PATCH", { name: text })) setDraft(undefined);
  }

  return <section className="live-panel participant-name" aria-label={mode === "required" ? "Dein Name" : "Dein Spitzname"}>
    {!editing ? <div className="participant-name-summary">
      <Avatar number={participant.number} /><strong>{participantLabel(participant)}</strong>
      <button className="button quiet small" type="button" onClick={() => setDraft(name ?? "")}>
        <IconPencil size={16} aria-hidden="true" /> {name ? "Namen ändern" : "Spitznamen wählen"}
      </button>
    </div> : <form className="stack" onSubmit={(event) => void save(event)}>
      <div className="participant-name-field">
        <Avatar number={participant.number} />
        <label>{mode === "required" ? "Dein Name" : "Dein Spitzname"}
          <input value={text} maxLength={maxParticipantNameLength} autoComplete={mode === "required" ? "name" : "off"} spellCheck={false} required
            aria-describedby={hint} onChange={(event) => setDraft(event.target.value)} /></label>
      </div>
      <p className="field-note" id={hint}>{mode === "required"
        ? "Der Host sieht deinen Namen bei deinen Antworten. In einem Quiz steht er auch in der Rangliste auf dem Beamer. Name und Antworten werden spätestens 30 Tage nach dem Ende der Sitzung gelöscht."
        : "Er erscheint auf dem Beamer und in der Quiz-Rangliste. Ohne Spitznamen bist du als Gast dabei."}</p>
      <div className="actions">
        <button className="button primary" type="submit" disabled={pending || !participantNameSchema.safeParse({ name: text }).success}>{gate ? "Weiter" : "Speichern"}</button>
        {draft !== undefined && !gate && !(waiting && !name) && <button className="button quiet" type="button" onClick={() => setDraft(undefined)}>Abbrechen</button>}
      </div>
    </form>}
  </section>;
}

export function PlayerWall({ players }: { players: Participant[] }) {
  if (!players.length) return <p className="stage-note">Noch ist niemand dabei.</p>;
  // Recent arrivals stay visible in a large group.
  const shown = players.slice(-maxShownPlayers);
  const more = players.length - shown.length;
  return <div className="player-wall" data-crowded={shown.length > 24 || undefined}>
    <p role="status"><IconUsers size={20} aria-hidden="true" /> {players.length} {players.length === 1 ? "Person ist" : "Personen sind"} dabei</p>
    <ul aria-label="Wer dabei ist">
      {shown.map((player) => <li key={player.number}><Avatar number={player.number} /><span>{participantLabel(player)}</span></li>)}
      {more > 0 && <li className="player-wall-more">und {more} weitere</li>}
    </ul>
  </div>;
}

export function HostParticipants({ participants, pending, action }: { participants: Participant[]; pending: boolean; action: RoomAction }) {
  return <details className="live-panel host-participants">
    <summary><IconUsers size={18} aria-hidden="true" /> Teilnehmende <span>({participants.length})</span></summary>
    {!participants.length && <p className="muted">Noch ist niemand dabei.</p>}
    <ul>{participants.map((participant) => <li key={participant.number}>
      <Avatar number={participant.number} /><span>{participantLabel(participant)}</span>
      {participant.name && <button className="button quiet small" type="button" disabled={pending} aria-label={`Namen „${participant.name}“ zurücksetzen`}
        onClick={() => void action(`/participants/${participant.number}/reset-name`, "POST")}>
        <IconUserOff size={16} aria-hidden="true" /> Zurücksetzen
      </button>}
    </li>)}</ul>
  </details>;
}

import { maxParticipantInfoLength, supportsParticipantInfo, type LiveSlide } from "../shared/model";

export function ParticipantInfoInput({ value, change, hideLabel }: { value?: string; change: (text: string) => void; hideLabel?: boolean }) {
  return <label><span className={hideLabel ? "sr-only" : undefined}>Hinweis für Teilnehmende</span>
    <textarea value={value ?? ""} maxLength={maxParticipantInfoLength} rows={3}
      placeholder="Beispiel oder kurze Antwortanleitung" onChange={(event) => change(event.target.value)} />
  </label>;
}

export function ParticipantInfo({ slide, disclose }: { slide: LiveSlide; disclose?: boolean }) {
  const text = supportsParticipantInfo(slide.type) ? slide.participantInfo?.trim() : undefined;
  if (!text) return null;
  const paragraph = <p className="participant-info">{text}</p>;
  return disclose ? <details className="participant-info-disclosure">
    <summary>Hinweis zur Frage</summary>
    {paragraph}
  </details> : paragraph;
}

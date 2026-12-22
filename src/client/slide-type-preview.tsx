import { IconCheck } from "@tabler/icons-react";

export type SlideTypePreviewKind = "choice" | "multiple" | "cloud" | "open";

export function SlideTypePreview({ kind }: { kind: SlideTypePreviewKind }) {
  if (kind === "choice") return <span className="slide-type-preview preview-mini-bars" aria-hidden="true">
    <span><span /></span><span><span /></span><span><span /></span>
  </span>;
  if (kind === "multiple") return <span className="slide-type-preview preview-mini-options" aria-hidden="true">
    <span><IconCheck size={12} /><span className="preview-mini-option-label" /></span>
    <span><IconCheck size={12} /><span className="preview-mini-option-label" /></span>
    <span><span /><span className="preview-mini-option-label" /></span>
  </span>;
  if (kind === "cloud") return <span className="slide-type-preview preview-mini-cloud" aria-hidden="true">
    <span>Praxis</span><strong>Ideen</strong><span>Fragen</span><span>Austausch</span>
  </span>;
  return <span className="slide-type-preview preview-mini-responses" aria-hidden="true">
    <span>Mehr Zeit für Fragen</span><span>Kleinere Gruppen</span>
  </span>;
}

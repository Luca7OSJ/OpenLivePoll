import { useId, useState, type ReactNode } from "react";
import { IconCheck } from "@tabler/icons-react";
import { imageCoordinateMax, inTarget, slidePictureId, type AnswerValue, type ImagePoint, type ImageRegion, type LiveSlide, type LiveState, type PinResult, type PinSlide, type Viewer } from "../shared/model";
import { AnswerForm } from "./survey-polls";
import { ErrorText } from "./ui";

type FinishingImageAccess = { index: number; ticket: string; entry?: number };

export function imageUrl(id: string, room?: string, viewer?: Viewer, answer?: FinishingImageAccess) {
  if (!room) return `/api/images/${id}`;
  const url = `/api/live/${room}/images/${id}?view=${viewer ?? "guest"}`;
  if (!answer) return url;
  return `${url}&slide=${answer.index}&ticket=${answer.ticket}${answer.entry ? `&entry=${answer.entry}` : ""}`;
}

export function imageSource(slide?: LiveSlide | null, room?: string, viewer?: Viewer, answer?: FinishingImageAccess) {
  const imageId = slidePictureId(slide);
  return imageId ? imageUrl(imageId, room, viewer, answer) : undefined;
}

export function SlidePicture({ slide, source, overlay, hideCaption }: {
  slide: { imageAlt: string; caption?: string }; source?: string; overlay?: ReactNode; hideCaption?: boolean;
}) {
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  if (!source) return null;
  return <figure className="slide-picture">
    <div className="picture-frame">
      <img src={source} alt={slide.imageAlt} draggable={false} onLoad={() => { setLoaded(source); setFailed(undefined); }}
        onError={() => { setFailed(source); setLoaded(undefined); }} />
      {loaded === source && overlay}
    </div>
    {failed === source && <ErrorText>Das Bild konnte nicht geladen werden.</ErrorText>}
    {slide.caption && !hideCaption && <figcaption>{slide.caption}</figcaption>}
  </figure>;
}

const center = { x: imageCoordinateMax / 2, y: imageCoordinateMax / 2 };
const clamp = (value: number) => Math.max(0, Math.min(imageCoordinateMax, Math.round(value)));
const percent = (coordinate: number) => coordinate / imageCoordinateMax * 100;
const numberFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
export const pointLabel = ({ x, y }: ImagePoint) => `${numberFormat.format(percent(x))} % von links, ${numberFormat.format(percent(y))} % von oben`;

export function PicturePicker({ label, hint, point, pick, move }: {
  label: string; hint: string; point?: ImagePoint; pick: (point: ImagePoint) => void; move: (point: ImagePoint) => void;
}) {
  return <button type="button" className="picture-picker" aria-label={label} aria-describedby={hint}
    onClick={(event) => {
      if (event.detail === 0) { pick(point ?? center); return; }
      const bounds = event.currentTarget.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      pick({ x: clamp((event.clientX - bounds.left) / bounds.width * imageCoordinateMax),
        y: clamp((event.clientY - bounds.top) / bounds.height * imageCoordinateMax) });
    }} onKeyDown={(event) => {
      const offset = event.shiftKey ? imageCoordinateMax / 10 : imageCoordinateMax / 100;
      const dx = event.key === "ArrowLeft" ? -offset : event.key === "ArrowRight" ? offset : 0;
      const dy = event.key === "ArrowUp" ? -offset : event.key === "ArrowDown" ? offset : 0;
      if (!dx && !dy) return;
      event.preventDefault();
      const origin = point ?? center;
      move({ x: clamp(origin.x + dx), y: clamp(origin.y + dy) });
    }} />;
}

export function PictureMark({ point, count }: { point: ImagePoint; count?: number }) {
  return <span className="picture-mark" aria-hidden="true" style={{ left: `${percent(point.x)}%`, top: `${percent(point.y)}%` }}>
    {count && count > 1 ? count : null}
  </span>;
}

export function PictureTarget({ region }: { region: ImageRegion }) {
  return <span className="picture-target" aria-hidden="true" style={{ left: `${percent(region.left)}%`, top: `${percent(region.top)}%`,
    width: `${percent(region.right - region.left)}%`, height: `${percent(region.bottom - region.top)}%` }} />;
}

export function PinAnswer({ slide, source, state, pending, timedOut, send }: {
  slide: PinSlide; source?: string; state: LiveState; pending: boolean; timedOut: boolean; send: (value: AnswerValue) => Promise<boolean>;
}) {
  const [point, setPoint] = useState<ImagePoint>();
  const [sent, setSent] = useState(false);
  const hint = useId();
  const chosen = state.ownPin ?? point;
  const submitted = sent || state.submitted;
  const canAnswer = !submitted && state.acceptsAnswers && !timedOut;
  const showTarget = state.revealed && slide.target;
  const picture = <SlidePicture slide={slide} source={source} overlay={<>
    {showTarget && <PictureTarget region={showTarget} />}
    {chosen && <PictureMark point={chosen} />}
    {canAnswer && <PicturePicker label="Markierung im Bild setzen" hint={hint} point={point} pick={setPoint} move={setPoint} />}
  </>} />;
  if (!canAnswer) return <div className="answer-summary">
    {!state.results && picture}
    {submitted ? <p className="feedback success" role="status"><IconCheck size={18} aria-hidden="true" /> Markierung gespeichert</p>
      : <p className="stage-note">Die Abstimmung ist geschlossen.</p>}
    {submitted && chosen && showTarget && <p>{inTarget(chosen, showTarget) ? "Deine Markierung liegt im Zielbereich." : "Deine Markierung liegt außerhalb des Zielbereichs."}</p>}
  </div>;
  return <AnswerForm pending={pending} value={point ? [point.x, point.y] : undefined} send={async (value) => {
    if (await send(value)) setSent(true);
  }}>
    <p id={hint} className="field-note">Tippe auf das Bild oder verschiebe deine Markierung mit den Pfeiltasten.</p>
    {picture}
    <p className="muted result-total" role="status">{point ? pointLabel(point) : "Noch keine Markierung gesetzt."}</p>
  </AnswerForm>;
}

export function PinResults({ slide, source, total, pins, revealed }: {
  slide: PinSlide; source?: string; total: number; pins?: PinResult; revealed: boolean;
}) {
  return <div className="results">
    <SlidePicture slide={slide} source={source} overlay={<>
      {revealed && slide.target && <PictureTarget region={slide.target} />}
      {pins?.positions.map((point) => <PictureMark key={`${point.x},${point.y}`} point={point} count={point.count} />)}
    </>} />
    <p className="muted result-total">{total} {total === 1 ? "Markierung" : "Markierungen"}
      {revealed && pins?.matched !== undefined && ` · ${pins.matched} im Zielbereich`}
    </p>
    {Boolean(pins?.positions.length) && <ul className="sr-only" aria-label="Positionen im Bild">
      {pins!.positions.map((point) => <li key={`${point.x},${point.y}`}>{pointLabel(point)} · {point.count} {point.count === 1 ? "Markierung" : "Markierungen"}</li>)}
    </ul>}
  </div>;
}

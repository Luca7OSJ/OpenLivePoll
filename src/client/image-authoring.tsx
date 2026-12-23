import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { IconPhotoPlus } from "@tabler/icons-react";
import { maxImageUploadBytes, type ImagePoint, type ImageRegion, type MediaSlide, type PinSlide, type PromptImage } from "../shared/model";
import { message, uploadImage } from "./api";
import { imageSource, imageUrl, PictureMark, PicturePicker, PictureTarget, pointLabel, SlidePicture } from "./image-poll";
import { ErrorText } from "./ui";

function TargetEditor({ slide, change }: { slide: PinSlide; change: (region?: ImageRegion) => void }) {
  const [editing, setEditing] = useState(false);
  const [first, setFirst] = useState<ImagePoint>();
  const [cursor, setCursor] = useState<ImagePoint>();
  const [error, setError] = useState("");
  const hint = useId();
  const source = imageSource(slide);

  function reset() {
    setFirst(undefined);
    setCursor(undefined);
    setError("");
    setEditing(false);
  }

  function choose(next: ImagePoint) {
    setError("");
    if (!first) { setFirst(next); setCursor(next); return; }
    if (first.x === next.x || first.y === next.y) {
      setError("Setze die zweite Ecke diagonal zur ersten.");
      return;
    }
    change({
      left: Math.min(first.x, next.x), right: Math.max(first.x, next.x),
      top: Math.min(first.y, next.y), bottom: Math.max(first.y, next.y),
    });
    reset();
  }

  return <div className="image-target-editor">
    <SlidePicture slide={slide} source={source} overlay={<>
      {slide.target && !editing && <PictureTarget region={slide.target} />}
      {editing && <>
        {first && <PictureMark point={first} />}
        {cursor && cursor !== first && <PictureMark point={cursor} />}
        <PicturePicker label={first ? "Zweite Ecke des Zielbereichs setzen" : "Erste Ecke des Zielbereichs setzen"}
          hint={hint} point={cursor} pick={choose} move={setCursor} />
      </>}
    </>} />
    {editing && <p id={hint} className="field-note" role="status">
      {first ? "Setze die gegenüberliegende Ecke." : "Setze die erste Ecke."}
      {" "}Mit den Pfeiltasten positionieren, mit Enter bestätigen.
      {cursor && ` ${pointLabel(cursor)}.`}
    </p>}
    <ErrorText>{error}</ErrorText>
    <div className="actions">
      {editing ? <button type="button" className="button quiet" onClick={reset}>Abbrechen</button> :
        <button type="button" className="button quiet" onClick={() => setEditing(true)}>
          {slide.target ? "Zielbereich ändern" : "Zielbereich festlegen"}
        </button>}
      {!editing && slide.target && <button type="button" className="button quiet" onClick={() => change(undefined)}>Zielbereich entfernen</button>}
    </div>
  </div>;
}

export function ImageFilePicker({ imageId, onUpload }: { imageId?: string; onUpload: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(onUpload);
  const request = useRef<AbortController | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => { latest.current = onUpload; }, [onUpload]);
  useEffect(() => () => request.current?.abort(), []);

  async function upload(file: File) {
    request.current?.abort();
    if (file.size > maxImageUploadBytes) { setUploading(false); setError("Verwende ein Bild mit höchstens 8 MB."); return; }
    setError("");
    setUploading(true);
    const controller = new AbortController();
    request.current = controller;
    try {
      const { id } = await uploadImage(file, controller.signal);
      // Render right away. A field edited before the next render would otherwise replace the slide without the new image.
      if (!controller.signal.aborted) flushSync(() => latest.current(id));
    } catch (failure) {
      if (!controller.signal.aborted) setError(message(failure));
    } finally {
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  return <>
    <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void upload(file);
    }} />
    <div className="actions">
      <button type="button" className="button outline" disabled={uploading} onClick={() => input.current?.click()}>
        <IconPhotoPlus size={17} aria-hidden="true" /> {imageId ? "Bild ersetzen" : "Bild auswählen"}
      </button>
      {uploading && <span role="status" className="muted">Bild wird hochgeladen …</span>}
    </div>
    <ErrorText>{error}</ErrorText>
  </>;
}

export function ImageAuthoring({ slide, change }: { slide: MediaSlide; change: (slide: MediaSlide) => void }) {
  return <div className="image-authoring">
    {slide.type === "pin" && slide.imageId
      ? <TargetEditor key={slide.imageId} slide={slide} change={(target) => change({ ...slide, target })} />
      : <SlidePicture slide={slide} source={imageSource(slide)} />}
    <ImageFilePicker imageId={slide.imageId} onUpload={(id) => {
      if (slide.type === "pin") change({ ...slide, imageId: id, target: slide.imageId === id ? slide.target : undefined });
      else change({ ...slide, imageId: id });
    }} />
    <label>Bildbeschreibung
      <input value={slide.imageAlt} maxLength={240} placeholder="Beschreibe kurz, was zu sehen ist"
        onChange={(event) => change({ ...slide, imageAlt: event.target.value })} />
    </label>
    {slide.type === "image" && slide.layout !== "full" && <label>{slide.layout === "side" ? "Bildtext" : "Bildunterschrift"}
      <input value={slide.caption ?? ""} maxLength={240} placeholder="Optional"
        onChange={(event) => change({ ...slide, caption: event.target.value })} />
    </label>}
  </div>;
}

export function PromptImageAuthoring({ image, change, descriptionRef }: {
  image?: PromptImage; change: (image?: PromptImage) => void; descriptionRef?: Ref<HTMLInputElement>;
}) {
  const [open, setOpen] = useState(Boolean(image));
  return <details className="prompt-image-editor" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Bild zur Frage</summary>
    <div className="image-authoring">
      {image && <SlidePicture slide={image} source={imageUrl(image.imageId)} />}
      <ImageFilePicker imageId={image?.imageId} onUpload={(imageId) => {
        if (image?.imageId !== imageId) change({ imageId, imageAlt: "", layout: image?.layout });
      }} />
      {image && <>
        <label>Bildbeschreibung
          <input ref={descriptionRef} value={image.imageAlt} maxLength={240} placeholder="Beschreibe kurz, was zu sehen ist"
            onChange={(event) => change({ ...image, imageAlt: event.target.value })} />
        </label>
        <label>Bildposition
          <select value={image.layout ?? "side"}
            onChange={(event) => change({ ...image, layout: event.target.value === "below" ? "below" : "side" })}>
            <option value="side">Neben der Frage</option>
            <option value="below">Unter der Frage</option>
          </select>
        </label>
        <button type="button" className="button quiet small" onClick={() => change(undefined)}>Bild entfernen</button>
      </>}
    </div>
  </details>;
}

import type { Ref } from "react";
import { imageLayouts, slideTitleAlignments, slideTitleSizes, type LiveSlide, type Slide } from "../shared/model";
import { SlidePicture } from "./image-poll";

const alignmentLabels = { start: "Links", center: "Mittig", end: "Rechts" };
const sizeLabels = { small: "Klein", regular: "Normal", large: "Groß" };
const imageLayoutLabels = { title: "Bild unter Titel", side: "Bild neben Text", full: "Nur Bild" };

export function slideLayout(slide: LiveSlide) {
  return {
    "data-title-align": slide.presentation?.titleAlignment,
    "data-title-size": slide.presentation?.titleSize,
    "data-image-layout": slide.type === "image" ? slide.layout : undefined,
  };
}

export function SlideTitleAndImage({ slide, as: Heading = "h2", id, headingRef, focusable, pictureSource }: {
  slide: LiveSlide; as?: "h1" | "h2" | "h3"; id?: string; headingRef?: Ref<HTMLHeadingElement>; focusable?: boolean; pictureSource?: string;
}) {
  const full = slide.type === "image" && slide.layout === "full";
  const heading = <Heading className={`stage-title${full ? " sr-only" : ""}`} id={id} ref={headingRef} tabIndex={focusable ? -1 : undefined}>{slide.title}</Heading>;
  if ("promptImage" in slide && slide.promptImage && pictureSource) {
    return <div className="question-with-picture" data-picture-layout={slide.promptImage.layout ?? "side"}>
      {heading}<SlidePicture slide={slide.promptImage} source={pictureSource} />
    </div>;
  }
  if (slide.type !== "image") return heading;
  if (slide.layout === "side") return <div className="image-slide-side">
    <div>{heading}{slide.caption && <p className="slide-body">{slide.caption}</p>}</div>
    <SlidePicture slide={slide} source={pictureSource} hideCaption />
  </div>;
  return <>{heading}<SlidePicture slide={slide} source={pictureSource} hideCaption={full} /></>;
}

export function SlideLayoutSettings({ slide, change }: { slide: Slide; change: (slide: Slide) => void }) {
  const full = slide.type === "image" && slide.layout === "full";
  return <details className="slide-layout-settings">
    <summary>Layout</summary>
    <div>
      {slide.type === "image" && <label>Bildlayout
        <select value={slide.layout ?? "title"} onChange={(event) => change({ ...slide, layout: event.target.value as typeof slide.layout })}>
          {imageLayouts.map((layout) => <option value={layout} key={layout}>{imageLayoutLabels[layout]}</option>)}
        </select>
      </label>}
      {!full && <>
        <label>Titel ausrichten
          <select value={slide.presentation?.titleAlignment ?? "start"} onChange={(event) => {
            const titleAlignment = event.target.value as (typeof slideTitleAlignments)[number];
            change({ ...slide, presentation: { ...slide.presentation, titleAlignment } });
          }}>
            {slideTitleAlignments.map((alignment) => <option value={alignment} key={alignment}>{alignmentLabels[alignment]}</option>)}
          </select>
        </label>
        <label>Titelgröße
          <select value={slide.presentation?.titleSize ?? "regular"} onChange={(event) => {
            const titleSize = event.target.value as (typeof slideTitleSizes)[number];
            change({ ...slide, presentation: { ...slide.presentation, titleSize } });
          }}>
            {slideTitleSizes.map((size) => <option value={size} key={size}>{sizeLabels[size]}</option>)}
          </select>
        </label>
      </>}
    </div>
  </details>;
}

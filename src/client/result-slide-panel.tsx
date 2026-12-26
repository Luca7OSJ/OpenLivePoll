import { useId, type Ref } from "react";
import { isPoll, slidePictureId } from "../shared/model";
import type { PresentationDesign } from "../shared/presentation-design";
import type { ResultSlideContent } from "../shared/shared-results";
import { readVideoUrl } from "../shared/video";
import { SlidePicture } from "./image-poll";
import { ResultComparison, Results } from "./live";
import { presentationSurface } from "./presentation-design";
import { ReactionTotals } from "./reactions";
import { slideLayout, SlideTitleAndImage } from "./slide-layout";
import { SlideIcon, slideDetails } from "./ui";
import { SlideVideo } from "./video-slide";
import { ParticipantInfo } from "./participant-info";
import { QuizLeaderboard } from "./quiz-leaderboard";

export function ResultSlidePanel({ data, design, image, headingRef, print, formTotal }: {
  data: ResultSlideContent; design?: PresentationDesign; image: (id: string) => string;
  headingRef?: Ref<HTMLHeadingElement>; print?: boolean; formTotal?: number;
}) {
  const heading = useId();
  const { slide } = data;
  const pictureId = slidePictureId(slide);
  const pictureSource = pictureId ? image(pictureId) : undefined;
  const video = print && slide.type === "video" && slide.videoUrl ? readVideoUrl(slide.videoUrl) : undefined;

  return <section className="live-panel" aria-labelledby={heading} {...presentationSurface(design, slide.presentation?.accent)} {...slideLayout(slide)}>
    <span className="slide-tag"><SlideIcon type={slide.type} /> {slideDetails[slide.type].label}</span>
    <SlideTitleAndImage slide={slide} id={heading} headingRef={headingRef} focusable={Boolean(headingRef)} pictureSource={pictureSource} />
    <ParticipantInfo slide={slide} />
    {slide.type === "text" && <p className="slide-body">{slide.body}</p>}
    {slide.type === "video" && (print ? video && <a className="report-video-link" href={video.watchUrl}>Video bei {video.provider} ansehen</a>
      : <SlideVideo key={data.index} videoUrl={slide.videoUrl} title={slide.title} />)}
    {slide.type === "instructions" && <p className="stage-note">Diese Sitzung ist beendet.</p>}
    {slide.type === "quiz-lobby" && <p className="stage-note">Hier haben sich die Teilnehmenden vor dem Quiz gesammelt.</p>}
    {slide.type === "compare" && <ResultComparison comparison={data.comparison} optionSource={image} design={design} print={print} />}
    {slide.type === "leaderboard" && <QuizLeaderboard entries={data.leaderboard} />}
    {slide.type === "pin" && !data.results && <SlidePicture slide={slide} source={pictureSource} />}
    {isPoll(slide.type) && (data.results ? <Results state={data} slide={slide} pictureSource={pictureSource} optionSource={image} print={print} />
      : formTotal !== undefined ? <p className="stage-note">{formTotal} {formTotal === 1 ? "Einsendung" : "Einsendungen"}. Einzelantworten sind im CSV-Export verfügbar.</p>
      : <p className="stage-note">Die Ergebnisse dieser Folie wurden in der Sitzung nicht freigegeben.</p>)}
    {data.questions && (data.questions.length ? <ul className="shared-questions">
      {data.questions.map(({ id, body, votes, answered }) => <li key={id}>
        <p>{body}</p><small>{votes} {votes === 1 ? "Stimme" : "Stimmen"}{answered && " · Beantwortet"}</small>
      </li>)}
    </ul> : <p className="stage-note">Es gibt keine freigegebenen Fragen auf dieser Folie.</p>)}
    {data.reactionTotals && <ReactionTotals totals={data.reactionTotals} />}
  </section>;
}

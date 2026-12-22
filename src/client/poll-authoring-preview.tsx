import { useId, useRef, useState } from "react";
import { IconChartBar, IconDeviceMobile } from "@tabler/icons-react";
import { answerEntryLimit, audienceSlide, isQuiz, isTextResponseSlide, type AnswerValue, type LiveState, type Slide, type TextFilterLanguage } from "../shared/model";
import { normalizeFormAnswer, type FormField, type FormFieldValue } from "../shared/form-fields";
import { imageSource } from "./image-poll";
import { GuestAnswer, Results } from "./live";
import { ParticipantInfo } from "./participant-info";
import { previewContributions, previewResults, previewVisibleAnswer, savePreviewAnswer } from "./poll-preview-data";
import { SlideTitleAndImage } from "./slide-layout";

type View = "results" | "participant";

export function PollAuthoringPreview({ slide, problem, editChoiceOption, textFilter, answerSeconds }: {
  slide: Slide; problem?: string; editChoiceOption?: (index: number) => void; textFilter?: TextFilterLanguage[]; answerSeconds?: number;
}) {
  const [pickedView, setView] = useState<View>();
  const showResultsByDefault = isTextResponseSlide(slide) ||
    (slide.type === "choice" && slide.options.filter((option) => option.trim()).length >= 2);
  const view = pickedView ?? (showResultsByDefault ? "results" : undefined);
  const resultsButton = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const { title, presentation, participantInfo, speakerNotes, referenceId, ...answerConfig } = slide;
  const answerKey = slide.type === "choice" ? JSON.stringify([slide.options, slide.maxSelections])
    : isTextResponseSlide(slide) ? JSON.stringify([slide.type, answerEntryLimit(slide), slide.type === "cloud" ? slide.maxWords : undefined])
    : JSON.stringify(answerConfig, (field, value) => field === "promptImage" ? undefined : value);

  function showResults() {
    setView("results");
    resultsButton.current?.focus();
  }

  return <section className="poll-authoring-preview" aria-label="Folienvorschau im Editor">
    <div className="actions" role="group" aria-label="Vorschauansicht der Folie">
      <button ref={resultsButton} className="button quiet small" type="button" aria-pressed={view === "results"}
        aria-controls={panel} onClick={() => setView("results")}>
        <IconChartBar size={16} aria-hidden="true" /> Beispielergebnisse
      </button>
      <button className="button quiet small" type="button" aria-pressed={view === "participant"}
        aria-controls={panel} onClick={() => setView("participant")}>
        <IconDeviceMobile size={16} aria-hidden="true" /> Teilnahme testen
      </button>
    </div>
    <div id={panel} hidden={!view}>
      {view && (problem ? <p className="poll-result-sample field-note">{problem}</p>
        : <PollSample key={answerKey} slide={slide} view={view} showResults={showResults} answerSeconds={answerSeconds}
          editChoiceOption={editChoiceOption} textFilter={textFilter} />)}
    </div>
  </section>;
}

const exampleFields: Record<FormField["kind"], FormFieldValue> = {
  text: "Beispielantwort",
  email: "beispiel@example.test",
  date: "2028-03-15",
  single: 0,
  multiple: [0],
};

function PollSample({ slide, view, showResults, editChoiceOption, textFilter, answerSeconds }: {
  slide: Slide; view: View; showResults: () => void; editChoiceOption?: (index: number) => void; textFilter?: TextFilterLanguage[]; answerSeconds?: number;
}) {
  const [answer, setAnswer] = useState<AnswerValue>();
  const title = slide.title.trim() || (slide.type === "form" ? "Dein Kurzformular" : "Deine Frage");
  const sample = slide.type === "choice" ? {
    ...slide, options: slide.options.map((option, index) => option.trim() || `Option ${index + 1}`),
  } : slide;
  const showingExample = answer === undefined;
  const visibleAnswer = previewVisibleAnswer(sample, answer, textFilter);
  const entryLimit = answerEntryLimit(sample);
  const revealed = view === "results";
  const visibleSlide = audienceSlide(sample, revealed);
  const pictureSource = imageSource(sample);
  const formAnswer = revealed && sample.type === "form" ? normalizeFormAnswer(sample.fields,
    showingExample ? { fields: sample.fields.map(({ kind }) => exampleFields[kind]) } : answer) : undefined;
  const state: LiveState = {
    title, code: null, phase: "slide", slide: visibleSlide, index: 0, slideCount: 1,
    acceptsAnswers: true, revealed, deadline: null, serverTime: "1970-01-01T00:00:00.000Z", submitted: false,
    openAnswerCount: sample.type === "open" ? previewContributions(answer).length : undefined,
    ownCloudWords: sample.type === "cloud" && entryLimit > 1 ? previewContributions(answer) : undefined,
    questions: [], spotlight: null, questionsOpen: false,
    results: revealed ? previewResults(sample, visibleAnswer, showingExample) : undefined,
    formAnswers: formAnswer ? [{ id: "preview", values: formAnswer }] : undefined,
  };

  return view === "participant" ? <div className="poll-participation-sample">
    <SlideTitleAndImage slide={{ ...visibleSlide, title }} as="h3" pictureSource={pictureSource} />
    <ParticipantInfo slide={visibleSlide} />
    <p className="field-note">Testantworten bleiben in dieser Vorschau.</p>
    {isQuiz(sample.type) && <p className="field-note">Der Countdown läuft in einer Sitzung.</p>}
    {answerSeconds && <p className="field-note">Beim Präsentieren läuft ein Countdown von {answerSeconds} Sekunden.</p>}
    <GuestAnswer slide={visibleSlide} state={state} pending={false} received={0} pictureSource={pictureSource} send={async (value) => {
      setAnswer((previous) => savePreviewAnswer(sample, previous, value));
      if (entryLimit === 1) showResults();
      return true;
    }} />
  </div> : <div className="poll-result-sample">
    {!showingExample && <p className="field-note" role="status">{visibleAnswer === answer ? "Ergebnis deiner Testantwort"
      : "Der Wortfilter blendet Treffer in dieser Testantwort aus."}</p>}
    <Results state={state} slide={visibleSlide} pictureSource={pictureSource} editChoiceOption={editChoiceOption} />
    {!showingExample && <button className="button quiet small" type="button" onClick={() => {
      setAnswer(undefined);
      showResults();
    }}>
      Beispieldaten anzeigen
    </button>}
  </div>;
}

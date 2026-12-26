import { z } from "zod";
import { hexColorSchema, presentationDesignSchema, type PresentationDesign } from "./presentation-design";
import { formFieldsSchema, type FormAnswerValue } from "./form-fields";
import { maxVideoUrlLength, readVideoUrl } from "./video";
import { quizMusicSchema, type QuizMusic } from "./quiz-music";
import { reactionKinds, reactionKindSchema, type ReactionKind, type ReactionTotal } from "./reactions";
import { responseVotingSchema, type ResponseVoteResult, type ResponseVotingPhase, type ResponseVotingState } from "./response-voting";

export const slideTypes = ["text", "image", "video", "instructions", "compare", "choice", "cloud", "open", "form", "scale", "ranking", "points", "grid", "guess", "pin", "quiz-lobby", "quiz", "quiz-text", "leaderboard", "qa"] as const;
export type SlideType = (typeof slideTypes)[number];
export const defaultInstructionsTitle = "So nimmst du teil";
export const surveyContextHeader = "X-OpenLivePoll-Participant";
export const maxSlideTitleLength = 160;
export const maxParticipantInfoLength = 300;
export const maxOpenResponses = 5;
export const defaultOpenResponses = 3;
export const maxCloudWords = 5;
export const maxSpeakerNotesLength = 4000;
export const choiceCharts = ["bars", "columns", "pie", "donut", "dots"] as const;
export const choiceValueLabels = ["both", "count", "percent"] as const;
export const choiceResultOrders = ["options", "votes"] as const;
export const pollCountdownOptions = [10, 15, 30, 45, 60, 90, 120] as const;
export const choiceResultSettingsSchema = z.object({
  chart: z.enum(choiceCharts).optional(),
  valueLabels: z.enum(choiceValueLabels).optional(),
  resultOrder: z.enum(choiceResultOrders).optional(),
});
export type ChoiceResultSettings = z.infer<typeof choiceResultSettingsSchema>;
export const openResponseLayouts = ["list", "cards", "stream"] as const;
export type OpenResponseLayout = typeof openResponseLayouts[number];
export const textFilterLanguages = ["de", "en", "ar", "zh", "fr", "hi", "it", "ja", "ko", "pt", "ru", "es"] as const;
export type TextFilterLanguage = typeof textFilterLanguages[number];
export const slideTitleAlignments = ["start", "center", "end"] as const;
export const slideTitleSizes = ["small", "regular", "large"] as const;
export const imageLayouts = ["title", "side", "full"] as const;

const presentation = z.object({
  results: z.enum(["inherit", "manual", "live", "private"]).optional(),
  joinCode: z.boolean().optional(),
  skip: z.boolean().optional(),
  requireAnswer: z.boolean().optional(),
  titleAlignment: z.enum(slideTitleAlignments).optional(),
  titleSize: z.enum(slideTitleSizes).optional(),
  accent: hexColorSchema.optional(),
  answerSeconds: z.literal(pollCountdownOptions).optional(),
}).optional();
export const maxRankedOptions = 12;
export const maxPointOptions = 12;
export const maxChoiceOptions = 30;
export const maxQuizOptions = 8;
export const pointBudget = 100;
export const maxDeckSlides = 200;
export const maxScaleStatements = 8;
export const maxGridOptions = 8;
export const maxAcceptedQuizAnswers = 8;
export const maxQuizAnswerLength = 100;
export const quizScorings = ["speed", "fixed"] as const;
export const maxParticipantNameLength = 40;
export const participantNameSchema = z.object({
  // Control and invisible formatting characters could disguise a name or break the projector layout.
  name: z.string().max(400).transform((name) => name.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\s]+/gu, " ").trim())
    .pipe(z.string().min(1).max(maxParticipantNameLength)),
});
export const scaleBounds = { min: -10, max: 10, maxSpan: 10 };
const scaleValue = z.number().int().min(scaleBounds.min).max(scaleBounds.max);
export const guessNumber = z.number().min(-1_000_000_000).max(1_000_000_000).multipleOf(0.01);
export const maxImageUploadBytes = 8 * 1024 * 1024;
export const maxImageBatchFiles = 8;
export const maxImageBatchBytes = 12 * 1024 * 1024;
export const imageCoordinateMax = 10_000;
const imageCoordinate = z.number().int().min(0).max(imageCoordinateMax);
const targetRegion = z.object({ left: imageCoordinate, top: imageCoordinate, right: imageCoordinate, bottom: imageCoordinate })
  .refine(({ left, top, right, bottom }) => right > left && bottom > top);

export function readGuessNumber(text: string) {
  const raw = text.trim();
  if (!/^[+-]?(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/u.test(raw)) return;
  const parsed = guessNumber.safeParse(Number(raw.replace(",", ".")));
  if (parsed.success) return parsed.data || 0;
}

function requiredText(limit: number, draft: boolean) {
  return draft ? z.string().max(limit) : z.string().trim().min(1).max(limit);
}

export function validScaleRange({ min, max }: { min: number; max: number }) {
  return max > min && max - min <= scaleBounds.maxSpan;
}

function slideShape(draft: boolean) {
  const text = draft ? z.string() : z.string().trim();
  const common = {
    title: requiredText(maxSlideTitleLength, draft),
    participantInfo: text.max(maxParticipantInfoLength).optional(),
    presentation,
    speakerNotes: text.max(maxSpeakerNotesLength).optional(),
    referenceId: z.uuid().optional(),
    resultGroupSource: z.uuid().optional(),
  };
  const reviewResponses = z.boolean().optional();
  const item = requiredText(100, draft);
  // When changing types, the editor keeps the original items until the host edits the list.
  const draftMax = Math.max(maxChoiceOptions, maxQuizOptions, maxRankedOptions, maxPointOptions, maxGridOptions, maxScaleStatements);
  const statements = z.array(item).min(1).max(draft ? draftMax : maxScaleStatements);
  const choiceIndex = z.number().int().min(0).max(maxChoiceOptions - 1);
  const choiceCorrectOptions = z.array(choiceIndex).min(draft ? 0 : 1).max(maxChoiceOptions)
    .refine((indices) => new Set(indices).size === indices.length).optional();
  const optionImages = z.array(z.object({
    option: choiceIndex,
    imageId: z.uuid(),
    imageAlt: requiredText(240, draft),
  })).max(maxChoiceOptions).optional();
  const optionColors = z.array(z.object({
    option: choiceIndex,
    color: hexColorSchema,
  })).max(maxChoiceOptions).optional();
  const axis = z.object({ label: requiredText(48, draft), min: scaleValue, max: scaleValue });
  const seconds = draft ? z.number() : z.number().int().min(10).max(120);
  const scoring = z.enum(quizScorings).optional();
  const picture = { imageId: z.uuid().optional(), imageAlt: requiredText(240, draft) };
  const question = { ...common, promptImage: z.object({
    imageId: z.uuid(), imageAlt: requiredText(240, draft), layout: z.enum(["side", "below"]).optional(),
  }).optional() };
  const videoUrl = requiredText(maxVideoUrlLength, draft).transform((url, context) => {
    if (draft) return url;
    const video = readVideoUrl(url);
    if (!video) {
      context.addIssue({ code: "custom", message: "Invalid video URL" });
      return z.NEVER;
    }
    return video.watchUrl;
  });
  return z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), ...common, body: text.max(1500) }),
    z.object({ type: z.literal("image"), ...common, ...picture, caption: text.max(240).optional(), layout: z.enum(imageLayouts).optional() }),
    z.object({ type: z.literal("video"), ...common, videoUrl }),
    z.object({ type: z.literal("instructions"), ...common }),
    z.object({ type: z.literal("quiz-lobby"), ...common }),
    z.object({ type: z.literal("leaderboard"), ...common }),
    z.object({ type: z.literal("compare"), ...common, sources: z.tuple([z.uuid().nullable(), z.uuid().nullable()]) }),
    z.object({ type: z.literal("pin"), ...common, ...picture, target: targetRegion.optional() }),
    z.object({ type: z.literal("choice"), ...question, options: z.array(item).min(2).max(maxChoiceOptions),
      maxSelections: z.number().int().min(1).max(maxChoiceOptions).optional(),
      ...choiceResultSettingsSchema.shape, correctOptions: choiceCorrectOptions,
      optionImages, optionColors }),
    z.object({ type: z.literal("cloud"), ...question, reviewResponses,
      maxWords: z.number().int().min(1).max(maxCloudWords).optional(), allowMoreWords: z.boolean().optional() }),
    z.object({ type: z.literal("open"), ...question, reviewResponses,
      maxResponses: z.number().int().min(1).max(maxOpenResponses).optional(), responseVoting: responseVotingSchema.optional(),
      responseLayout: z.enum(openResponseLayouts).optional() }),
    z.object({ type: z.literal("form"), ...question, fields: formFieldsSchema(draft) }),
    z.object({ type: z.literal("scale"), ...question, statements, min: scaleValue, max: scaleValue,
      minLabel: text.max(48).optional(), maxLabel: text.max(48).optional(), allowSkip: z.boolean() }),
    z.object({ type: z.literal("ranking"), ...question, options: z.array(item).min(2).max(draft ? draftMax : maxRankedOptions) }),
    z.object({ type: z.literal("points"), ...question, options: z.array(item).min(2).max(draft ? draftMax : maxPointOptions) }),
    z.object({ type: z.literal("grid"), ...question, options: z.array(item).min(1).max(draft ? draftMax : maxGridOptions),
      x: axis, y: axis, allowSkip: z.boolean() }),
    z.object({ type: z.literal("guess"), ...question, min: guessNumber.optional(), max: guessNumber.optional(),
      solution: guessNumber.optional(), tolerance: (draft ? guessNumber : guessNumber.min(0)).optional(), unit: text.max(32).optional() }),
    z.object({ type: z.literal("qa"), ...common }),
    z.object({ type: z.literal("quiz"), ...question, options: z.array(item).min(2).max(draft ? draftMax : maxQuizOptions),
      correctIndex: z.number().int().min(0), correctOptions: choiceCorrectOptions, seconds, scoring }),
    z.object({ type: z.literal("quiz-text"), ...question, seconds, scoring, autoReveal: z.boolean().optional(),
      acceptedAnswers: z.array(requiredText(maxQuizAnswerLength, draft)).min(1).max(maxAcceptedQuizAnswers) }),
  ]).refine((slide) => (slide.type !== "choice" && slide.type !== "quiz") || (slide.correctOptions ?? []).every((index) => index < slide.options.length),
    { path: ["correctOptions"] }).refine((slide) => {
    if (slide.type !== "choice" || !slide.optionImages) return true;
    const positions = slide.optionImages.map(({ option }) => option);
    return new Set(positions).size === positions.length && positions.every((index) => index < slide.options.length);
  }, { path: ["optionImages"] }).refine((slide) => {
    if (slide.type !== "choice" || !slide.optionColors) return true;
    const positions = slide.optionColors.map(({ option }) => option);
    return new Set(positions).size === positions.length && positions.every((index) => index < slide.options.length);
  }, { path: ["optionColors"] });
}

export const slideSchema = slideShape(false)
  .refine((slide) => slide.type !== "open" || !slide.responseVoting || slide.presentation?.results !== "private",
    { path: ["responseVoting"], message: "Für die Abstimmung über Beiträge müssen die Ergebnisse sichtbar oder freigebbar sein." })
  .refine((slide) => slide.type !== "compare" || slide.sources.every(Boolean) && slide.sources[0] !== slide.sources[1],
    { path: ["sources"], message: "Wähle zwei verschiedene Quellfolien für den Vergleich." })
  .refine((slide) => (slide.type !== "image" && slide.type !== "pin") || Boolean(slide.imageId), { path: ["imageId"] })
  .refine((slide) => slide.type !== "quiz" || slide.correctIndex < slide.options.length, { path: ["correctIndex"] })
  .refine((slide) => slide.type !== "choice" || (slide.maxSelections ?? 1) <= slide.options.length, { path: ["maxSelections"] })
  .refine((slide) => slide.type !== "scale" || validScaleRange(slide), { path: ["max"] })
  .refine((slide) => slide.type !== "grid" || validScaleRange(slide.x), { path: ["x", "max"] })
  .refine((slide) => slide.type !== "grid" || validScaleRange(slide.y), { path: ["y", "max"] })
  .refine((slide) => slide.type !== "guess" || slide.min !== undefined && slide.max !== undefined && slide.min < slide.max, { path: ["guessRange"] })
  .refine((slide) => slide.type !== "guess" || slide.solution !== undefined && slide.solution >= (slide.min ?? 0)
    && slide.solution <= (slide.max ?? 0), { path: ["solution"] });

const settingsSchema = z.object({
  quizMusic: quizMusicSchema.optional(),
  design: presentationDesignSchema.optional(),
  pace: z.enum(["host", "survey"]).optional(),
  reactions: z.array(reactionKindSchema).max(reactionKinds.length)
    .refine((kinds) => new Set(kinds).size === kinds.length).optional(),
  questions: z.enum(["always", "slides", "off"]),
  moderateQuestions: z.boolean(),
  results: z.enum(["manual", "live"]),
  resultsOnDevices: z.boolean().optional(),
  sharedDevice: z.boolean().optional(),
  participantNames: z.boolean().optional(),
  textFilter: z.array(z.enum(textFilterLanguages)).max(textFilterLanguages.length)
    .refine((languages) => new Set(languages).size === languages.length).optional(),
});
export type LiveSettings = z.infer<typeof settingsSchema>;
export const defaultSettings: LiveSettings = { questions: "always", moderateQuestions: true, results: "manual" };
export const surveyQuizError = "Quizwettbewerbe brauchen eine vom Host gesteuerte Präsentation. Wechsle das Tempo oder ersetze die Quizfolien.";
export const surveyResponseVotingError = "Um über Freitextbeiträge abzustimmen, wähle das vom Host gesteuerte Tempo.";
export const comparisonSourceError = "Wähle zwei frühere Fragefolien mit sichtbaren Ergebnissen.";
function uniqueReferences(slides: Slide[], context: z.RefinementCtx) {
  const seen = new Set<string>();
  for (const [index, { referenceId }] of slides.entries()) {
    if (!referenceId) continue;
    if (seen.has(referenceId)) context.addIssue({ code: "custom", path: ["slides", index, "referenceId"], message: "Doppelte Folienreferenz" });
    seen.add(referenceId);
  }
}
export const deckSchema = z.object({
  title: requiredText(160, false), slides: z.array(slideSchema).min(1).max(maxDeckSlides), settings: settingsSchema.optional(),
}).refine(({ slides }) => slides.some((slide) => !slide.presentation?.skip), { path: ["slides"] })
  .refine(({ slides, settings }) => settings?.pace !== "survey" || !slides.some(({ type }) => isQuiz(type)),
    { path: ["settings", "pace"], message: surveyQuizError })
  .refine(({ slides, settings }) => settings?.pace !== "survey" || !slides.some((slide) => slide.type === "open" && slide.responseVoting),
    { path: ["settings", "pace"], message: surveyResponseVotingError })
  .superRefine(({ slides }, context) => {
    uniqueReferences(slides, context);
    for (const [index, slide] of slides.entries()) {
      if (slide.type === "compare" && slide.sources.some((id) => !comparisonSource(slides, index, id))) {
        context.addIssue({ code: "custom", path: ["slides", index, "sources"], message: comparisonSourceError });
      }
    }
  });
export const deckDraftSchema = z.object({ title: requiredText(160, true), slides: z.array(slideShape(true)).max(maxDeckSlides), settings: settingsSchema.optional() })
  .superRefine(({ slides }, context) => uniqueReferences(slides, context));
export type Slide = z.infer<typeof slideSchema>;
export function adjacentPresentationSlide(slides: readonly Slide[], index: number, direction: -1 | 1) {
  for (let next = index + direction; next >= 0 && next < slides.length; next += direction) {
    if (!slides[next].presentation?.skip) return next;
  }
  return undefined;
}
export type ChoiceSlide = Extract<Slide, { type: "choice" }>;
export type PromptImage = NonNullable<ChoiceSlide["promptImage"]>;
export type ComparisonSlide = Extract<Slide, { type: "compare" }>;
export type TextResponseSlide = Extract<Slide, { type: "cloud" | "open" }>;
export type VideoSlide = Extract<Slide, { type: "video" }>;
export type FormSlide = Extract<Slide, { type: "form" }>;
export type ChoiceOptionImage = NonNullable<ChoiceSlide["optionImages"]>[number];
export type ScaleSlide = Extract<Slide, { type: "scale" }>;
export type RankingSlide = Extract<Slide, { type: "ranking" }>;
export type PointsSlide = Extract<Slide, { type: "points" }>;
export type GuessSlide = Extract<Slide, { type: "guess" }>;
export type GridSlide = Extract<Slide, { type: "grid" }>;
export type GridAxis = GridSlide["x"];
export type TextQuizSlide = Extract<Slide, { type: "quiz-text" }>;
export type PinSlide = Extract<Slide, { type: "pin" }>;
export type MediaSlide = Extract<Slide, { type: "image" | "pin" }>;
export type ImageRegion = z.infer<typeof targetRegion>;
export interface ImagePoint { x: number; y: number }
export function hasImage(slide?: LiveSlide | null): slide is MediaSlide {
  return slide?.type === "image" || slide?.type === "pin";
}
export function slidePictureId(slide?: LiveSlide | null) {
  if (hasImage(slide)) return slide.imageId;
  return slide && "promptImage" in slide ? slide.promptImage?.imageId : undefined;
}
export function slideImageIds(slide?: Slide | null): string[] {
  const picture = slidePictureId(slide);
  const ids = picture ? [picture] : [];
  if (slide?.type === "choice") {
    for (const { imageId } of slide.optionImages ?? []) ids.push(imageId);
  }
  return ids;
}
export function inTarget(point: ImagePoint, target?: ImageRegion) {
  return Boolean(target && point.x >= target.left && point.x <= target.right && point.y >= target.top && point.y <= target.bottom);
}
export function isQuiz(type?: SlideType): type is "quiz" | "quiz-text" {
  return type === "quiz" || type === "quiz-text";
}
export function isTextResponseSlide(slide?: LiveSlide | null): slide is TextResponseSlide {
  return slide?.type === "cloud" || slide?.type === "open";
}

export function answerEntryLimit(slide?: LiveSlide | null) {
  if (slide?.type === "open") return slide.maxResponses ?? 1;
  if (slide?.type === "cloud" && slide.allowMoreWords) return slide.maxWords ?? 1;
  return 1;
}
export function needsResponseReview(slide?: LiveSlide | null) {
  return isTextResponseSlide(slide) && slide.reviewResponses !== false;
}
export function resultPolicy(slide: Slide | undefined, defaultPolicy: LiveSettings["results"]) {
  if (slide?.type === "form") return "private";
  const value = slide?.presentation?.results;
  if (slide?.type === "guess") return value === "private" ? "private" : "manual";
  if (slide?.type === "compare" && !value) return "live";
  return !isQuiz(slide?.type) && value && value !== "inherit" ? value : defaultPolicy;
}
export type DeckInput = z.infer<typeof deckSchema>;
export type DeckDraft = z.infer<typeof deckDraftSchema>;
export interface DeckSummary { id: string; folderId?: string; title: string; updatedAt: string; activeRoom: string | null; ready: boolean; survey?: boolean; slideCount: number; types: SlideType[] }
export type Deck = DeckDraft & { id: string; folderId?: string; updatedAt: string };
export type Viewer = "host" | "screen" | "guest" | "moderator";
export const isPoll = (type?: SlideType) => type !== undefined && type !== "text" && type !== "image" && type !== "video"
  && type !== "qa" && type !== "instructions" && type !== "compare" && type !== "quiz-lobby" && type !== "leaderboard";
export function configuredAnswerSeconds(slide: LiveSlide | null | undefined, pace?: LiveSettings["pace"]) {
  if (pace === "survey" || !isPoll(slide?.type) || isQuiz(slide?.type)) return;
  return slide?.presentation?.answerSeconds;
}
/** Seconds on the clock when the host opens a slide. Quiz questions always start with their countdown. */
export function openingSeconds(slide: Slide, pace?: LiveSettings["pace"]) {
  return slide.type === "quiz" || slide.type === "quiz-text" ? slide.seconds : configuredAnswerSeconds(slide, pace);
}
export function isRequiredSurveyQuestion(slide?: LiveSlide | null) {
  return !!slide?.presentation?.requireAnswer && !slide.presentation.skip && isPoll(slide.type) && !isQuiz(slide.type);
}
export function supportsPromptImage(slide: Slide): slide is Extract<Slide, { promptImage?: PromptImage }> {
  return isPoll(slide.type) && slide.type !== "pin";
}
export const supportsDeviceResults = (type?: SlideType) => isPoll(type) && type !== "form" && !isQuiz(type);
export const supportsParticipantInfo = (type: SlideType) => isPoll(type) && !isQuiz(type);
export const showsResults = (type?: SlideType) => isPoll(type) || type === "compare";
export function canCompareSlide(slide?: Slide): slide is Slide {
  return Boolean(slide && isPoll(slide.type) && !isQuiz(slide.type) && slide.type !== "form" && !slide.presentation?.skip
    && resultPolicy(slide, defaultSettings.results) !== "private");
}

export function comparisonSource(slides: readonly Slide[], before: number, id: string | null) {
  if (!id) return;
  const index = slides.findIndex((slide, i) => i < before && slide.referenceId === id);
  const slide = slides[index];
  if (canCompareSlide(slide)) return { index, slide };
}

export function supportsResultGroups(type?: SlideType) {
  return type === "choice" || type === "cloud" || type === "open";
}

export function canGroupBySlide(slide?: Slide): slide is ChoiceSlide {
  return slide?.type === "choice" && (slide.maxSelections ?? 1) === 1 && !slide.presentation?.skip;
}

export function resultGroupSources(slides: readonly Slide[], index: number) {
  return slides.slice(0, index).flatMap((slide, index) => canGroupBySlide(slide) ? [{ index, title: slide.title }] : []);
}

export function preferredResultGroupSource(slides: readonly Slide[], index: number) {
  const reference = slides[index]?.resultGroupSource;
  if (!reference) return;
  return resultGroupSources(slides, index).find((source) => slides[source.index].referenceId === reference)?.index;
}
export interface SlideState {
  closed: boolean;
  revealed: boolean;
  deadline: string | null;
  choiceSolutionRevealed?: boolean;
  answerRound?: number;
  answerVisit?: number;
  finishUntil?: string;
  responseVoting?: ResponseVotingPhase;
}

export interface FinishingAnswer {
  index: number;
  round: number;
  visit: number;
  until: string;
}
export const answerResetScopes = ["slide", "all"] as const;
export type AnswerResetScope = (typeof answerResetScopes)[number];
export interface SessionEntry {
  id: string; title: string; startedAt: string; endedAt: string | null; participantCount: number;
  archivedBeforeReset?: boolean; slideIndex?: number;
}
export type TextStatus = "pending" | "visible" | "hidden";
export type QuestionStatus = TextStatus | "answered";

export interface Question {
  id: string;
  body: string;
  status: QuestionStatus;
  votes: number;
  voted: boolean;
  slideTitle?: string;
}

export type NumericAnswer = (number | null)[];
export type AnswerValue = number | string | NumericAnswer | string[] | FormAnswerValue;
export const normalizeWord = (text: string) => text.trim().normalize("NFC").toLocaleLowerCase("de").replace(/\s+/gu, " ");
export function quizAnswerOptions(slide: { correctIndex?: number; correctOptions?: number[] }) {
  return slide.correctOptions ?? (slide.correctIndex === undefined ? [] : [slide.correctIndex]);
}

export function acceptsQuizText(slide: TextQuizSlide, answer: string) {
  const normalized = normalizeWord(answer);
  return slide.acceptedAnswers.some((accepted) => normalizeWord(accepted) === normalized);
}

export function isCorrectQuizAnswer(slide: Slide, answer?: AnswerValue) {
  if (slide.type === "quiz") return typeof answer === "number" && quizAnswerOptions(slide).includes(answer);
  return slide.type === "quiz-text" && typeof answer === "string" && acceptsQuizText(slide, answer);
}

export const maxQuizPoints = 1000;
/** A correct answer earns between half and all of the points, depending on the time left. */
export function quizSpeedPoints(seconds: number, remainingMs: number) {
  const remaining = Math.min(1, Math.max(0, remainingMs / (seconds * 1000)));
  return Math.round(maxQuizPoints * (1 + remaining) / 2);
}

/** Names are required when the host asks for them. Otherwise quiz participants can pick a nickname. */
export type ParticipantNameMode = "required" | "nickname";
export function participantNameMode({ slides, settings }: Pick<DeckInput, "slides" | "settings">): ParticipantNameMode | undefined {
  if (settings?.participantNames) return "required";
  return settings?.pace !== "survey" && slides.some(({ type }) => isQuiz(type)) ? "nickname" : undefined;
}
export interface Participant { number: number; name?: string }
export const participantLabel = ({ number, name }: Participant) => name ?? `Gast ${number}`;

export interface QuizResult {
  /** The participant number also selects the avatar. */
  number: number;
  name: string;
  score: number;
  place: number;
  /** Standing on the preceding leaderboard slide, if the presentation has one. */
  previous?: { score: number; place: number };
}
export const formatPoints = (points: number) => `${points.toLocaleString("de-DE")} ${points === 1 ? "Punkt" : "Punkte"}`;
export function quizPlace(scores: readonly number[], score: number) {
  return scores.filter((other) => other > score).length + 1;
}

export interface ScaleResult { counts: number[]; average: number | null; rated: number; skipped: number }
export interface RankingResult { option: number; place: number | null; points: number; counts: number[] }
export interface PointsResult { option: number; points: number; voters: number }
export interface GuessResult { values: { value: number; count: number }[]; matched: number }
export interface GridCoordinate { x: number; y: number }
export interface GridResult { average: GridCoordinate | null; rated: number; skipped: number; positions: (GridCoordinate & { count: number })[] }
export interface PinResult { positions: (ImagePoint & { count: number })[]; matched?: number }
export interface TextQuizAnswerGroup { id: string; body: string; count: number; correct: boolean }

export function withoutSpeakerNotes(source: Slide) {
  const { speakerNotes, referenceId, resultGroupSource, ...slide } = source;
  return slide;
}

type PresentedSlide = ReturnType<typeof withoutSpeakerNotes>;
export type LiveSlide = Omit<Extract<PresentedSlide, { type: "quiz" }>, "correctIndex" | "correctOptions"> & { correctIndex?: number; correctOptions?: number[] }
  | Omit<Extract<PresentedSlide, { type: "quiz-text" }>, "acceptedAnswers"> & { acceptedAnswers?: string[]; solution?: string }
  | Omit<Extract<PresentedSlide, { type: "video" }>, "videoUrl"> & { videoUrl?: string }
  | Exclude<PresentedSlide, { type: "quiz" | "quiz-text" | "video" }>;

export function audienceSlide(source: Slide, revealed: boolean, choiceSolutionRevealed = false, guest = false): LiveSlide {
  const slide = withoutSpeakerNotes(source);
  const { titleAlignment, titleSize, accent } = slide.presentation ?? {};
  const presentation = titleAlignment || titleSize || accent ? { titleAlignment, titleSize, accent } : undefined;
  if (slide.type === "video" && guest) return { type: slide.type, title: slide.title, presentation };
  if (slide.type === "choice" && !choiceSolutionRevealed) return { ...slide, correctOptions: undefined };
  if (slide.type === "quiz-text") {
    const { type, title, seconds, promptImage } = slide;
    return { type, title, seconds, presentation, promptImage, solution: revealed ? slide.acceptedAnswers[0] : undefined };
  }
  if (revealed) return slide;
  if (slide.type === "pin") {
    const { type, title, participantInfo, imageId, imageAlt } = slide;
    return { type, title, participantInfo, imageId, imageAlt, presentation };
  }
  if (slide.type === "guess") {
    const { type, title, participantInfo, min, max, unit, promptImage } = slide;
    return { type, title, participantInfo, min, max, unit, presentation, promptImage };
  }
  if (slide.type === "quiz") {
    const { type, title, options, seconds, promptImage } = slide;
    return { type, title, options, seconds, presentation, promptImage };
  }
  return slide;
}

export interface LiveState {
  title: string;
  design?: PresentationDesign;
  code: string | null;
  phase: "lobby" | "slide" | "ended";
  slide: LiveSlide | null;
  speakerNotes?: string;
  index: number;
  slideCount: number;
  survey?: boolean;
  surveyNavigation?: { position: number; total: number; previous?: number; next?: number; needsAnswer?: true };
  surveyParticipant?: { context: string; canHandOff?: true; handedOff?: true };
  acceptsAnswers: boolean;
  answerRound?: number;
  answerTicket?: { token: string; visit: number };
  finishingAnswers?: FinishingAnswer[];
  answerResetRevision?: number;
  responseVoting?: ResponseVotingState;
  responseVoteResults?: ResponseVoteResult[];
  revealed: boolean;
  choiceSolutionRevealed?: boolean;
  resultsPrivate?: boolean;
  deadline: string | null;
  serverTime: string;
  submitted: boolean;
  openAnswerCount?: number;
  ownCloudWords?: string[];
  answerCorrect?: boolean;
  answerPoints?: number;
  ownPin?: ImagePoint;
  participantCount?: number;
  /** Own name in the participant view. */
  participant?: Participant & { mode: ParticipantNameMode };
  /** Everyone in the room. The projector receives them while it shows the quiz lobby. */
  participants?: Participant[];
  respondentCount?: number;
  results?: { total: number; options: number[]; words: { text: string; count: number }[]; texts: string[];
    scales?: ScaleResult[]; ranking?: RankingResult[]; points?: PointsResult[]; grid?: GridResult[]; guess?: GuessResult;
    quizCorrect?: number; pins?: PinResult; responseVotes?: ResponseVoteResult[] };
  comparison?: ComparisonResult[];
  textQuizAnswers?: TextQuizAnswerGroup[];
  formAnswers?: { id: string; values: FormAnswerValue }[];
  reactionOptions?: ReactionKind[];
  ownReactions?: ReactionKind[];
  reactionTotals?: ReactionTotal[];
  moderation?: { id: string; body: string; status: TextStatus }[];
  textFilterActive?: boolean;
  leaderboard?: QuizResult[];
  quizMusic?: QuizMusic;
  questions: Question[];
  questionsOpen: boolean;
  questionVotingOpen?: boolean;
  questionsPaused?: boolean;
  questionsConfigured?: boolean;
  showJoinCode?: boolean;
  showInstructions?: boolean;
  moderateQuestions?: boolean;
  spotlight: Question | null;
  automaticSpotlight?: boolean;
  moderatorLinked?: boolean;
  slideList?: { title: string; type: SlideType; skipped?: boolean }[];
  resultGroupSources?: { index: number; title: string }[];
  resultGroupPreset?: number;
  canGoPrevious?: boolean;
  canGoNext?: boolean;
  deckId?: string;
  historical?: boolean;
}

export interface ComparisonResult extends Pick<LiveState, "index" | "revealed" | "results" | "choiceSolutionRevealed"> {
  slide: LiveSlide;
}

export interface ResultGroup {
  option: number | null;
  label: string;
  results: NonNullable<LiveState["results"]>;
}

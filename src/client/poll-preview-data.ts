import { acceptsQuizText, answerEntryLimit, isCorrectQuizAnswer, isQuiz, isTextResponseSlide, maxQuizPoints, normalizeWord, pointBudget, quizPlace, type AnswerValue, type GridSlide, type LiveState, type NumericAnswer, type PointsSlide, type QuizResult, type RankingSlide, type ScaleSlide, type Slide, type TextFilterLanguage } from "../shared/model";
import { summarizeGrid, summarizeGuess, summarizePins, summarizePoints, summarizeRanking, summarizeScale } from "../shared/poll-results";
import { matchesWordFilter } from "../shared/word-filter";

function choicePreviewResults(optionCount: number, answer: AnswerValue | undefined, showExample: boolean) {
  const example = showExample ? Array.from({ length: optionCount }, (_, index) => (index + 1) * 2) : [];
  const selections = Array.isArray(answer) ? answer : [answer];
  return {
    options: Array.from({ length: optionCount }, (_, index) => (example[index] ?? 0) + Number(selections.some((item) => item === index))),
    total: example.reduce((sum, count) => sum + count, 0) + Number(answer !== undefined),
  };
}

function cloudPreviewResults(answer: AnswerValue | undefined, showExample: boolean) {
  const counts = new Map<string, number>(showExample ? [
    ["austausch", 8], ["ideen", 6], ["neugier", 5], ["zusammenarbeit", 4], ["praxis", 3], ["tempo", 2], ["inspiration", 1],
  ] : []);
  const terms = typeof answer === "string" ? [answer] : Array.isArray(answer) ? answer : [];
  for (const term of terms) if (typeof term === "string") {
    const key = normalizeWord(term);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([text, count]) => ({ text, count }));
}

export function previewContributions(answer: AnswerValue | undefined): string[] {
  if (typeof answer === "string") return [answer];
  return Array.isArray(answer) ? answer.filter((entry): entry is string => typeof entry === "string") : [];
}

export function previewVisibleAnswer(slide: Slide, answer: AnswerValue | undefined, languages: TextFilterLanguage[] = []) {
  if (!isTextResponseSlide(slide) || !languages.length || answer === undefined) return answer;
  if (typeof answer === "string") return matchesWordFilter(answer, languages) ? undefined : answer;
  if (!Array.isArray(answer)) return answer;
  const visible = answer.filter((text): text is string => typeof text === "string" && !matchesWordFilter(text, languages));
  return visible.length === answer.length ? answer : visible;
}

export function savePreviewAnswer(slide: Slide, previous: AnswerValue | undefined, value: AnswerValue): AnswerValue {
  return answerEntryLimit(slide) > 1 && typeof value === "string"
    ? [...previewContributions(previous), value] : value;
}

const exampleGuests = [[920, 640, 0], [780, 910, 830], [0, 870, 960]];

export function previewLeaderboard(slides: Slide[], before: number, answers: Record<number, AnswerValue>, showExample: boolean): QuizResult[] {
  const quizzes = slides.flatMap((slide, index) => index < before && isQuiz(slide.type) ? [index] : []);
  if (!quizzes.length) return [];
  const last = slides.findLastIndex(({ type }, index) => type === "leaderboard" && index < before);
  const earlier = quizzes.filter((index) => index < last);
  const total = (indices: number[], points: (index: number, position: number) => number) =>
    indices.reduce((sum, index, position) => sum + points(index, position), 0);
  const guests = showExample ? exampleGuests.map((scores, guest) => ({
    number: guest + 1, name: `Gast ${guest + 1}`, points: (_: number, position: number) => scores[position % scores.length],
  })) : [];
  if (quizzes.some((index) => answers[index] !== undefined)) guests.push({
    number: exampleGuests.length + 1, name: "Testteilnahme", points: (index) => isCorrectQuizAnswer(slides[index], answers[index]) ? maxQuizPoints : 0,
  });
  const results = guests.map(({ number, name, points }) => ({ number, name, score: total(quizzes, points), previousScore: total(earlier, points) }));
  const scores = results.map(({ score }) => score);
  const previousScores = results.map(({ previousScore }) => previousScore);
  return results.sort((a, b) => b.score - a.score).map(({ number, name, score, previousScore }) => ({
    number, name, score, place: quizPlace(scores, score),
    previous: earlier.length ? { score: previousScore, place: quizPlace(previousScores, previousScore) } : undefined,
  }));
}

function exampleScores(slide: ScaleSlide | RankingSlide | PointsSlide | GridSlide): NumericAnswer[] {
  if (slide.type === "ranking") {
    const options = slide.options.map((_, option) => option);
    return [options, options.slice(0, 2), [...options].reverse()];
  }
  if (slide.type === "points") {
    return [0, 0, 1].map((favorite) => slide.options.map((_, option) => option === favorite ? pointBudget : 0));
  }
  if (slide.type === "grid") {
    const horizontal = slide.x.max - slide.x.min + 1;
    const vertical = slide.y.max - slide.y.min + 1;
    return Array.from({ length: 4 }, (_, ballot) => slide.options.flatMap((_, option) => {
      if (slide.allowSkip && ballot === 0 && option % 2 === 1) return [null, null];
      return [slide.x.min + (ballot + 2 * option) % horizontal, slide.y.min + (ballot + 3 * option) % vertical];
    }));
  }
  const span = slide.max - slide.min + 1;
  return Array.from({ length: 5 }, (_, ballot) => slide.statements.map((_, index) =>
    slide.allowSkip && ballot === 0 && index % 2 === 1 ? null : slide.min + (ballot + 2 * index) % span));
}

export function previewPin(slide: Slide, answer: AnswerValue | undefined) {
  if (slide.type === "pin" && Array.isArray(answer) && typeof answer[0] === "number" && typeof answer[1] === "number") {
    return { x: answer[0], y: answer[1] };
  }
}

export function previewResults(slide: Slide, answer: AnswerValue | undefined, showExample: boolean) {
  const results: NonNullable<LiveState["results"]> = { total: 0, options: [], words: [], texts: [] };
  if (slide.type === "choice" || slide.type === "quiz") {
    return { ...results, ...choicePreviewResults(slide.options.length, answer, showExample) };
  }
  if (slide.type === "cloud") results.words = cloudPreviewResults(answer, showExample);
  if (slide.type === "open") {
    const examples = ["Ein Beispiel aus der Praxis", "Mehr Zeit für Rückfragen", "Die nächsten Schritte gemeinsam festhalten"];
    results.texts = [...(showExample ? examples : []), ...previewContributions(answer)];
    results.total = results.texts.length;
  }
  if (slide.type === "scale" || slide.type === "ranking" || slide.type === "points" || slide.type === "grid") {
    const submissions = showExample ? exampleScores(slide) : [];
    if (Array.isArray(answer) && answer.every((value): value is number | null => value === null || typeof value === "number")) {
      submissions.push(answer);
    }
    results.total = submissions.length;
    if (slide.type === "scale") results.scales = summarizeScale(slide, submissions);
    if (slide.type === "ranking") results.ranking = summarizeRanking(slide, submissions);
    if (slide.type === "points") results.points = summarizePoints(slide, submissions);
    if (slide.type === "grid") results.grid = summarizeGrid(slide, submissions);
  }
  if (slide.type === "guess") {
    const min = slide.min ?? 0;
    const max = slide.max ?? 100;
    const submissions = showExample ? [min, (min + max) / 2, max].map((value) => [Math.round(value * 100) / 100]) : [];
    if (typeof answer === "number") submissions.push([answer]);
    results.total = submissions.length;
    results.guess = summarizeGuess(slide, submissions);
  }
  if (slide.type === "pin") {
    const ownPin = previewPin(slide, answer);
    const submissions = showExample ? [[2600, 6200], [5900, 3600], [7900, 7100]] : [];
    if (ownPin) submissions.push([ownPin.x, ownPin.y]);
    results.total = submissions.length;
    results.pins = summarizePins(slide, submissions);
  }
  if (slide.type === "quiz-text") {
    const submissions = showExample ? [slide.acceptedAnswers[0], "Beispielantwort"] : [];
    if (typeof answer === "string") submissions.push(answer);
    results.total = submissions.length;
    results.quizCorrect = submissions.filter((submitted) => acceptsQuizText(slide, submitted)).length;
  }
  return results;
}

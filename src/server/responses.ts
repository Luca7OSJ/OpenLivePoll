import { and, count, eq, inArray, lt, sql } from "drizzle-orm";
import { formAnswerSchema, normalizeFormAnswer } from "../shared/form-fields";
import { answerEntryLimit, defaultSettings, guessNumber, imageCoordinateMax, isCorrectQuizAnswer, isTextResponseSlide, maxChoiceOptions, maxCloudWords, maxDeckSlides, maxGridOptions, maxOpenResponses, maxPointOptions, maxQuizAnswerLength, maxQuizOptions, maxRankedOptions, maxQuizPoints, needsResponseReview, normalizeWord, participantNameMode, pointBudget, quizSpeedPoints, scaleBounds, type AnswerValue, type NumericAnswer, type Slide, type TextStatus } from "../shared/model";
import { z } from "zod";
import { db } from "./db";
import { notify } from "./events";
import { HttpError } from "./http";
import { readResponses } from "./response-data";
import { accepting, answerRound, answerTicketSchema, canFinishAnswer, ended, lockedRoom, participantSlideIndex, questionsOpen, questionVotingOpen, readParticipant, requireEarlierSurveyAnswers, sharesResultsOnDevices, surveySlide, type Access, type ModerationAccess } from "./rooms";
import { answers, participants, questions, rooms, votes, wordEntries } from "./schema";
import { matchesWordFilter } from "../shared/word-filter";

type Guest = Extract<Access, { viewer: "guest" }>;

const optionIndex = z.number().int().nonnegative();
const choiceSelection = z.array(optionIndex).max(maxChoiceOptions);
const quizSelection = z.array(optionIndex).max(maxQuizOptions);
const word = z.string().trim().min(1).max(40);
const answerSchema = z.object({
  index: z.number().int().min(0).max(maxDeckSlides - 1),
  round: z.number().int().nonnegative().default(0),
  entry: z.number().int().min(0).max(Math.max(maxOpenResponses, maxCloudWords) - 1).default(0),
  ticket: answerTicketSchema.optional(),
  value: z.union([guessNumber, z.string().trim().min(1).max(400),
    z.array(z.number().int().min(scaleBounds.min).max(imageCoordinateMax).nullable())
      .min(1).max(Math.max(maxChoiceOptions, maxRankedOptions, maxPointOptions, maxGridOptions * 2)),
    z.array(word).min(1).max(maxCloudWords), formAnswerSchema]),
});

function prepareAnswer(slide: Slide | undefined, value: AnswerValue): { choices: NumericAnswer; words: string[] } {
  if (slide?.type === "form") {
    const form = normalizeFormAnswer(slide.fields, value);
    if (!form) throw new HttpError(400, "Fülle die Pflichtfelder aus und überprüfe deine Angaben.");
    return { choices: [], words: [JSON.stringify(form)] };
  }
  if (slide?.type === "choice" || slide?.type === "quiz") {
    const schema = slide.type === "choice" ? choiceSelection : quizSelection;
    const choices = schema.safeParse(typeof value === "number" ? [value] : value).data ?? [];
    const limit = slide.type === "choice" ? slide.maxSelections ?? 1 : 1;
    const sorted = [...new Set(choices)].sort((a, b) => a - b);
    if (!sorted.length || sorted.length > limit || sorted.some((item) => item >= slide.options.length)) {
      throw new HttpError(400, `Wähle bis zu ${limit} gültige ${limit === 1 ? "Option" : "Optionen"}.`);
    }
    return { choices: sorted, words: [] };
  }
  if (slide?.type === "scale") {
    if (!Array.isArray(value) || value.length !== slide.statements.length || !value.every((score): score is number | null =>
      score === null ? slide.allowSkip : typeof score === "number" && score >= slide.min && score <= slide.max)) {
      throw new HttpError(400, "Wähle für jede Aussage einen gültigen Skalenwert oder überspringe sie, falls erlaubt.");
    }
    return { choices: value, words: [] };
  }
  if (slide?.type === "ranking") {
    if (!Array.isArray(value) || !value.length
      || !value.every((option): option is number => typeof option === "number" && option >= 0 && option < slide.options.length)
      || new Set(value).size !== value.length) {
      throw new HttpError(400, "Wähle gültige Optionen und setze jede Option höchstens einmal auf die Rangfolge.");
    }
    return { choices: value, words: [] };
  }
  if (slide?.type === "points") {
    if (!Array.isArray(value) || value.length !== slide.options.length
      || !value.every((points): points is number => typeof points === "number" && points >= 0)
      || value.reduce((sum, points) => sum + points, 0) !== pointBudget) {
      throw new HttpError(400, `Verteile genau ${pointBudget} Punkte auf die vorgegebenen Optionen.`);
    }
    return { choices: value, words: [] };
  }
  if (slide?.type === "grid") {
    if (!Array.isArray(value) || value.length !== slide.options.length * 2
      || !value.every((score, index): score is number | null => {
        const horizontal = index % 2 === 0;
        if (score === null) return slide.allowSkip && value[horizontal ? index + 1 : index - 1] === null;
        const axis = horizontal ? slide.x : slide.y;
        return typeof score === "number" && score >= axis.min && score <= axis.max;
      })) {
      throw new HttpError(400, "Bewerte jede Option auf beiden Achsen oder überspringe sie, falls erlaubt.");
    }
    return { choices: value, words: [] };
  }
  if (slide?.type === "guess") {
    if (typeof value !== "number" || slide.min === undefined || slide.max === undefined || value < slide.min || value > slide.max) {
      throw new HttpError(400, "Gib eine Zahl innerhalb des vorgegebenen Bereichs ein.");
    }
    return { choices: [value], words: [] };
  }
  if (slide?.type === "quiz-text") {
    if (typeof value !== "string" || value.length > maxQuizAnswerLength) {
      throw new HttpError(400, `Gib eine Antwort mit höchstens ${maxQuizAnswerLength} Zeichen ein.`);
    }
    return { choices: [], words: [value] };
  }
  if (slide?.type === "pin") {
    if (!Array.isArray(value) || value.length !== 2
      || !value.every((coordinate): coordinate is number => typeof coordinate === "number" && coordinate >= 0 && coordinate <= imageCoordinateMax)) {
      throw new HttpError(400, "Setze eine Markierung innerhalb des Bildes.");
    }
    return { choices: value, words: [] };
  }
  if (slide?.type === "cloud") {
    const terms = typeof value === "string" ? [value] : z.array(word).safeParse(value).data ?? [];
    const limit = slide.allowMoreWords ? 1 : slide.maxWords ?? 1;
    const unique = [...new Map(terms.map((term) => [normalizeWord(term), term])).values()];
    if (!unique.length || terms.length > limit || terms.some((term) => term.length > 40)) {
      throw new HttpError(400, `Gib bis zu ${limit} ${limit === 1 ? "Begriff" : "Begriffe"} mit maximal 40 Zeichen ein.`);
    }
    return { choices: [], words: unique };
  }
  if (slide?.type !== "open" || typeof value !== "string") {
    throw new HttpError(400, "Gib einen gültigen Text ein.");
  }
  return { choices: [], words: [value] };
}

export async function saveAnswer(id: string, guest: Guest, input: unknown) {
  const { index, value, round, entry, ticket } = answerSchema.parse(input);
  const added = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, guest, "share");
    if (round !== answerRound(room, index)) {
      throw new HttpError(409, "Eine neue Runde hat begonnen. Wähle deine Antwort erneut.");
    }
    if (room.content.settings?.pace === "survey") await requireEarlierSurveyAnswers(tx, room, guest.key, index);
    const slide = room.content.slides[index];
    const limit = answerEntryLimit(slide);
    if (entry >= limit) throw new HttpError(409, "Das Limit für diese Frage ist erreicht.");
    const author = and(eq(answers.roomId, id), eq(answers.slideIndex, index), eq(answers.participantKey, guest.key));
    const findPrevious = () => tx.select().from(answers).where(and(author, eq(answers.entryIndex, entry))).limit(1);
    const checkRetry = async (previous: typeof answers.$inferSelect) => {
      const prepared = prepareAnswer(slide, value);
      const extras = previous.body === null ? [] : await tx.select({ body: wordEntries.body }).from(wordEntries)
        .where(eq(wordEntries.answerId, previous.id)).orderBy(wordEntries.position);
      const pastChoices = previous.selections ?? (previous.choice === null ? [] : [previous.choice]);
      const pastWords = previous.body === null ? [] : [previous.body, ...extras.map(({ body }) => body)];
      if (JSON.stringify(pastChoices) !== JSON.stringify(prepared.choices) || JSON.stringify(pastWords) !== JSON.stringify(prepared.words)) {
        throw new HttpError(409, limit > 1 ? "An dieser Stelle wurde bereits ein Beitrag gespeichert."
          : "Für diese Folie wurde bereits eine Antwort abgegeben.");
      }
    };
    const [previous] = await findPrevious();
    if (previous) return checkRetry(previous);
    const available = room.content.settings?.pace === "survey" ? surveySlide(room, index)
      : room.slideIndex === index || canFinishAnswer(room, index, now, guest.key, ticket, entry);
    if (!available || !accepting(room, slide, now, index)) throw new HttpError(409, "Diese Folie nimmt keine Antworten mehr an.");
    if (participantNameMode(room.content) === "required" && !(await readParticipant(tx, id, guest.key)).name) {
      throw new HttpError(409, "Gib zuerst deinen Namen an.");
    }
    const { choices, words } = prepareAnswer(slide, value);
    if (entry > 0) {
      const earlier = await tx.select({ index: answers.entryIndex, body: answers.body }).from(answers)
        .where(and(author, lt(answers.entryIndex, entry)));
      if (!earlier.some(({ index }) => index === entry - 1)) {
        throw new HttpError(409, "Sende zuerst deinen vorherigen Beitrag.");
      }
      if (slide.type === "cloud" && earlier.some(({ body }) => body !== null && normalizeWord(body) === normalizeWord(words[0]))) {
        throw new HttpError(409, "Diesen Begriff hast du bereits gesendet.");
      }
    }
    const numericArray = slide.type === "scale" || slide.type === "ranking" || slide.type === "points" || slide.type === "guess" || slide.type === "grid" || slide.type === "pin";
    const defaultStatus: TextStatus = needsResponseReview(slide) ? "pending" : "visible";
    const languages = isTextResponseSlide(slide) ? room.content.settings?.textFilter ?? [] : [];
    const contributions = words.map((body) => ({ body, status: matchesWordFilter(body, languages) ? "hidden" as const : defaultStatus }));
    const [first, ...rest] = contributions;
    const status = first?.status ?? defaultStatus;
    const [saved] = await tx.insert(answers).values({
      roomId: id, slideIndex: index, participantKey: guest.key, entryIndex: entry, choice: numericArray ? null : choices[0] ?? null,
      selections: numericArray || choices.length > 1 ? choices : null, body: first?.body ?? null,
      status, publishedAt: slide.type === "open" && status === "visible" ? sql`clock_timestamp()` : undefined,
      correct: isCorrectQuizAnswer(slide, slide.type === "quiz" ? choices[0] ?? undefined : words[0]),
      // Kept for wrong answers too, so a later correction by the host rewards the original response time.
      speedPoints: (slide.type === "quiz" || slide.type === "quiz-text") && room.deadline 
        ? slide.scoring === "fixed" ? maxQuizPoints : quizSpeedPoints(slide.seconds, room.deadline.getTime() - now.getTime()) : null,
    }).onConflictDoNothing().returning({ id: answers.id });
    if (saved) {
      if (rest.length) await tx.insert(wordEntries).values(rest.map((item, i) => ({ answerId: saved.id, position: i + 1, ...item })));
      const visible = contributions.length ? contributions.some(({ status }) => status === "visible") : defaultStatus === "visible";
      return { notifyGuests: visible && sharesResultsOnDevices(room, index) };
    }
    const [concurrent] = await findPrevious();
    if (concurrent) return checkRetry(concurrent);
    throw new HttpError(409, "Die Antwort konnte nicht gespeichert werden.");
  });
  if (added) notify(id, added.notifyGuests ? "all" : "hosts");
}

const textStatus = z.enum(["visible", "hidden"]);

export async function moderateAnswer(id: string, answerId: string, owner: string, input: unknown) {
  const { status, index } = z.object({ status: textStatus, index: z.number().int().min(0).max(maxDeckSlides - 1) }).parse(input);
  const notifyGuests = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "share");
    const slide = room.content.slides[index];
    if (ended(room, now) || room.slideIndex !== index || (slide?.type !== "cloud" && slide?.type !== "open")) {
      throw new HttpError(409, "Diese Folie ist nicht aktiv.");
    }
    const publishedAt = status === "visible"
      ? sql`case when ${answers.status} = 'visible' then ${answers.publishedAt} else clock_timestamp() end` : null;
    const [saved] = await tx.update(answers).set({ status, ...(slide.type === "open" && { publishedAt }) })
      .where(and(eq(answers.roomId, id), eq(answers.id, answerId), eq(answers.slideIndex, index)))
      .returning({ id: answers.id });
    if (saved) return sharesResultsOnDevices(room, index) || (slide.type === "open" && Boolean(room.slideStates[index]?.responseVoting));
    const [entry] = await tx.select({ id: wordEntries.id }).from(wordEntries)
      .innerJoin(answers, eq(wordEntries.answerId, answers.id))
      .where(and(eq(wordEntries.id, answerId), eq(answers.roomId, id), eq(answers.slideIndex, index)));
    if (!entry) throw new HttpError(404, "Die Antwort wurde nicht gefunden.");
    await tx.update(wordEntries).set({ status }).where(eq(wordEntries.id, entry.id));
    return sharesResultsOnDevices(room, index);
  });
  notify(id, notifyGuests ? "all" : "hosts");
}

export async function moderateWord(id: string, answerId: string, owner: string, input: unknown) {
  const { action, index } = z.object({
    action: z.enum(["approve", "hide", "restore"]), index: z.number().int().min(0).max(maxDeckSlides - 1),
  }).parse(input);
  const { changed, notifyGuests } = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    if (ended(room, now) || room.slideIndex !== index || room.content.slides[index]?.type !== "cloud") {
      throw new HttpError(409, "Diese Wortwolke ist nicht aktiv.");
    }
    const { rows, entries } = await readResponses(tx, id, index);
    const example = rows.find((row) => row.id === answerId) ?? entries.find((entry) => entry.id === answerId);
    if (example?.body == null) throw new HttpError(404, "Der Begriff wurde nicht gefunden.");
    const term = normalizeWord(example.body);
    const status = action === "hide" ? "hidden" : "visible";
    const previous = action === "approve" ? "pending" : action === "restore" ? "hidden" : undefined;
    const matches = ({ body, status: current }: { body: string | null; status: TextStatus }) =>
      body !== null && current !== status && (!previous || current === previous) && normalizeWord(body) === term;
    const answerIds = rows.filter(matches).map(({ id }) => id);
    const wordIds = entries.filter(matches).map(({ id }) => id);
    if (answerIds.length) await tx.update(answers).set({ status }).where(inArray(answers.id, answerIds));
    if (wordIds.length) await tx.update(wordEntries).set({ status }).where(inArray(wordEntries.id, wordIds));
    return { changed: answerIds.length > 0 || wordIds.length > 0, notifyGuests: sharesResultsOnDevices(room, index) };
  });
  if (changed) notify(id, notifyGuests ? "all" : "hosts");
}

export async function gradeTextQuizAnswer(id: string, answerId: string, owner: string, input: unknown) {
  const { index, correct } = z.object({ index: z.number().int().min(0).max(maxDeckSlides - 1), correct: z.boolean() }).parse(input);
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, { viewer: "host", owner }, "update");
    const slide = room.content.slides[index];
    if (ended(room, now) || room.slideIndex !== index || slide?.type !== "quiz-text") {
      throw new HttpError(409, "Diese Quizfrage ist nicht aktiv.");
    }
    if (!room.deadline || accepting(room, slide, now)) {
      throw new HttpError(409, "Die Antworten können geprüft werden, sobald die Quizfrage geschlossen ist.");
    }
    const filter = and(eq(answers.roomId, id), eq(answers.slideIndex, index));
    const submitted = await tx.select({ id: answers.id, body: answers.body }).from(answers).where(filter);
    const target = submitted.find((answer) => answer.id === answerId);
    if (target?.body == null) throw new HttpError(404, "Die Quizantwort wurde nicht gefunden.");
    const normalized = normalizeWord(target.body);
    const ids = submitted.filter(({ body }) => body !== null && normalizeWord(body) === normalized).map(({ id }) => id);
    await tx.update(answers).set({ correct }).where(and(filter, inArray(answers.id, ids)));
  });
  notify(id);
}

export async function submitQuestion(id: string, guest: Guest, input: unknown, requested?: number) {
  const { body, submission } = z.object({
    body: z.string().trim().min(1).max(400),
    submission: z.uuid(),
  }).parse(input);
  const added = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, guest, "share");
    await tx.select({ key: participants.key }).from(participants)
      .where(and(eq(participants.roomId, id), eq(participants.key, guest.key))).for("update");
    const [previous] = await tx.select().from(questions).where(eq(questions.id, submission));
    if (previous) {
      if (previous.roomId === id && previous.participantKey === guest.key && previous.body === body) return false;
      throw new HttpError(409, "Diese Frage konnte nicht gespeichert werden.");
    }
    const index = participantSlideIndex(room, requested);
    if (room.content.settings?.pace === "survey") await requireEarlierSurveyAnswers(tx, room, guest.key, index);
    if (!questionsOpen(room, now, index)) throw new HttpError(409, "Für diese Folie sind Publikumsfragen geschlossen.");
    const [{ total }] = await tx.select({ total: count() }).from(questions)
      .where(and(eq(questions.roomId, id), eq(questions.participantKey, guest.key)));
    if (total >= 5) throw new HttpError(409, "Du hast bereits fünf Fragen eingereicht.");
    const status = (room.content.settings ?? defaultSettings).moderateQuestions ? "pending" : "visible";
    const [saved] = await tx.insert(questions).values({ id: submission, roomId: id, participantKey: guest.key, body, status, slideIndex: index })
      .onConflictDoNothing().returning({ id: questions.id });
    if (!saved) throw new HttpError(409, "Diese Frage konnte nicht gespeichert werden.");
    return status;
  });
  if (added) notify(id, added === "pending" ? "host" : "all");
}

export async function moderateQuestion(id: string, questionId: string, access: ModerationAccess, input: unknown) {
  const status = z.object({ status: z.enum(["visible", "hidden", "answered"]) }).parse(input).status;
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, access, "update");
    if (ended(room, now)) throw new HttpError(409, "Das Q&A ist geschlossen.");
    const filter = and(eq(questions.roomId, id), eq(questions.id, questionId));
    const [question] = await tx.select({ status: questions.status }).from(questions).where(filter);
    if (!question) throw new HttpError(404, "Die Frage wurde nicht gefunden.");
    if (status === "answered" && question.status !== "visible" && question.status !== "answered") {
      throw new HttpError(409, "Gib die Frage zuerst frei.");
    }
    await tx.update(questions).set({ status }).where(filter);
    if (status !== "visible" && room.spotlightId === questionId) {
      await tx.update(rooms).set({ spotlightId: null }).where(eq(rooms.id, id));
    }
  });
  notify(id);
}

export async function spotlightQuestion(id: string, access: ModerationAccess, input: unknown) {
  const { question } = z.object({ question: z.uuid().nullable() }).parse(input);
  await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, access, "update");
    if (ended(room, now)) throw new HttpError(409, "Das Q&A ist geschlossen.");
    if (question) {
      const [visible] = await tx.select({ id: questions.id }).from(questions)
        .where(and(eq(questions.roomId, id), eq(questions.id, question), eq(questions.status, "visible")));
      if (!visible) throw new HttpError(404, "Nur freigegebene, offene Fragen können gezeigt werden.");
    }
    await tx.update(rooms).set({ spotlightId: question }).where(eq(rooms.id, id));
  });
  notify(id);
}

export async function voteQuestion(id: string, questionId: string, guest: Guest, requested?: number) {
  const added = await db.transaction(async (tx) => {
    const { room, now } = await lockedRoom(tx, id, guest, "share");
    const [question] = await tx.select({ status: questions.status, index: questions.slideIndex }).from(questions)
      .where(and(eq(questions.roomId, id), eq(questions.id, questionId))).for("share");
    if (!question || question.status === "hidden" || question.status === "pending") {
      throw new HttpError(404, "Die Frage wurde nicht gefunden.");
    }
    const index = participantSlideIndex(room, requested);
    if (room.content.settings?.pace === "survey") await requireEarlierSurveyAnswers(tx, room, guest.key, Math.max(index, question.index ?? -1));
    if (question.status !== "visible" || !questionVotingOpen(room, now, index)) {
      throw new HttpError(409, "Für diese Frage ist die Abstimmung geschlossen.");
    }
    const [saved] = await tx.insert(votes).values({ questionId, participantKey: guest.key })
      .onConflictDoNothing().returning({ questionId: votes.questionId });
    return Boolean(saved);
  });
  if (added) notify(id);
}

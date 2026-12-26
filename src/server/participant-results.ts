import { and, asc, desc, eq, isNotNull, lte, or } from "drizzle-orm";
import type { Response } from "express";
import writeExcelFile, { type Cell, type Row, type Sheet } from "write-excel-file/node";
import { formFieldTexts, readFormAnswer } from "../shared/form-fields";
import { imageCoordinateMax, isPoll, isQuiz, participantLabel, type NumericAnswer, type Slide } from "../shared/model";
import type { ParticipantAnswer, ParticipantResults } from "../shared/participant-results";
import { db, type Transaction } from "./db";
import { HttpError } from "./http";
import { readResponses } from "./response-data";
import { databaseTime, ended, readRoom, type Room } from "./rooms";
import { decks, participants, rooms } from "./schema";

const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const maxExportedSessions = 50;
const maxCellLength = 32_000;

type Answer = Awaited<ReturnType<typeof readResponses>>["rows"][number];

const percent = (coordinate: number | null) => `${Math.round((coordinate ?? 0) / imageCoordinateMax * 100)} %`;

function groupBy<Item, Key>(items: Item[], key: (item: Item) => Key) {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

function numericText(slide: Slide, values: NumericAnswer): string | number {
  if (slide.type === "scale") {
    if (slide.statements.length === 1) return values[0] ?? "Übersprungen";
    return slide.statements.map((statement, index) => `${statement}: ${values[index] ?? "übersprungen"}`).join("; ");
  }
  if (slide.type === "ranking") {
    return values.flatMap((option, position) => option === null ? [] : [`${position + 1}. ${slide.options[option]}`]).join("; ");
  }
  if (slide.type === "points") return slide.options.map((option, index) => `${option}: ${values[index] ?? 0}`).join("; ");
  if (slide.type === "grid") {
    return slide.options.map((option, index) => {
      const [x, y] = [values[index * 2], values[index * 2 + 1]];
      return x === null || y === null ? `${option}: übersprungen` : `${option}: ${slide.x.label} ${x}, ${slide.y.label} ${y}`;
    }).join("; ");
  }
  if (slide.type === "pin") return `x ${percent(values[0])} · y ${percent(values[1])}`;
  return values[0] ?? "";
}

function answerText(slide: Slide, entries: Answer[], words: Map<string, string[]>, named: boolean): string | number {
  const [first] = entries;
  if (slide.type === "form") {
    // A form may ask for a name or address. Without announced names it must not identify the other answers.
    if (!named) return "Ausgefüllt";
    const answer = readFormAnswer(slide.fields, first.body);
    return answer ? slide.fields.map((field, index) => `${field.label}: ${formFieldTexts(field, answer.fields[index]).join(", ") || "–"}`).join("; ") : "";
  }
  if (slide.type === "choice" || slide.type === "quiz") {
    return (first.selections ?? [first.choice]).flatMap((option) => option === null ? [] : [slide.options[option] ?? ""]).join("; ");
  }
  if (first.selections) return numericText(slide, first.selections);
  return entries.flatMap(({ id, body }) => body === null ? [] : [body, ...words.get(id) ?? []]).join(slide.type === "cloud" ? ", " : " | ");
}

async function readParticipantResults(tx: Transaction, room: Room): Promise<ParticipantResults> {
  const { slides, settings, title } = room.content;
  const { rows, entries } = await readResponses(tx, room.id);
  const people = await tx.select({ key: participants.key, number: participants.number, name: participants.name }).from(participants)
    .where(eq(participants.roomId, room.id)).orderBy(asc(participants.number));
  const words = groupBy(entries, ({ answerId }) => answerId);
  const wordTexts = new Map([...words].map(([id, group]) => [id, group.map(({ body }) => body)]));
  const byParticipant = groupBy(rows, ({ participantKey }) => participantKey);
  const answeredSlides = new Set(rows.map(({ index }) => index));
  const questions = slides.flatMap((slide, index) => isPoll(slide.type) && (!slide.presentation?.skip || answeredSlides.has(index))
    ? [{ index, title: slide.title, type: slide.type }] : []);
  const named = settings?.participantNames === true;
  return {
    title, named, questions, scored: questions.some(({ type }) => isQuiz(type)),
    startedAt: room.startedAt.toISOString(), endedAt: (room.endedAt ?? room.expiresAt)?.toISOString(),
    participants: people.map(({ key, number, name }) => {
      const own = groupBy(byParticipant.get(key) ?? [], ({ index }) => index);
      const answers = questions.map(({ index }): ParticipantAnswer | null => {
        const slide = slides[index];
        const given = own.get(index)?.toSorted((a, b) => a.entryIndex - b.entryIndex);
        if (!given?.length) return null;
        const [{ correct, speedPoints }] = given;
        return {
          text: answerText(slide, given, wordTexts, named),
          quiz: isQuiz(slide.type) ? { correct, points: correct ? speedPoints ?? 1 : 0 } : undefined,
        };
      });
      return {
        number, name: participantLabel({ number, name: named && name || undefined }), answers,
        answered: answers.filter((answer) => answer !== null).length,
        points: answers.reduce((sum, answer) => sum + (answer?.quiz?.points ?? 0), 0),
      };
    }),
  };
}

async function readEndedRoom(tx: Transaction, id: string, owner: string) {
  const room = await readRoom(tx, id, { viewer: "host", owner });
  if (!ended(room, await databaseTime(tx))) throw new HttpError(409, "Beende die Sitzung, um die Ergebnisse pro Person zu sehen.");
  return room;
}

export async function getParticipantResults(id: string, owner: string) {
  return db.transaction(async (tx) => readParticipantResults(tx, await readEndedRoom(tx, id, owner)), snapshot);
}

const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });
const heading = (value: string): Cell => ({ value: value.slice(0, maxCellLength), type: String, fontWeight: "bold", wrap: true, alignVertical: "top" });
// Text cells are written as strings, so spreadsheet apps never evaluate an answer as a formula.
const cell = (value: string | number): Cell => typeof value === "number" ? { value, type: Number }
  : { value: value.slice(0, maxCellLength), type: String, wrap: true, alignVertical: "top" };

function sessionSheet(sheet: string, { questions, participants, scored }: ParticipantResults): Sheet<Buffer> {
  const header: Row = [heading("Teilnehmende"), heading("Beantwortet"), ...(scored ? [heading("Quizpunkte")] : [])];
  const columns = [{ width: 24 }, { width: 12 }, ...(scored ? [{ width: 12 }] : [])];
  for (const { index, title, type } of questions) {
    header.push(heading(`${index + 1}. ${title}`));
    columns.push({ width: 32 });
    if (!isQuiz(type)) continue;
    header.push(heading(`${index + 1}. Richtig`), heading(`${index + 1}. Punkte`));
    columns.push({ width: 12 }, { width: 12 });
  }
  const data = participants.map(({ name, answered, points, answers }): Row => [
    cell(name), cell(answered), ...(scored ? [cell(points)] : []),
    ...questions.flatMap(({ type }, position): Row => {
      const answer = answers[position];
      if (!isQuiz(type)) return [answer && cell(answer.text)];
      return [answer && cell(answer.text), answer?.quiz ? cell(answer.quiz.correct ? "Ja" : "Nein") : null, cell(answer?.quiz?.points ?? 0)];
    }),
  ]);
  return { sheet, data: [header, ...data], columns, stickyRowsCount: 1, stickyColumnsCount: 1 };
}

function workbook(sessions: ParticipantResults[]) {
  const sheetNames = sessions.map((_, index) => `Sitzung ${index + 1}`);
  const overview: Sheet<Buffer> = {
    sheet: "Übersicht", columns: [{ width: 14 }, { width: 44 }, { width: 22 }, { width: 22 }, { width: 14 }, { width: 14 }],
    data: [
      ["Tabellenblatt", "Präsentation", "Beginn", "Ende", "Teilnehmende", "Fragen"].map(heading),
      ...sessions.map(({ title, startedAt, endedAt, participants, questions }, index) => [
        cell(sheetNames[index]), cell(title), cell(dateFormat.format(new Date(startedAt))),
        cell(endedAt ? dateFormat.format(new Date(endedAt)) : ""), cell(participants.length), cell(questions.length),
      ]),
    ],
  };
  return writeExcelFile([overview, ...sessions.map((session, index) => sessionSheet(sheetNames[index], session))]).toBuffer();
}

export async function sessionWorkbook(id: string, owner: string) {
  return workbook([await getParticipantResults(id, owner)]);
}

export async function deckWorkbook(id: string, owner: string) {
  const sessions = await db.transaction(async (tx) => {
    const [deck] = await tx.select({ id: decks.id }).from(decks).where(and(eq(decks.id, id), eq(decks.ownerId, owner)));
    if (!deck) throw new HttpError(404, "Die Präsentation wurde nicht gefunden.");
    const finished = await tx.select().from(rooms)
      .where(and(eq(rooms.deckId, id), or(isNotNull(rooms.endedAt), lte(rooms.expiresAt, await databaseTime(tx)))))
      .orderBy(desc(rooms.startedAt), desc(rooms.endedAt)).limit(maxExportedSessions);
    const results: ParticipantResults[] = [];
    for (const room of finished) results.push(await readParticipantResults(tx, room));
    return results;
  }, snapshot);
  if (!sessions.length) throw new HttpError(409, "Für diese Präsentation gibt es noch keine beendete Sitzung.");
  return workbook(sessions);
}

export function sendWorkbook(res: Response, name: string, file: Buffer) {
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").attachment(name).send(file);
}

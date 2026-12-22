import { count, eq } from "drizzle-orm";
import { formFieldTexts, readFormAnswer } from "../shared/form-fields";
import { imageCoordinateMax, inTarget, type NumericAnswer } from "../shared/model";
import { reactionLabels } from "../shared/reactions";
import { summarizeGrid, summarizeGuess, summarizePins, summarizePoints, summarizeRanking, summarizeScale, withinTolerance } from "../shared/poll-results";
import { db } from "./db";
import { HttpError } from "./http";
import { databaseTime, ended, readRoom } from "./rooms";
import { readResponses } from "./response-data";
import { readResponseVotes } from "./response-voting";
import { readReactionTotals } from "./reactions";
import { questions, votes } from "./schema";

type Cell = string | number;

function csvCell(value: Cell) {
  const text = String(value);
  // Spreadsheet importers interpret formula prefixes even in quoted cells.
  const neutral = typeof value === "string" && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + neutral.replaceAll('"', '""') + '"';
}

const meanFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2, useGrouping: false });

export async function sessionReport(id: string, owner: string) {
  return db.transaction(async (tx) => {
    const room = await readRoom(tx, id, { viewer: "host", owner });
    if (!ended(room, await databaseTime(tx))) throw new HttpError(409, "Beende die Sitzung, um die Ergebnisse zu exportieren.");
    const { rows: responses, entries } = await readResponses(tx, id);
    const audienceQuestions = await tx.select({ index: questions.slideIndex, body: questions.body, status: questions.status, total: count(votes.questionId) })
      .from(questions).leftJoin(votes, eq(votes.questionId, questions.id)).where(eq(questions.roomId, id))
      .groupBy(questions.id).orderBy(questions.createdAt, questions.id);
    const reactions = room.content.settings?.reactions?.length ? await readReactionTotals(tx, id) : [];
    const labels = { pending: "Zur Prüfung", visible: "Freigegeben", hidden: "Ausgeblendet", answered: "Beantwortet",
      correct: "Richtig", incorrect: "Falsch" };
    const rows: Cell[][] = [["Art", "Folie", "Folientitel", "Antwort oder Frage", "Status", "Anzahl Antworten oder Stimmen"]];
    const counts = new Map<string, { index: number; label: string; status: keyof typeof labels; total: number }>();
    const numeric = new Map<number, NumericAnswer[]>();
    const formCounts = new Map<number, number>();
    const formRows: Cell[][] = [];
    function add(index: number, label: string, status: keyof typeof labels) {
      const key = JSON.stringify([index, label, status]);
      const existing = counts.get(key);
      if (existing) existing.total++;
      else counts.set(key, { index, label, status, total: 1 });
    }
    for (const { index, choice, selections, body, status, correct } of responses) {
      const slide = room.content.slides[index];
      if (slide?.type === "form") {
        const answer = readFormAnswer(slide.fields, body);
        if (!answer) continue;
        const submission = (formCounts.get(index) ?? 0) + 1;
        formCounts.set(index, submission);
        slide.fields.forEach((field, position) => {
          const values = formFieldTexts(field, answer.fields[position]);
          for (const value of values.length ? values : [""]) {
            formRows.push(["Formularantwort", index + 1, slide.title, value,
              values.length ? "Erfasst" : "Übersprungen", Number(Boolean(values.length)), submission, position + 1, field.label]);
          }
        });
      } else if (slide?.type === "quiz" || slide?.type === "choice") {
        for (const option of selections ?? (choice === null ? [] : [choice])) {
          if (option !== null) add(index, slide.options[option] ?? "", status);
        }
      } else if ((slide?.type === "scale" || slide?.type === "ranking" || slide?.type === "points" || slide?.type === "guess" || slide?.type === "grid" || slide?.type === "pin") && selections) {
        const collected = numeric.get(index);
        if (collected) collected.push(selections);
        else numeric.set(index, [selections]);
      } else if (body !== null) add(index, body, slide?.type === "quiz-text" ? correct ? "correct" : "incorrect" : status);
    }
    for (const { index, body, status } of entries) add(index, body, status);
    for (const { index, label, status, total } of counts.values()) {
      const kind = status === "correct" || status === "incorrect" ? "Quizantwort" : "Antwort";
      rows.push([kind, index + 1, room.content.slides[index]?.title ?? "", label, labels[status], total]);
    }
    if (Object.values(room.slideStates).some(({ responseVoting }) => responseVoting)) {
      for (const { index, text, votes } of await readResponseVotes(tx, id)) {
        const slide = room.content.slides[index];
        if (slide?.type === "open" && room.slideStates[index]?.responseVoting) {
          rows.push(["Beitragsstimme", index + 1, slide.title, text, labels.visible, votes]);
        }
      }
    }
    for (const [index, submissions] of numeric) {
      const slide = room.content.slides[index];
      if (slide?.type === "scale") {
        summarizeScale(slide, submissions).forEach(({ counts, skipped }, i) => {
          const label = slide.statements[i];
          counts.forEach((total, offset) => {
            if (total) rows.push(["Skalenwert", index + 1, slide.title, label, `Wert ${slide.min + offset}`, total]);
          });
          if (skipped) rows.push(["Skalenwert", index + 1, slide.title, label, "Übersprungen", skipped]);
        });
      } else if (slide?.type === "ranking") {
        summarizeRanking(slide, submissions).forEach(({ option, counts }) => {
          counts.forEach((total, position) => {
            if (total) rows.push(["Rangplatz", index + 1, slide.title, slide.options[option], `Platz ${position + 1}`, total]);
          });
        });
      } else if (slide?.type === "points") {
        for (const { option, points, voters } of summarizePoints(slide, submissions)) {
          rows.push(["Punkteverteilung", index + 1, slide.title, slide.options[option], `${points} Punkte insgesamt`, voters]);
        }
      } else if (slide?.type === "guess") {
        for (const { value, count } of summarizeGuess(slide, submissions).values) {
          rows.push(["Schätzwert", index + 1, slide.title, value,
            withinTolerance(slide, value) ? "Innerhalb des Lösungsbereichs" : "Außerhalb des Lösungsbereichs", count]);
        }
      } else if (slide?.type === "grid") {
        summarizeGrid(slide, submissions).forEach(({ average, rated, skipped, positions }, option) => {
          const label = slide.options[option];
          const coordinate = ({ x, y }: { x: number; y: number }) =>
            `${slide.x.label} ${meanFormat.format(x)} / ${slide.y.label} ${meanFormat.format(y)}`;
          if (average) rows.push(["Rastermittelwert", index + 1, slide.title, label, coordinate(average), rated]);
          for (const point of positions) rows.push(["Rasterkoordinate", index + 1, slide.title, label, coordinate(point), point.count]);
          if (skipped) rows.push(["Rasterkoordinate", index + 1, slide.title, label, "Übersprungen", skipped]);
        });
      } else if (slide?.type === "pin") {
        for (const point of summarizePins(slide, submissions).positions) {
          const label = `x ${meanFormat.format(point.x / imageCoordinateMax * 100)} % · y ${meanFormat.format(point.y / imageCoordinateMax * 100)} %`;
          const status = slide.target ? inTarget(point, slide.target) ? "Im Zielbereich" : "Außerhalb des Zielbereichs" : "Markierung";
          rows.push(["Bildmarkierung", index + 1, slide.title, label, status, point.count]);
        }
      }
    }
    for (const { index, body, status, total } of audienceQuestions) {
      const slide = index !== null ? room.content.slides[index] : undefined;
      rows.push(["Publikumsfrage", slide && index !== null ? index + 1 : "", slide?.title ?? "", body, labels[status], total]);
    }
    for (const { index, kind, count } of reactions) {
      rows.push(["Publikumsreaktion", index + 1, room.content.slides[index]?.title ?? "", reactionLabels[kind], "", count]);
    }
    if (formRows.length) {
      rows[0].push("Formular-Einsendung", "Feldnummer", "Formularfeld");
      for (const row of rows.slice(1)) row.push("", "", "");
      rows.push(...formRows);
    }
    return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

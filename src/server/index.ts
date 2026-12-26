import { access } from "node:fs/promises";
import path from "node:path";
import { toNodeHandler } from "better-auth/node";
import cookieParser from "cookie-parser";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { maxDeckSlides, maxImageBatchBytes, maxImageUploadBytes, maxOpenResponses, slideImageIds } from "../shared/model";
import { maxAudioUploadBytes } from "../shared/quiz-music";
import { videoFrameSources } from "../shared/video";
import { sendAudio, uploadAudio } from "./audio";
import { auth } from "./auth";
import { config } from "./config";
import { db, pool } from "./db";
import { deckRoutes } from "./decks";
import { closeStreams, subscribe } from "./events";
import { folderRoutes } from "./folders";
import { handleError, hostId, HttpError, readId } from "./http";
import { sendImage, uploadImage, uploadImageBatch } from "./images";
import { updateLiveQuestionText } from "./live-question-text";
import { deckWorkbook, getParticipantResults, sendWorkbook, sessionWorkbook } from "./participant-results";
import { resetParticipantName, setParticipantName } from "./participants";
import { changeReaction } from "./reactions";
import { saveResponseVotes } from "./response-voting";
import { resetRoomAnswers } from "./reset-answers";
import { gradeTextQuizAnswer, moderateAnswer, moderateQuestion, moderateWord, saveAnswer, spotlightQuestion, submitQuestion, voteQuestion } from "./responses";
import { accessFor, answerTicketSchema, canFinishAnswer, controlRoom, createRoom, ended, firstUnansweredRequiredQuestion, guestAccess, handOffSurvey, joinRoom, maintainRooms, moderationLink, readRoom, redeemModeration } from "./rooms";
import { comparisonEntries, getResultGroups, getState } from "./state";
import { sessionReport } from "./reports";
import { changeResultShare, getPrintReport, getResultShare, getSharedImage, getSharedResults, redeemResultLink } from "./shared-results";

const app = express();
app.disable("x-powered-by");
if (config.TRUST_PROXY) app.set("trust proxy", 1);
// https://developers.google.com/tag-platform/security/guides/csp
const analyticsSources = config.GA_MEASUREMENT_ID
  ? ["https://*.googletagmanager.com", "https://*.google-analytics.com", "https://*.analytics.google.com"] : [];
app.use(helmet({
  contentSecurityPolicy: { directives: {
    scriptSrc: ["'self'", ...analyticsSources.slice(0, 1)],
    connectSrc: ["'self'", ...analyticsSources],
    imgSrc: ["'self'", "data:", ...analyticsSources],
    frameSrc: ["'self'", ...videoFrameSources],
    styleSrcAttr: ["'unsafe-inline'"],
    upgradeInsecureRequests: config.secureCookies ? [] : null,
  } },
  strictTransportSecurity: config.secureCookies,
}));
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use("/api", (req, res, next) => {
  const safe = ["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (!safe && ((req.headers.origin && req.headers.origin !== config.origin) || req.headers["sec-fetch-site"] === "cross-site")) {
    res.status(403).json({ error: "Diese Anfrage stammt aus einer anderen Website." });
    return;
  }
  next();
});

const limit = (max: number, windowMs: number) => rateLimit({
  limit: max, windowMs, standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: "Zu viele Anfragen. Versuche es in Kürze erneut." },
});
app.post(["/api/auth/sign-up/email", "/api/auth/request-password-reset", "/api/auth/send-verification-email"], limit(30, 60000));
app.post("/api/auth/sign-in/email", limit(60, 60000));
app.all("/api/auth/*splat", toNodeHandler(auth));
app.use(cookieParser());
app.use("/api/decks", deckRoutes);
app.use("/api/folders", folderRoutes);
app.use(express.json({ limit: "256kb" }));

app.get("/api/health", async (_req, res) => {
  try {
    await db.execute(sql`SELECT 1`);
  } catch {
    res.status(503).json({ ok: false });
    return;
  }
  res.json({ ok: true });
});
app.get("/api/config", (_req, res) => {
  res.json({
    name: config.APP_NAME,
    source: config.APP_SOURCE_URL,
    legal: config.APP_LEGAL_URL,
    contact: config.APP_CONTACT_EMAIL,
    analytics: config.GA_MEASUREMENT_ID,
    signIn: config.signInProviders,
  });
});

app.post("/api/decks/:deck/rooms", async (req, res) => {
  const owner = await hostId(req);
  const options = z.object({
    expectedUpdatedAt: z.iso.datetime().optional(),
    startAt: z.number().int().min(0).max(maxDeckSlides - 1).optional(),
  }).parse(req.body ?? {});
  res.json(await createRoom(readId(req.params.deck), owner, options));
});
app.post("/api/images", limit(15, 60000), async (req, res, next) => {
  res.locals.ownerId = await hostId(req);
  next();
}, express.raw({ type: "application/octet-stream", limit: maxImageUploadBytes, inflate: false }), async (req, res) => {
  res.status(201).json(await uploadImage(res.locals.ownerId, req.body));
});
app.post("/api/images/batch", limit(12, 60000), async (req, res, next) => {
  res.locals.ownerId = await hostId(req);
  next();
}, express.raw({ type: "multipart/form-data", limit: maxImageBatchBytes + 65536, inflate: false }), async (req, res) => {
  res.status(201).json(await uploadImageBatch(res.locals.ownerId, req));
});
app.get("/api/images/:image", async (req, res) => {
  await sendImage(res, readId(req.params.image), await hostId(req));
});
app.post("/api/audio", limit(12, 60000), async (req, res, next) => {
  res.locals.ownerId = await hostId(req);
  next();
}, express.raw({ type: "application/octet-stream", limit: maxAudioUploadBytes, inflate: false }), async (req, res) => {
  res.status(201).json(await uploadAudio(res.locals.ownerId, req.body));
});
app.get("/api/audio/:audio", async (req, res) => {
  await sendAudio(req, res, readId(req.params.audio), await hostId(req));
});
app.post("/api/live/join", limit(600, 60000), joinRoom);
app.post("/api/live/:room/join", limit(600, 60000), joinRoom);

const viewers = z.enum(["guest", "host", "screen", "moderator"]);
const slideIndex = z.string().regex(/^\d{1,3}$/u).transform(Number).pipe(z.number().int().min(0).max(maxDeckSlides - 1));
const requestedSlide = slideIndex.optional();
const finishingImage = z.object({
  slide: slideIndex, ticket: answerTicketSchema, entry: z.coerce.number().int().min(0).max(maxOpenResponses - 1).default(0),
});
app.get("/api/live/:room/result-groups", async (req, res) => {
  const owner = await hostId(req);
  const { slide, source } = z.object({ slide: slideIndex, source: slideIndex }).parse(req.query);
  res.json(await getResultGroups(readId(req.params.room), owner, slide, source));
});
app.get("/api/live/:room/result-share", async (req, res) => {
  res.json(await getResultShare(readId(req.params.room), await hostId(req)));
});
app.put("/api/live/:room/result-share", limit(120, 60000), async (req, res) => {
  res.json(await changeResultShare(readId(req.params.room), await hostId(req), req.body, false));
});
app.delete("/api/live/:room/result-share", async (req, res) => {
  res.json(await changeResultShare(readId(req.params.room), await hostId(req), undefined, true));
});
app.post("/api/results/:room/access", limit(120, 60000), async (req, res) => {
  await redeemResultLink(readId(req.params.room), req, res);
});
app.get("/api/results/:room", limit(1200, 60000), async (req, res) => {
  res.json(await getSharedResults(readId(req.params.room), req, requestedSlide.parse(req.query.slide)));
});
app.get("/api/results/:room/print", limit(30, 60000), async (req, res) => {
  res.json(await getPrintReport(readId(req.params.room), req));
});
app.get("/api/results/:room/images/:image", limit(1200, 60000), async (req, res) => {
  await getSharedImage(readId(req.params.room), readId(req.params.image), req, res);
});
app.get("/api/live/:room/images/:image", async (req, res) => {
  const id = readId(req.params.room);
  const image = readId(req.params.image);
  const viewer = z.enum(["guest", "host", "screen"]).parse(req.query.view ?? "guest");
  const access = await accessFor(req, id, viewer);
  const room = await readRoom(db, id, access);
  const now = new Date();
  if (viewer === "guest" && ended(room, now)) throw new HttpError(404, "Die Sitzung ist beendet.");
  const canDisplay = (slide: typeof room.content.slides[number] | undefined) => slideImageIds(slide).includes(image);
  const surveyGuest = access.viewer === "guest" && room.content.settings?.pace === "survey";
  const requiredIndex = surveyGuest ? await firstUnansweredRequiredQuestion(db, room, access.key) : undefined;
  const permitted = viewer === "host" ? room.content.slides.some(canDisplay)
    : surveyGuest ? room.content.slides.some((slide, index) =>
        !slide.presentation?.skip && (requiredIndex === undefined || index <= requiredIndex) && canDisplay(slide))
      : canDisplay(room.content.slides[room.slideIndex]) || (viewer === "screen" && room.revealed &&
        room.content.slides[room.slideIndex]?.presentation?.results !== "private" &&
        comparisonEntries(room, room.slideIndex).some(({ slide, visible }) => visible && canDisplay(slide)));
  if (!permitted) {
    const previous = access.viewer === "guest" && finishingImage.safeParse(req.query);
    if (!previous || !previous.success || !canDisplay(room.content.slides[previous.data.slide]) ||
        !canFinishAnswer(room, previous.data.slide, now, access.key, previous.data.ticket, previous.data.entry)) {
      throw new HttpError(404, "Das Bild gehört nicht zur angezeigten Folie.");
    }
  }
  await sendImage(res, image, room.ownerId);
});
app.get("/api/live/:room/state", async (req, res) => {
  const id = readId(req.params.room);
  const viewer = viewers.parse(req.query.view ?? "guest");
  const access = await accessFor(req, id, viewer);
  const slide = viewer === "host" || viewer === "guest" ? requestedSlide.parse(req.query.slide) : undefined;
  res.json(await getState(id, access, slide));
});
app.get("/api/live/:room/events", limit(1200, 60000), async (req, res) => {
  const id = readId(req.params.room);
  const viewer = viewers.parse(req.query.view ?? "guest");
  const access = await accessFor(req, id, viewer);
  await readRoom(db, id, access);
  subscribe(id, viewer, res);
});
app.get("/api/live/:room/results.csv", async (req, res) => {
  const owner = await hostId(req);
  const csv = await sessionReport(readId(req.params.room), owner);
  res.type("text/csv").attachment("sitzungsergebnisse.csv").send(csv);
});
app.get("/api/live/:room/participant-results", limit(60, 60000), async (req, res) => {
  res.json(await getParticipantResults(readId(req.params.room), await hostId(req)));
});
app.get("/api/live/:room/results.xlsx", limit(30, 60000), async (req, res) => {
  sendWorkbook(res, "sitzungsergebnisse.xlsx", await sessionWorkbook(readId(req.params.room), await hostId(req)));
});
app.get("/api/decks/:deck/results.xlsx", limit(30, 60000), async (req, res) => {
  sendWorkbook(res, "ergebnisse-alle-sitzungen.xlsx", await deckWorkbook(readId(req.params.deck), await hostId(req)));
});
app.get("/api/live/:room/print", limit(30, 60000), async (req, res) => {
  res.json(await getPrintReport(readId(req.params.room), req, await hostId(req)));
});
app.post("/api/live/:room/control", async (req, res) => {
  const owner = await hostId(req);
  await controlRoom(readId(req.params.room), owner, req.body);
  res.sendStatus(204);
});
app.post("/api/live/:room/reset-answers", async (req, res) => {
  await resetRoomAnswers(readId(req.params.room), await hostId(req), req.body);
  res.sendStatus(204);
});
app.patch("/api/live/:room/question-text", async (req, res) => {
  await updateLiveQuestionText(readId(req.params.room), await hostId(req), req.body);
  res.sendStatus(204);
});

app.post("/api/live/:room/answers", limit(1500, 60000), async (req, res) => {
  const id = readId(req.params.room);
  const access = guestAccess(req, id);
  await saveAnswer(id, access, req.body);
  res.sendStatus(204);
});
app.patch("/api/live/:room/participant", limit(600, 60000), async (req, res) => {
  const id = readId(req.params.room);
  await setParticipantName(id, guestAccess(req, id), req.body);
  res.sendStatus(204);
});
app.post("/api/live/:room/participants/:number/reset-name", async (req, res) => {
  const number = z.coerce.number().int().positive().max(100_000).parse(req.params.number);
  await resetParticipantName(readId(req.params.room), await hostId(req), number);
  res.sendStatus(204);
});
app.post("/api/live/:room/next-participant", limit(600, 60000), async (req, res) => {
  await handOffSurvey(readId(req.params.room), req, res);
});
app.patch("/api/live/:room/response-votes", limit(1500, 60000), async (req, res) => {
  const id = readId(req.params.room);
  await saveResponseVotes(id, guestAccess(req, id), req.body);
  res.sendStatus(204);
});
app.post("/api/live/:room/reactions", limit(1500, 60000), async (req, res) => {
  const id = readId(req.params.room);
  await changeReaction(id, guestAccess(req, id), req.body);
  res.sendStatus(204);
});
app.patch("/api/live/:room/answers/:answer", async (req, res) => {
  const owner = await hostId(req);
  await moderateAnswer(readId(req.params.room), readId(req.params.answer), owner, req.body);
  res.sendStatus(204);
});
app.patch("/api/live/:room/words/:answer", async (req, res) => {
  const owner = await hostId(req);
  await moderateWord(readId(req.params.room), readId(req.params.answer), owner, req.body);
  res.sendStatus(204);
});
app.patch("/api/live/:room/quiz-answers/:answer", async (req, res) => {
  const owner = await hostId(req);
  await gradeTextQuizAnswer(readId(req.params.room), readId(req.params.answer), owner, req.body);
  res.sendStatus(204);
});
app.post("/api/live/:room/questions", limit(1500, 60000), async (req, res) => {
  const id = readId(req.params.room);
  const access = guestAccess(req, id);
  await submitQuestion(id, access, req.body, requestedSlide.parse(req.query.slide));
  res.sendStatus(204);
});
function questionAccess(req: express.Request, room: string) {
  return req.query.view === "moderator" ? accessFor(req, room, "moderator") : accessFor(req, room, "host");
}

app.patch("/api/live/:room/questions/:question", async (req, res) => {
  const id = readId(req.params.room);
  const access = await questionAccess(req, id);
  if (access.viewer === "guest") return res.sendStatus(403);
  await moderateQuestion(id, readId(req.params.question), access, req.body);
  res.sendStatus(204);
});
app.post("/api/live/:room/spotlight", async (req, res) => {
  const id = readId(req.params.room);
  const access = await questionAccess(req, id);
  if (access.viewer === "guest") return res.sendStatus(403);
  await spotlightQuestion(id, access, req.body);
  res.sendStatus(204);
});
app.post("/api/live/:room/moderation-link", limit(60, 60000), async (req, res) => {
  const owner = await hostId(req);
  res.json({ token: await moderationLink(readId(req.params.room), owner, true) });
});
app.delete("/api/live/:room/moderation-link", async (req, res) => {
  const owner = await hostId(req);
  await moderationLink(readId(req.params.room), owner, false);
  res.sendStatus(204);
});
app.post("/api/live/:room/moderation", limit(120, 60000), async (req, res) => {
  await redeemModeration(readId(req.params.room), req, res);
});
app.post("/api/live/:room/questions/:question/votes", limit(3000, 60000), async (req, res) => {
  const id = readId(req.params.room);
  const access = guestAccess(req, id);
  await voteQuestion(id, readId(req.params.question), access, requestedSlide.parse(req.query.slide));
  res.sendStatus(204);
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Diese Seite wurde nicht gefunden." }));
// Operator-specific imprint and privacy page. It is mounted at runtime and kept out of the repository.
app.use("/legal", express.static(path.resolve("legal"), { maxAge: 0 }));
const client = path.resolve("dist/client");
// Webmail pages load the logo from another origin.
app.get("/mail-logo.png", (_req, res) => {
  res.set("Cross-Origin-Resource-Policy", "cross-origin").sendFile("mail-logo.png", { root: client });
});
app.use(express.static(client, { index: false, maxAge: 0 }));
app.get(["/results/:room", "/results/:room/print", "/host/:room/print", "/host/:room/participants"], (_req, res) => {
  res.set("X-Robots-Tag", "noindex, nofollow").sendFile("index.html", { root: client });
});
app.get("/{*path}", (_req, res) => res.sendFile("index.html", { root: client }));
app.use(handleError);

pool.on("error", () => console.error("A PostgreSQL connection was interrupted"));
if (config.NODE_ENV === "production") {
  await access(path.join(client, "index.html"));
}
try {
  await maintainRooms();
} catch (error) {
  console.error("Database startup check failed", error instanceof Error ? error.message : "unknown error");
  await pool.end();
  process.exit(1);
}
let maintenance = false;
const timer = setInterval(async () => {
  if (maintenance) return;
  maintenance = true;
  try { await maintainRooms(); }
  catch { console.error("Room and authentication cleanup failed"); }
  finally { maintenance = false; }
}, 30000);
const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`Listening on ${config.HOST}:${config.PORT} (public origin: ${config.origin})`);
});
function shutdown() {
  if (!server.listening) return;
  clearInterval(timer);
  server.close(() => void pool.end());
  closeStreams();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

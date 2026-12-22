import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { provision } from "./harness.mjs";

const test = await provision(3019);
try {
  const host = await test.host();
  const content = { title: "Restart fixture", settings: { questions: "off", moderateQuestions: true, results: "manual", reactions: ["heart"] }, slides: [
    { type: "choice", title: "Keep the original question", options: ["One", "Two"], correctOptions: [1],
      speakerNotes: "Original private notes", presentation: { results: "live" } },
    { type: "quiz", title: "Answer in time", options: ["Yes", "No"], correctIndex: 0, seconds: 10 },
  ] };
  const room = await test.room(host, content);
  const control = (action, index) => test.json(`${room.path}/control`, { method: "POST", cookie: host, data: { action, index } });
  const guest = (await test.join(room.code)).cookie;
  await control("next", -1);
  const answer = (value, index = 0) => test.request(`${room.path}/answers`, { method: "POST", cookie: guest, data: { index, value } });
  assert.deepEqual((await Promise.all([answer(0), answer(1)])).map(({ status }) => status).sort(), [204, 409]);
  const screenState = () => test.json(`${room.path}/state?view=screen`, { cookie: host });
  const beforeSolution = await screenState();
  assert.equal(beforeSolution.results.total, 1);
  assert.equal(Object.hasOwn(beforeSolution.slide, "correctOptions"), false);
  assert.equal((await test.request(`${room.path}/reactions`, { method: "POST", cookie: guest,
    data: { index: 0, kind: "heart", selected: true } })).status, 204);
  await control("show-choice-solution", 0);
  await control("show-instructions", 0);
  const survey = await test.room(host, { title: "Persistent survey",
    settings: { pace: "survey", questions: "off", moderateQuestions: true, results: "live", resultsOnDevices: true },
    slides: [{ type: "choice", title: "Answer in your own time", options: ["One", "Two"], presentation: { requireAnswer: true } },
      { type: "open", title: "What else?", maxResponses: 2, reviewResponses: false, presentation: { requireAnswer: true } },
      { type: "guess", title: "How far?", min: 0, max: 10, solution: 5, presentation: { requireAnswer: true } }] });
  const joinSurvey = () => test.request("/live/join", { method: "POST", data: { survey: survey.id } });
  const surveyJoin = await joinSurvey();
  assert.equal(surveyJoin.status, 200);
  const surveyGuest = surveyJoin.headers.getSetCookie()[0].split(";")[0];
  const firstRequired = await test.json(`${survey.path}/state?slide=1`, { cookie: surveyGuest });
  assert.equal(firstRequired.index, 0);
  assert.equal(firstRequired.surveyNavigation.needsAnswer, true);
  assert.equal(firstRequired.results, undefined);
  assert.equal((await test.request(`${survey.path}/answers`, { method: "POST", cookie: surveyGuest, data: { index: 0, value: 1 } })).status, 204);
  const surveyText = (entry, value) => test.request(`${survey.path}/answers`, {
    method: "POST", cookie: surveyGuest, data: { index: 1, entry, value },
  });
  assert.equal((await surveyText(0, "One idea before the restart")).status, 204);
  await test.json(`/decks/${room.deck.id}`, { method: "PUT", cookie: host, data: {
    ...content, slides: [{ type: "text", title: "Changed after start", body: "", speakerNotes: "New private notes" }],
  } });
  const stream = await test.request(`${room.path}/events`, { cookie: guest, signal: AbortSignal.timeout(8000) });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("content-type"), /^text\/event-stream/);
  const readStream = stream.text();
  await test.stop();
  assert.match(await readStream, /^retry: 1500/);
  await test.start();
  const resumed = await test.json(`${room.path}/state`, { cookie: guest });
  assert.equal(resumed.slide.title, "Keep the original question");
  assert.equal(resumed.submitted, true);
  assert.equal(resumed.choiceSolutionRevealed, true);
  assert.deepEqual(resumed.slide.correctOptions, [1]);
  assert.equal(resumed.acceptsAnswers, false);
  assert.deepEqual(resumed.ownReactions, ["heart"]);
  assert.deepEqual((await screenState()).reactionTotals, [{ kind: "heart", count: 1 }]);
  assert.equal((await screenState()).showInstructions, true);
  assert.equal(Object.hasOwn(resumed, "showInstructions"), false);
  assert.equal(Object.hasOwn(resumed, "speakerNotes"), false);
  const resumedHost = await test.json(`${room.path}/state?view=host`, { cookie: host });
  assert.equal(resumedHost.results.total, 1);
  assert.equal(resumedHost.speakerNotes, "Original private notes");
  const savedSurvey = await test.json(`${survey.path}/state`, { cookie: surveyGuest });
  assert.equal(savedSurvey.slide.title, "Answer in your own time");
  assert.equal(savedSurvey.submitted, true);
  assert.deepEqual(savedSurvey.results.options, [0, 1]);
  const continued = await test.json(`${survey.path}/state?slide=1`, { cookie: surveyGuest });
  assert.equal(continued.openAnswerCount, 1);
  assert.equal(continued.surveyNavigation.needsAnswer, undefined);
  assert.deepEqual(continued.results.texts, ["One idea before the restart"]);
  assert.equal((await surveyText(1, "Another idea after the restart")).status, 204);
  assert.equal((await test.json(`${survey.path}/state?slide=1`, { cookie: surveyGuest })).openAnswerCount, 2);
  await test.json(`${survey.path}/control`, { method: "POST", cookie: host, data: { action: "jump", index: -1, target: 1 } });
  const surveyHost = await test.json(`${survey.path}/state?view=host`, { cookie: host });
  assert.equal(surveyHost.participantCount, 1);
  assert.equal(surveyHost.respondentCount, 1);
  assert.equal((await surveyText(2, "Over the limit")).status, 409);
  assert.equal((await joinSurvey()).status, 200);
  await control("open", 0);
  const reopened = await screenState();
  assert.equal(reopened.acceptsAnswers, true);
  assert.equal(Object.hasOwn(reopened.slide, "correctOptions"), false);
  const followingGuest = (await test.join(room.code)).cookie;
  const beforeAdvance = await test.json(`${room.path}/state`, { cookie: followingGuest });
  await control("next", 0);
  await test.stop();
  await test.start();
  const followingState = await test.json(`${room.path}/state`, { cookie: followingGuest });
  assert.equal(followingState.index, 1);
  assert.equal(followingState.finishingAnswers[0].index, 0);
  assert.equal((await test.request(`${room.path}/answers`, {
    method: "POST", cookie: followingGuest, data: { index: 0, ticket: beforeAdvance.answerTicket.token, value: 1 },
  })).status, 204);
  assert.equal(Object.hasOwn(await screenState(), "showInstructions"), false);
  await test.pool.query("UPDATE rooms SET deadline = clock_timestamp() - interval '1 second' WHERE id = $1", [room.id]);
  assert.equal((await answer(0, 1)).status, 409);
  assert.equal((await test.json(`${room.path}/state`, { cookie: guest })).acceptsAnswers, false);

  const controlSurvey = (action, index = 2, target) => test.json(`${survey.path}/control`, {
    method: "POST", cookie: host, data: { action, index, target },
  });
  const guessState = () => test.json(`${survey.path}/state?slide=2`, { cookie: surveyGuest });
  await controlSurvey("jump", 1, 2);
  await controlSurvey("reveal");
  assert.equal((await guessState()).acceptsAnswers, false);
  assert.equal((await guessState()).surveyNavigation.needsAnswer, true);
  await controlSurvey("open");
  assert.equal((await guessState()).acceptsAnswers, true);
  await test.json(`${survey.path}/answers`, { method: "POST", cookie: surveyGuest, data: { index: 2, value: 4 } });
  const guessed = await guessState();
  assert.equal(guessed.surveyNavigation.needsAnswer, undefined);
  assert.equal(guessed.slide.solution, undefined);
  await controlSurvey("end");
  const sharePath = `${survey.path}/result-share`;
  const shared = await test.json(sharePath, { method: "PUT", cookie: host, data: { indices: [0] } });
  const publicPath = `/results/${survey.id}`;
  const redemption = await test.request(`${publicPath}/access`, { method: "POST", data: { token: shared.link.token } });
  assert.equal(redemption.status, 204);
  const resultCookie = redemption.headers.getSetCookie()[0].split(";")[0];

  const ideas = await test.room(host, { title: "Persistent idea vote", slides: [
    { type: "open", title: "Which proposal should we try?", maxResponses: 2, reviewResponses: false },
  ] });
  const author = (await test.join(ideas.code)).cookie;
  const voter = (await test.join(ideas.code)).cookie;
  const changeIdeas = (action, index = 0) => test.json(`${ideas.path}/control`, { method: "POST", cookie: host, data: { action, index } });
  await changeIdeas("next", -1);
  await test.json(`${ideas.path}/answers`, { method: "POST", cookie: author, data: { index: 0, value: "Proposal" } });
  await test.json(`${ideas.path}/answers`, { method: "POST", cookie: author, data: { index: 0, entry: 1, value: "Alternative" } });
  await changeIdeas("start-response-voting");
  const voteState = () => test.json(`${ideas.path}/state`, { cookie: voter });
  const candidate = (await voteState()).responseVoting.candidates.find(({ text }) => text === "Proposal");
  const voteFor = (votes) => test.request(`${ideas.path}/response-votes`, {
    method: "PATCH", cookie: voter, data: { index: 0, round: 0, expected: [], allocation: [{ id: candidate.id, votes }] },
  });
  assert.equal((await voteFor(2)).status, 400);
  assert.equal((await voteFor(1)).status, 204);

  await test.pool.query("UPDATE rooms SET expires_at = clock_timestamp() - interval '31 days' WHERE id = $1", [room.id]);
  await test.stop();
  await test.start();
  assert.deepEqual((await test.json(sharePath, { cookie: host })).link, shared.link);
  assert.deepEqual((await test.json(publicPath, { cookie: resultCookie })).results.options, [0, 1]);
  assert.equal((await test.request(`${room.path}/state`, { cookie: guest })).status, 404);
  assert.equal((await test.request("/live/join", { method: "POST", data: { code: room.code } })).status, 404);
  const { rows } = await test.pool.query("SELECT id FROM answers WHERE room_id = $1", [room.id]);
  assert.equal(rows.length, 0);
  assert.equal((await test.pool.query("SELECT kind FROM reactions WHERE room_id = $1", [room.id])).rowCount, 0);
  const resumedVoting = (await voteState()).responseVoting;
  assert.equal(resumedVoting.phase, "voting");
  assert.equal(resumedVoting.candidates.find(({ text }) => text === "Proposal").selected, 1);
  assert.equal(resumedVoting.candidates.find(({ text }) => text === "Alternative").selected, 0);
  const returningAuthor = await test.json(`${ideas.path}/state`, { cookie: author });
  assert.equal(returningAuthor.openAnswerCount, 2);
  assert.ok(returningAuthor.responseVoting.candidates.every(({ own }) => own));
  await changeIdeas("finish-response-voting");
  assert.deepEqual((await voteState()).responseVoteResults, [{ text: "Proposal", votes: 1 }, { text: "Alternative", votes: 0 }]);
  const sharedDevice = await test.room(host, { title: "Shared survey device", settings: {
    pace: "survey", sharedDevice: true, questions: "off", moderateQuestions: true, results: "manual",
  }, slides: [{ type: "choice", title: "Which second?", options: ["A", "B"], presentation: { requireAnswer: true } }] });
  const sharedJoin = await test.request(`${sharedDevice.path}/join`, { method: "POST" });
  assert.equal(sharedJoin.status, 200);
  const firstDeviceCookie = sharedJoin.headers.getSetCookie()[0].split(";")[0];
  const original = await test.json(`${sharedDevice.path}/state`, { cookie: firstDeviceCookie });
  const postAs = (cookie, context, path, data) => fetch(test.base + "/api" + sharedDevice.path + path, {
    method: "POST", headers: { cookie, origin: test.base, "content-type": "application/json", "X-OpenMeter-Participant": context },
    body: JSON.stringify(data),
  });
  const initialContext = original.surveyParticipant.context;
  assert.equal((await postAs(firstDeviceCookie, initialContext, "/answers", { index: 0, value: 0 })).status, 204);
  const handoff = { index: 0, requestId: randomUUID() };
  const forward = () => postAs(firstDeviceCookie, initialContext, "/next-participant", handoff);
  const initialHandoff = await forward();
  assert.equal(initialHandoff.status, 204);
  await test.stop();
  await test.start();
  const recoveredHandoff = await forward();
  assert.equal(recoveredHandoff.status, 204);
  const nextCookie = (response) => response.headers.getSetCookie().find((entry) => entry.startsWith("survey_device=")).split(";")[0];
  const localTurn = nextCookie(recoveredHandoff);
  assert.equal(localTurn, nextCookie(initialHandoff));
  assert.equal((await test.request(`${sharedDevice.path}/join`, { method: "POST", cookie: localTurn })).status, 200);
  const resumedDevice = await test.json(`${sharedDevice.path}/state`, { cookie: localTurn });
  assert.notEqual(resumedDevice.surveyParticipant.context, initialContext);
  assert.equal(resumedDevice.surveyNavigation.needsAnswer, true);
  assert.equal((await postAs(localTurn, initialContext, "/answers", { index: 0, value: 1 })).status, 409);
  assert.equal((await postAs(localTurn, resumedDevice.surveyParticipant.context, "/answers", { index: 0, value: 1 })).status, 204);
  const participants = await test.json(`${sharedDevice.path}/state?view=host`, { cookie: host });
  assert.equal(participants.participantCount, 2);
  await test.json(`${sharedDevice.path}/control`, { method: "POST", cookie: host, data: { action: "end", index: -1 } });
  const csv = await (await test.request(`${sharedDevice.path}/results.csv`, { cookie: host })).text();
  for (const option of ["A", "B"]) assert.ok(csv.includes(`"Antwort";"1";"Which second?";"${option}";"Freigegeben";"1"`));
  console.log("Restart, shared device handoff, multiple text contributions, response votes, shared results, preserved and in-progress answers, reactions, self-paced survey links, poll solutions, participation instructions, frozen slides, cutoff, code expiry and cascading retention verified");
} finally {
  await test.close();
}

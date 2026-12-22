import assert from "node:assert/strict";
import { Agent, setGlobalDispatcher } from "undici";
import { provision } from "./harness.mjs";

const agent = new Agent({ connections: 500, pipelining: 1 });
setGlobalDispatcher(agent);
const test = await provision(3020);
const stop = new AbortController();
const guestsPerRoom = 100;
const totalRooms = 3;

async function observe(room, cookie, onConnect, onChange) {
  const stream = await test.request(`${room.path}/events`, { cookie, signal: stop.signal });
  assert.equal(stream.status, 200);
  onConnect();
  const reader = stream.body.getReader();
  const decode = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decode.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      if (!frame.startsWith("event: change")) continue;
      const state = await test.json(`${room.path}/state`, { cookie, signal: stop.signal });
      await onChange(state);
    }
  }
}

try {
  const host = await test.host();
  const rooms = await Promise.all(Array.from({ length: totalRooms }, (_, i) => test.room(host, {
    title: `Room ${i + 1}`, slides: [{ type: "choice", title: "Ready?", options: ["Yes", "No"] }],
    settings: { questions: "off", moderateQuestions: true, results: "live", resultsOnDevices: i === 0 },
  })));
  const latencies = [];
  let advanceAt;
  let ready = 0;
  let stageResolve;
  let resultsResolve;
  let errorReject;
  const stage = new Promise((resolve) => { stageResolve = resolve; });
  const results = new Promise((resolve) => { resultsResolve = resolve; });
  const resultsLatencies = [];
  let votingStartedAt;
  const errors = new Promise((_, reject) => { errorReject = reject; });
  void errors.catch(() => {});
  for (const room of rooms) {
    room.guests = await Promise.all(Array.from({ length: guestsPerRoom }, () => test.join(room.code)));
    for (const guest of room.guests) {
      let measured = false;
      let receivedResults = false;
      void observe(room, guest.cookie, () => { ready++; }, (state) => {
        if (state.index === 0 && !measured) {
          measured = true;
          latencies.push(performance.now() - advanceAt);
          if (latencies.length === guestsPerRoom * totalRooms) stageResolve();
        }
        if (room === rooms[0] && state.results?.total === guestsPerRoom && !receivedResults) {
          assert.deepEqual(state.results.options, [guestsPerRoom, 0]);
          receivedResults = true;
          resultsLatencies.push(performance.now() - votingStartedAt);
          if (resultsLatencies.length === guestsPerRoom) resultsResolve();
        }
      }).catch((failure) => { if (!stop.signal.aborted) errorReject(failure); });
    }
  }

  // Verify that streams are actually open before timing the stage change.
  const healthController = AbortSignal.timeout(10000);
  while (ready !== guestsPerRoom * totalRooms) {
    if (healthController.aborted) throw new Error("Timed out waiting for the audience to connect");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  advanceAt = performance.now();
  await Promise.all(rooms.map((room) => test.json(`${room.path}/control`, { method: "POST", cookie: host, data: { action: "next", index: -1 } })));
  let timeout;
  try {
    await Promise.race([stage, errors, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Timed out waiting for slide updates")), 10000); })]);
  } finally { clearTimeout(timeout); }
  const elapsed = latencies.sort((a, b) => a - b);
  const p95 = elapsed[Math.ceil(elapsed.length * .95) - 1];
  console.log(`${totalRooms} rooms × ${guestsPerRoom} guests, p95 slide update: ${Math.round(p95)} ms`);
  assert.ok(p95 < 2000, `p95 exceeded 2 seconds: ${p95}`);

  votingStartedAt = performance.now();
  await Promise.all(rooms.flatMap((room) => room.guests.map(({ cookie }) => test.json(`${room.path}/answers`, {
    method: "POST", cookie, data: { index: 0, value: 0 },
  }))));
  for (const room of rooms) {
    const state = await test.json(`${room.path}/state?view=host`, { cookie: host });
    assert.equal(state.results.total, guestsPerRoom);
  }
  console.log("All 300 concurrently submitted answers were counted exactly once");
  try {
    await Promise.race([results, errors, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`Only ${resultsLatencies.length} guests received the tally`)), 10000);
    })]);
  } finally { clearTimeout(timeout); }
  resultsLatencies.sort((a, b) => a - b);
  const resultsP95 = resultsLatencies[Math.ceil(guestsPerRoom * .95) - 1];
  console.log(`${guestsPerRoom} participants received the aggregate, p95 from the start of voting: ${Math.round(resultsP95)} ms`);
} finally {
  stop.abort();
  await agent.destroy();
  await test.close();
}

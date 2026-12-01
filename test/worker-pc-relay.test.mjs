// 📡 PC stream relay: the cron Worker holds the socket, the Durable Object keeps the governor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pcRelay } from "../worker/src/pc-relay.js";
import { PcStream, pcSubscribe } from "../worker/src/pc-stream.js";
import { Meter } from "../worker/src/meter.js";

const sock = () => { const h = {}; return { sent: [], closed: false, send(x) { this.sent.push(JSON.parse(x)); }, close() { this.closed = true; }, addEventListener(t, f) { h[t] = f; }, emit(t, d) { h[t] && h[t](d); } }; };
const envWith = (answers, posts) => ({ KILL_MONITOR: { idFromName: () => "i", get: () => ({ fetch: async (req) => { const b = await req.json(); posts.push(b); return Response.json({ want: answers.shift() || "full" }); } }) } });

test("relay batches messages, posts them, and follows the level the object answers", async () => {
  const ws = sock(), posts = [];
  let t = 0;
  const run = pcRelay(envWith(["full", "full", "lean", "off"], posts), { runMs: 1e9, flushMs: 1, open: async () => ws, sleep: async () => { t++; if (t === 1) { ws.emit("message", { data: "a" }); ws.emit("message", { data: "b" }); } if (t === 2) ws.emit("message", { data: "c" }); if (t === 3) ws.emit("message", { data: "d" }); } });
  const r = await run;
  assert.deepEqual(posts.map((p) => p.msgs), [[], ["a", "b"], ["c"], ["d"]]);
  assert.equal(r.ended, "off");
  assert.equal(r.msgs, 4);
  assert.deepEqual(ws.sent[0], pcSubscribe("full"));
  assert.deepEqual(ws.sent.slice(1), [{ service: "event", action: "clearSubscribe", all: "true" }, pcSubscribe("lean")]);
  assert.ok(ws.closed);
});

test("relay opens nothing when the object says off, or PC_RELAY is off", async () => {
  let opened = 0;
  const open = async () => { opened++; return sock(); };
  assert.equal((await pcRelay(envWith(["off"], []), { open })).ended, "off");
  assert.equal((await pcRelay({ ...envWith(["full"], []), PC_RELAY: "off" }, { open })).ended, "off");
  assert.equal(opened, 0);
});

test("relay never throws: a failed upgrade ends the run", async () => {
  const r = await pcRelay(envWith(["full"], []), { open: async () => { throw new Error("upgrade 503"); } });
  assert.match(r.ended, /^error upgrade 503/);
});

test("object side: ingest feeds the meter and consumers, keeps the stream 'on', no own socket", async () => {
  const seen = [], meter = new Meter();
  const pc = new PcStream({}, {}, { meter, onPayload: (e, p) => seen.push(p.character_id) });
  pc.plan = "paid";
  const msg = (id) => JSON.stringify({ type: "serviceMessage", payload: { event_name: "Death", world_id: "1", character_id: id } });
  assert.equal(pc.on(), false);
  assert.equal(pc.ingest([msg("1"), msg("2"), "not json"], "full"), "full");
  assert.deepEqual(seen, ["1", "2"]);
  assert.equal(meter.today("ps2"), 3);
  assert.equal(pc.on(), true);
  assert.equal(await pc.ensure(Date.now(), "paid"), true);
  assert.equal(pc.ws, null);
  assert.equal(pc.status().relay, true);
  assert.equal(pc.ingest([], "lean", Date.now()), "full");
  assert.equal(pc.level, "lean");
});

test("object side: free plan answers off; PC_RELAY=off restores the own socket path", async () => {
  const pc = new PcStream({}, {}, { meter: new Meter() });
  pc.plan = "free";
  assert.equal(pc.ingest([], "full"), "off");
  const own = new PcStream({}, { PC_RELAY: "off" }, { meter: new Meter() });
  assert.equal(own.relay(), false);
  assert.equal(own.on(), false);
});

test("meter: relayed PC messages are not billed as WebSocket messages", () => {
  const m = new Meter(), now = Date.now();
  for (let i = 0; i < 2000; i++) m.msg("ps2", "Death", 10, now);
  assert.ok(m.usage(now).month.doRequests > m.usage(now, { relay: true }).month.doRequests);
});

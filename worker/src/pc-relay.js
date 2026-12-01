import { pcSubscribe } from "./pc-stream.js";

/**
 * 📡 PC stream relay (2026-12-01 audit). The always-on KillMonitor Durable Object used to hold the PC
 * event socket itself, and Cloudflare bills every 20 incoming WebSocket messages as one Durable Object
 * request (about 21M messages = 1.05M requests a month, over the plan's 1M). A scheduled Worker's own
 * socket costs no requests, so this cron run holds the socket and hands the messages to the object in
 * batches: one request per FLUSH_MS with traffic, about 0.5M a month. The object keeps the governor
 * (pc-stream.js streamLevel), the meter and every consumer; its answer to each batch is the level to
 * subscribe at. PC_RELAY = "off" puts the socket back into the object (pc-stream.js ensure).
 * The every-15-minutes cron (RELAY_CRON) starts a run that ends before the next one; the gap is under 20 s.
 */
export const RELAY_CRON = "*/15 * * * *";
export const RELAY_RUN_MS = 14 * 60e3 + 40e3; // cron wall limit is 15 min
export const RELAY_FLUSH_MS = 5000;
const STREAM = (sid) => `https://push.planetside2.com/streaming?environment=ps2&service-id=s:${sid}`;

async function openSocket(env) {
  const sid = (env && env.CENSUS_SERVICE_ID) || "daysetps2legends";
  const res = await fetch(STREAM(sid), { headers: { Upgrade: "websocket" } });
  if (!res.webSocket) throw new Error(`upgrade ${res.status}`);
  res.webSocket.accept();
  return res.webSocket;
}

/** Holds the socket for runMs; resolves with { batches, msgs, ended } (never throws). */
export async function pcRelay(env, { runMs = RELAY_RUN_MS, flushMs = RELAY_FLUSH_MS, open = openSocket, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const out = { batches: 0, msgs: 0, ended: "run" };
  if (!env || !env.KILL_MONITOR || String(env.PC_RELAY || "").toLowerCase() === "off") return { ...out, ended: "off" };
  const stub = env.KILL_MONITOR.get(env.KILL_MONITOR.idFromName("pilot"));
  const post = async (msgs, level) => {
    const r = await stub.fetch(new Request("https://monitor/monitor/ingest", { method: "POST", body: JSON.stringify({ level, msgs }) }));
    return r.ok ? r.json() : null;
  };
  let ws = null, level = null, buf = [], dead = false;
  const t0 = Date.now();
  try {
    const first = await post([], null); // asks the object for the level; nothing is opened when it says off
    if (!first || first.want === "off") return { ...out, ended: "off" };
    ws = await open(env);
    ws.addEventListener("message", (m) => buf.push(typeof m.data === "string" ? m.data : new TextDecoder().decode(m.data)));
    ws.addEventListener("close", () => { dead = true; });
    ws.addEventListener("error", () => { dead = true; });
    level = first.want;
    ws.send(JSON.stringify(pcSubscribe(level)));
    while (!dead && Date.now() - t0 < runMs) {
      await sleep(flushMs);
      const msgs = buf; buf = [];
      if (!msgs.length) continue;
      const a = await post(msgs, level);
      out.batches++; out.msgs += msgs.length;
      if (!a) continue;
      if (a.want === "off") { out.ended = "off"; break; }
      if (a.want && a.want !== level) {
        ws.send(JSON.stringify({ service: "event", action: "clearSubscribe", all: "true" }));
        ws.send(JSON.stringify(pcSubscribe(a.want)));
        level = a.want;
      }
    }
    if (dead) out.ended = "closed";
  } catch (e) {
    out.ended = `error ${String(e && e.message).slice(0, 80)}`;
  }
  try { ws && ws.close(); } catch {}
  return out;
}

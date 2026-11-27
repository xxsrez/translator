import test from "node:test";
import assert from "node:assert/strict";
import { TranslationSession } from "../web/session.js";

class Events {
  constructor() { this.listeners = {}; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, value = {}) { for (const fn of this.listeners[name] || []) fn(value); }
}
class Track extends Events {
  constructor() { super(); this.stopped = false; }
  stop() { this.stopped = true; this.emit("ended"); }
}
class Channel extends Events {
  constructor() { super(); this.readyState = "connecting"; this.sent = []; }
  open() { this.readyState = "open"; this.emit("open"); }
  send(value) { this.sent.push(value); }
  close() { this.readyState = "closed"; this.emit("close"); }
}
class Peer extends Events {
  constructor() { super(); this.connectionState = "new"; this.channel = new Channel(); Peer.latest = this; }
  addTrack(track) { this.track = track; }
  createDataChannel() { return this.channel; }
  async createOffer() { return { type: "offer", sdp: "test-offer" }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async setRemoteDescription(value) { this.remoteDescription = value; }
  close() { this.connectionState = "closed"; this.emit("connectionstatechange"); }
}
function fixture(overrides = {}) {
  const track = new Track();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const states = [], texts = [], notices = [], requests = [], timers = new Map();
  let timerId = 0;
  const clock = { setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearTimeout(id) { timers.delete(id); } };
  const fetcher = async (url, options) => {
    requests.push({ url, options });
    return url === "/api/session" ? Response.json({ value: "temporary-key", expires_at: 123 }) : new Response("test-answer");
  };
  const session = new TranslationSession({ mediaDevices: { getUserMedia: async () => stream }, PeerConnection: Peer, fetcher, clock,
    onState: (state, reason, detail) => states.push({ state, reason, detail }), onText: (kind, delta) => texts.push({ kind, delta }), onNotice: value => notices.push(value), ...overrides });
  return { session, track, stream, states, texts, notices, requests, timers };
}

test("live session uses one microphone and separate append-only transcript streams", async () => {
  const f = fixture();
  await f.session.start("ru");
  assert.equal(f.session.state, "connecting");
  assert.deepEqual(JSON.parse(f.requests[0].options.body), { language: "ru" });
  assert.equal(f.requests[1].url, "https://api.openai.com/v1/realtime/translations/calls");
  assert.equal(f.requests[1].options.body, "test-offer");
  Peer.latest.channel.open();
  assert.equal(f.session.state, "connecting");
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.created", event_id: "created" }) });
  assert.equal(f.session.state, "active");
  Peer.latest.channel.emit("message", { data: JSON.stringify({ event_id: "a", type: "session.input_transcript.delta", delta: "Hello" }) });
  Peer.latest.channel.emit("message", { data: JSON.stringify({ event_id: "b", type: "session.output_transcript.delta", delta: "Привет" }) });
  Peer.latest.channel.emit("message", { data: JSON.stringify({ event_id: "b", type: "session.output_transcript.delta", delta: "Привет" }) });
  assert.deepEqual(f.texts, [{ kind: "source", delta: "Hello" }, { kind: "translation", delta: "Привет" }]);
  f.session.stop();
  assert.equal(f.session.state, "finishing");
  assert.equal(f.track.stopped, true);
  assert.deepEqual(JSON.parse(Peer.latest.channel.sent[0]), { type: "session.close" });
  Peer.latest.channel.emit("message", { data: JSON.stringify({ event_id: "late", type: "session.output_transcript.delta", delta: " ещё" }) });
  assert.equal(f.texts.at(-1).delta, " ещё");
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.closed", event_id: "closed" }) });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).detail.tailIncomplete, false);
  assert.equal(f.states.at(-1).detail.tailRisk, true);
  assert.equal(Peer.latest.channel.readyState, "closed");
  assert.equal(Peer.latest.connectionState, "closed");
  assert.equal(f.timers.size, 0);
});

test("denied microphone never requests an API session", async () => {
  const denial = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  const f = fixture({ mediaDevices: { getUserMedia: async () => { throw denial; } } });
  await f.session.start("ru");
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "permission");
  assert.equal(f.requests.length, 0);
});

test("stop during permission request releases a late microphone and never connects", async () => {
  let resolveMedia;
  const f = fixture({ mediaDevices: { getUserMedia: () => new Promise(resolve => { resolveMedia = resolve; }) } });
  const started = f.session.start("ru");
  f.session.stop();
  resolveMedia(f.stream);
  await started;
  assert.equal(f.session.state, "stopped");
  assert.equal(f.track.stopped, true);
  assert.equal(f.requests.length, 0);
});

test("connection failure and timeout release the microphone", async () => {
  const f = fixture();
  await f.session.start("ru");
  const timeout = [...f.timers.values()].find(item => item.ms === 30000);
  timeout.fn();
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "timeout");
  assert.equal(f.track.stopped, true);
});

test("session duration limit stops capture and connection", async () => {
  const f = fixture();
  await f.session.start("en");
  Peer.latest.channel.open();
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.created" }) });
  const limit = [...f.timers.values()].find(item => item.ms === 20 * 60 * 1000);
  assert.ok(limit);
  limit.fn();
  assert.equal(f.session.state, "finishing");
  assert.equal(f.track.stopped, true);
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.closed" }) });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).reason, "limit");
  assert.equal(f.track.stopped, true);
});

test("missing server readiness keeps connection timeout active", async () => {
  const f = fixture();
  await f.session.start("ru");
  Peer.latest.channel.open();
  assert.equal(f.session.state, "connecting");
  [...f.timers.values()].find(item => item.ms === 30000).fn();
  assert.equal(f.session.state, "error");
  assert.equal(f.track.stopped, true);
});

test("flush timeout reports a potentially incomplete tail", async () => {
  const f = fixture();
  await f.session.start("ru");
  Peer.latest.channel.open();
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.created" }) });
  f.session.stop();
  assert.equal(f.track.stopped, true);
  [...f.timers.values()].find(item => item.ms === 3000).fn();
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).detail.tailIncomplete, true);
});

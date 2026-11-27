import test from "node:test";
import assert from "node:assert/strict";
import { TranslationSession } from "../web/session.js";

class Events {
  constructor() { this.listeners = {}; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, value = {}) { for (const fn of this.listeners[name] || []) fn(value); }
}
class Track extends Events {
  constructor() { super(); this.stopped = false; this.readyState = "live"; }
  stop() { this.stopped = true; this.readyState = "ended"; this.emit("ended"); }
}
class AudioNode extends Events {
  constructor() { super(); }
  connect() { return this; }
  disconnect() { this.disconnected = true; }
}
class AudioContext extends Events {
  constructor() {
    super();
    this.state = "running";
    this.audioWorklet = { addModule: async path => { this.modulePath = path; } };
    this.destination = {};
    AudioContext.latest = this;
  }
  async resume() {}
  createMediaStreamSource() { return new AudioNode(); }
  createGain() { const node = new AudioNode(); node.gain = { value: 1 }; return node; }
  async close() { this.state = "closed"; }
}
class Capture extends AudioNode {
  constructor() {
    super();
    this.port = { onmessage: null, sent: [], postMessage(message) { this.sent.push(message); } };
    this.packets = 0;
    Capture.latest = this;
  }
  ready() { this.port.onmessage({ data: { type: "ready" } }); }
  audio(bytes) { this.packets++; this.port.onmessage({ data: { type: "audio", buffer: Uint8Array.from(bytes).buffer } }); }
  flushed() { this.port.onmessage({ data: { type: "flushed", packets: this.packets } }); }
}
class Socket extends Events {
  constructor(url, protocols) {
    super(); this.url = url; this.protocols = protocols; this.readyState = 0; this.bufferedAmount = 0; this.sent = []; Socket.latest = this;
  }
  open() { this.readyState = 1; this.emit("open"); }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.emit("close"); }
  event(value) { this.emit("message", { data: JSON.stringify(value) }); }
}
class TextTranslator {
  async connect() { this.ready = true; }
  close() { this.closed = true; }
}
function fixture(overrides = {}) {
  const track = new Track();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const states = [], segments = [], notices = [], requests = [], timers = new Map();
  let timerId = 0;
  const clock = {
    setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const fetcher = async (url, options) => {
    requests.push({ url, options });
    return Response.json({ value: "temporary-key", expires_at: 123, translation_value: "text-key", translation_expires_at: 123 });
  };
  const session = new TranslationSession({
    mediaDevices: { getUserMedia: async () => stream }, AudioContextClass: AudioContext, AudioWorkletNodeClass: Capture,
    WebSocketClass: Socket, TextTranslatorClass: TextTranslator, fetcher, clock, onState: (state, reason, detail) => states.push({ state, reason, detail }),
    onSegment: event => segments.push(event), onNotice: value => notices.push(value), ...overrides,
  });
  return { session, track, stream, states, segments, notices, requests, timers };
}
function runTimer(fixture, ms) {
  const entry = [...fixture.timers.entries()].find(([, timer]) => timer.ms === ms);
  assert.ok(entry, `missing timer ${ms}`);
  fixture.timers.delete(entry[0]);
  entry[1].fn();
}
async function activate(fixture) {
  await fixture.session.start("ru");
  Socket.latest.open();
  Socket.latest.event({ type: "session.updated" });
  Capture.latest.ready();
}

test("ordered speech slots survive out-of-order transcription and finish after draining", async () => {
  const f = fixture();
  await f.session.start("ru");
  assert.equal(f.session.state, "connecting");
  assert.equal(AudioContext.latest.modulePath, "/capture-processor.js");
  assert.equal(Socket.latest.url, "wss://api.openai.com/v1/realtime?intent=transcription");
  Socket.latest.open();
  assert.equal(Socket.latest.sent[0].session.audio.input.transcription.model, "gpt-transcribe");
  assert.equal(f.session.state, "connecting");
  Socket.latest.event({ type: "session.updated", event_id: "ready" });
  assert.equal(f.session.state, "connecting");
  Capture.latest.ready();
  assert.equal(f.session.state, "active");
  Capture.latest.audio([1, 2, 3, 4]);
  assert.equal(Socket.latest.sent.at(-1).type, "input_audio_buffer.append");
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "b", previous_item_id: "a" });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "b", transcript: "Привет.", languages: [{ code: "ru" }] });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "Hello.", languages: [{ code: "en" }] });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "Hello again." });
  assert.deepEqual(f.segments, [
    { type: "start", id: "a" }, { type: "start", id: "b" },
    { type: "complete", id: "b", transcript: "Привет.", languages: ["ru"] },
    { type: "complete", id: "a", transcript: "Hello.", languages: ["en"] },
  ]);
  f.session.stop();
  assert.equal(f.session.state, "finishing");
  assert.equal(f.track.stopped, true);
  assert.deepEqual(Capture.latest.port.sent, [{ type: "flush" }]);
  Capture.latest.audio([5, 6]);
  Capture.latest.flushed();
  assert.equal(Socket.latest.sent.filter(item => item.type === "input_audio_buffer.append").length, 2);
  assert.equal(Socket.latest.sent.at(-1).session.audio.input.turn_detection, null);
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  assert.equal(Socket.latest.sent.at(-1).type, "input_audio_buffer.commit");
  const barrierId = Socket.latest.sent.at(-1).event_id;
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "c", previous_item_id: "b" });
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: barrierId } });
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "c", transcript: "Last words.", languages: [{ code: "en" }] });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).detail.tailIncomplete, false);
  assert.equal(f.segments.at(-1).transcript, "Last words.");
  assert.equal(Socket.latest.readyState, 3);
  assert.equal(AudioContext.latest.state, "closed");
  assert.equal(f.timers.size, 0);
});

test("transcription results received before their commit are reconciled by item ID", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "Да.", languages: [{ code: "ru" }] });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  assert.deepEqual(f.segments, [{ type: "start", id: "a" }, { type: "complete", id: "a", transcript: "Да.", languages: ["ru"] }]);
  f.session.stop("hidden");
});

test("empty transcription is omitted and malformed transcription is reported", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "" });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "b", previous_item_id: "a" });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "b" });
  assert.deepEqual(f.segments, [{ type: "start", id: "a" }, { type: "empty", id: "a" }, { type: "start", id: "b" }, { type: "failed", id: "b" }]);
  f.session.stop("hidden");
});

test("unconfirmed input ordering stops capture rather than rearranging speech", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "b", previous_item_id: "unknown" });
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "order");
  assert.equal(f.track.stopped, true);
  assert.deepEqual(f.segments.at(-1), { type: "failed", id: "a" });
});

test("backgrounding marks pending transcription incomplete before closing", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "pending", previous_item_id: null });
  f.session.stop("hidden");
  assert.deepEqual(f.segments, [{ type: "start", id: "pending" }, { type: "failed", id: "pending" }]);
  assert.equal(f.session.pending.size, 0);
  assert.equal(f.session.state, "stopped");
});

test("a long speech turn is committed, and an interruption is reported", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.speech_started" });
  runTimer(f, 8000);
  assert.equal(Socket.latest.sent.at(-1).type, "input_audio_buffer.commit");
  f.track.emit("mute");
  f.track.emit("unmute");
  assert.deepEqual(f.notices, ["microphone_muted"]);
  assert.equal(f.session.state, "finishing");
  assert.ok(![...f.timers.values()].some(timer => timer.ms === 8000));
  assert.equal(f.track.stopped, true);
  f.session.stop("hidden");
  assert.equal(f.states.at(-1).detail.tailIncomplete, true);
});

test("a system-suspended audio context stops the session and reports the interruption", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  AudioContext.latest.state = "interrupted";
  AudioContext.latest.emit("statechange");
  assert.equal(f.session.state, "finishing");
  assert.equal(f.track.stopped, true);
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const barrierId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: barrierId } });
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "Already captured." });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).reason, "audio_interrupted");
  assert.equal(f.states.at(-1).detail.tailIncomplete, true);
  assert.equal(f.segments.at(-1).transcript, "Already captured.");
});

test("a failed audio processor stops capture and reports missing audio", async () => {
  const f = fixture();
  await activate(f);
  Capture.latest.emit("processorerror");
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const barrierId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: barrierId } });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).reason, "audio_interrupted");
  assert.equal(f.states.at(-1).detail.tailIncomplete, true);
  assert.equal(f.track.stopped, true);
});

test("an ended microphone drains speech already accepted by the service", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  f.track.stop();
  assert.equal(f.session.state, "finishing");
  Capture.latest.flushed();
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const barrierId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: barrierId } });
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "Before interruption." });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).reason, "microphone_ended");
  assert.equal(f.segments.at(-1).transcript, "Before interruption.");
});

test("audio interruption during connection prevents a false active state", async () => {
  const f = fixture();
  await f.session.start("ru");
  Socket.latest.open();
  AudioContext.latest.state = "interrupted";
  AudioContext.latest.emit("statechange");
  Socket.latest.event({ type: "session.updated" });
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "audio_interrupted");
  assert.equal(f.track.stopped, true);
});

test("microphone muted during connection cannot enter active state", async () => {
  const f = fixture();
  await f.session.start("ru");
  Socket.latest.open();
  f.track.muted = true;
  f.track.emit("mute");
  Socket.latest.event({ type: "session.updated" });
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "audio_interrupted");
  assert.equal(f.track.stopped, true);
});

test("a track that has already ended cannot enter active state", async () => {
  const f = fixture();
  await f.session.start("ru");
  Socket.latest.open();
  f.track.readyState = "ended";
  Socket.latest.event({ type: "session.updated" });
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "microphone_ended");
});

test("denied microphone never requests an API session", async () => {
  const denial = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  const f = fixture({ mediaDevices: { getUserMedia: async () => { throw denial; } } });
  await f.session.start("ru");
  assert.equal(f.session.state, "error");
  assert.equal(f.states.at(-1).reason, "permission");
  assert.equal(f.requests.length, 0);
  assert.equal(AudioContext.latest.state, "closed");
});

test("stop while permission is pending releases a late microphone", async () => {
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

test("missing server readiness times out and releases capture", async () => {
  const f = fixture();
  await f.session.start("ru");
  Socket.latest.open();
  runTimer(f, 30000);
  assert.equal(f.session.state, "error");
  assert.equal(f.track.stopped, true);
  assert.equal(f.states.at(-1).reason, "timeout");
});

test("drain timeout marks unfinished transcript and the tail", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  f.session.stop();
  Capture.latest.flushed();
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  assert.equal(f.session.state, "finishing");
  runTimer(f, 60000);
  assert.equal(f.session.state, "stopped");
  assert.deepEqual(f.segments.at(-1), { type: "failed", id: "a" });
  assert.equal(f.states.at(-1).detail.tailIncomplete, true);
});

test("local duration limit stops the microphone", async () => {
  const f = fixture();
  await activate(f);
  runTimer(f, 20 * 60 * 1000);
  assert.equal(f.session.state, "finishing");
  assert.equal(f.track.stopped, true);
  Capture.latest.flushed();
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const eventId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: eventId } });
  assert.equal(f.states.at(-1).reason, "limit");
});

test("an automatic VAD commit before finalization is processed before the empty final commit", async () => {
  const f = fixture();
  await activate(f);
  f.session.stop();
  Capture.latest.flushed();
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "tail", previous_item_id: null });
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const eventId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: eventId } });
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "tail", transcript: "Last phrase." });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).detail.tailIncomplete, false);
});

test("a delayed worklet flush does not discard its last packet", async () => {
  const f = fixture();
  await activate(f);
  f.session.stop();
  assert.equal(f.session.state, "finishing");
  assert.ok(![...f.timers.values()].some(timer => timer.ms === 800));
  Capture.latest.audio([1, 2, 3, 4]);
  Capture.latest.flushed();
  assert.equal(Socket.latest.sent.filter(item => item.type === "input_audio_buffer.append").length, 1);
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const barrierId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "tail", previous_item_id: null });
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: barrierId } });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "tail", transcript: "The tail." });
  assert.equal(f.states.at(-1).detail.tailIncomplete, false);
});

test("a late automatic VAD commit does not masquerade as the final commit", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.speech_started", item_id: "auto" });
  Socket.latest.event({ type: "input_audio_buffer.speech_stopped", item_id: "auto" });
  f.session.stop();
  Capture.latest.flushed();
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const finalId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "auto", previous_item_id: null });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "auto", transcript: "Earlier speech." });
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: finalId } });
  assert.equal(f.session.state, "stopped");
  assert.equal(f.states.at(-1).detail.tailIncomplete, false);
});

test("pause waits for an earlier forced commit before sending the final commit", async () => {
  const f = fixture();
  await activate(f);
  Socket.latest.event({ type: "input_audio_buffer.speech_started", item_id: "earlier" });
  runTimer(f, 8000);
  const forcedId = Socket.latest.sent.at(-1).event_id;
  f.session.stop();
  Capture.latest.flushed();
  Socket.latest.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  assert.equal(f.session.finishStage, "waiting_for_forced");
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "earlier", previous_item_id: null });
  assert.equal(f.session.finishStage, "final_commit");
  assert.notEqual(Socket.latest.sent.at(-1).event_id, forcedId);
  const finalId = Socket.latest.sent.at(-1).event_id;
  Socket.latest.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: finalId } });
  assert.equal(f.session.state, "finishing");
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "earlier", transcript: "Earlier." });
  assert.equal(f.session.state, "stopped");
});

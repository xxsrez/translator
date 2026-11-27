import test from "node:test";
import assert from "node:assert/strict";

class Events {
  constructor() { this.listeners = {}; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, event = {}) { for (const fn of this.listeners[name] || []) fn(event); }
}
class Element extends Events {
  constructor(id = "") {
    super(); this.id = id; this.children = []; this.dataset = {}; this.disabled = false; this.hidden = false;
    this.scrollHeight = 0; this.scrollTop = 0; this.clientHeight = 100; this._text = ""; this.className = "";
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(item => item.textContent).join(""); }
  set innerHTML(value) { this._html = value; }
  appendChild(node) { node.parent = this; this.children.push(node); return node; }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this); }
  querySelector(selector) {
    const classes = selector.split(",").map(item => item.trim().replace(/^\./, ""));
    return this.children.find(item => classes.some(name => (item.className || "").split(/\s+/).includes(name))) || null;
  }
}
class Track extends Events {
  constructor() { super(); this.readyState = "live"; }
  stop() { this.stopped = true; this.readyState = "ended"; this.emit("ended"); }
}
class AudioNode { connect() { return this; } disconnect() {} }
class AudioContext {
  constructor() { this.state = "running"; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  async resume() {}
  async close() { this.state = "closed"; }
  createMediaStreamSource() { return new AudioNode(); }
  createGain() { const node = new AudioNode(); node.gain = { value: 1 }; return node; }
}
class Capture extends AudioNode {
  constructor() { super(); this.port = { onmessage: null, postMessage() {} }; Capture.latest = this; }
}
class Socket extends Events {
  constructor() { super(); this.readyState = 0; this.bufferedAmount = 0; this.sent = []; Socket.latest = this; }
  open() { this.readyState = 1; this.emit("open"); }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.emit("close"); }
  event(value) { this.emit("message", { data: JSON.stringify(value) }); }
}

test("speech slots keep their order when translations finish out of order or fail", async () => {
  const ids = ["target-language", "target-display", "settings", "original", "jump-latest", "translated-stream", "source-stream", "status-title", "status-description", "translation-label", "primary-action", "primary-label", "primary-icon", "action-hint", "notice", "translated-empty", "source-empty"];
  const nodes = Object.fromEntries(ids.map(id => [id, new Element(id)]));
  const app = new Element("app");
  nodes["target-language"].value = "ru";
  nodes["target-language"].selectedOptions = [{ textContent: "Русский" }];
  nodes["translated-stream"].appendChild(nodes["translated-empty"]);
  nodes["source-stream"].appendChild(nodes["source-empty"]);
  const documentEvents = new Events();
  const document = {
    hidden: false, querySelector: () => app, getElementById: id => nodes[id]?.removed ? null : nodes[id],
    createElement: () => new Element(), addEventListener: documentEvents.addEventListener.bind(documentEvents),
  };
  const track = new Track();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const globalEvents = new Events();
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => stream } } });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: AudioContext });
  Object.defineProperty(globalThis, "AudioWorkletNode", { configurable: true, value: Capture });
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket });
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: async () => Response.json({ value: "temporary", translation_value: "text-temporary" }) });
  Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: globalEvents.addEventListener.bind(globalEvents) });
  await import("../web/app.js");
  nodes["target-language"].selectedOptions = [{ textContent: "Португальский" }];
  nodes["target-language"].emit("change");
  assert.equal(nodes["target-display"].textContent, "Португальский");
  nodes["target-language"].selectedOptions = [{ textContent: "Русский" }];
  nodes["settings"].open = true;
  nodes["primary-action"].emit("click");
  assert.equal(nodes["settings"].open, false);
  await new Promise(resolve => setImmediate(resolve));
  const textSocket = Socket.latest;
  textSocket.open();
  textSocket.event({ type: "session.created" });
  await new Promise(resolve => setImmediate(resolve));
  Socket.latest.open();
  Socket.latest.event({ type: "session.updated" });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "a", previous_item_id: null });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "b", previous_item_id: "a" });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "Спасибо, я всё понял.", languages: [{ code: "ru" }] });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "b", transcript: "Good morning.", languages: [{ code: "en" }] });
  nodes["translated-stream"].scrollHeight = 1000;
  nodes["translated-stream"].clientHeight = 100;
  nodes["translated-stream"].scrollTop = 100;
  nodes["translated-stream"].emit("scroll");
  assert.equal(nodes["jump-latest"].hidden, false);
  const answer = (id, parts) => textSocket.event({ type: "response.done", response: {
    status: "completed", metadata: { request_id: id }, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ parts }) }] }],
  } });
  answer("2", [{ source: "Good morning.", keep: false, translation: "Доброе утро." }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Перевожу…", "Доброе утро."]);
  assert.equal(nodes["translated-stream"].scrollTop, 100);
  answer("1", [{ source: "Спасибо, я всё понял.", keep: true, translation: "" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Спасибо, я всё понял.", "Доброе утро."]);
  nodes["jump-latest"].emit("click");
  assert.equal(nodes["translated-stream"].scrollTop, 1000);
  assert.equal(nodes["jump-latest"].hidden, true);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "x", previous_item_id: "b" });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "x", transcript: "Hello.", languages: [{ code: "en" }] });
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "y", previous_item_id: "x" });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "y", transcript: "Where?", languages: [{ code: "en" }] });
  answer("3", [{ source: "wrong", keep: false, translation: "неверно" }]);
  answer("4", [{ source: "wrong", keep: false, translation: "неверно" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(textSocket.sent.map(request => request.response.metadata.request_id), ["1", "2", "3", "4", "5", "6"]);
  assert.match(textSocket.sent[4].response.instructions, /previous output could not be verified/);
  answer("5", [{ source: "Hello.", keep: false, translation: "Привет." }]);
  answer("6", [{ source: "wrong again", keep: false, translation: "неверно" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Спасибо, я всё понял.", "Доброе утро.", "Привет.", "Не переведено: Where?"]);
  Socket.latest.event({ type: "input_audio_buffer.committed", item_id: "c", previous_item_id: "y" });
  Socket.latest.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "c", transcript: "Bonjour.", languages: [{ code: "fr" }] });
  nodes["primary-action"].emit("click");
  assert.equal(nodes["status-title"].textContent, "Завершаем перевод");
  Capture.latest.port.onmessage({ data: { type: "flushed" } });
  await new Promise(resolve => setTimeout(resolve, 3100));
  assert.equal(nodes["status-title"].textContent, "Завершаем перевод");
  assert.equal(nodes["primary-action"].disabled, true);
  globalEvents.emit("pagehide");
  await new Promise(resolve => setImmediate(resolve));
  const tail = "Последняя фраза могла остаться незавершённой.";
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Спасибо, я всё понял.", "Доброе утро.", "Привет.", "Не переведено: Where?", "Не переведено: Bonjour.", tail]);
  assert.deepEqual(nodes["source-stream"].children.map(node => node.textContent), ["Спасибо, я всё понял.", "Good morning.", "Hello.", "Where?", "Bonjour.", tail]);
  assert.equal(textSocket.readyState, 3);
  nodes["source-stream"].scrollHeight = 600;
  nodes["original"].open = true;
  nodes["original"].emit("toggle");
  assert.equal(nodes["source-stream"].scrollTop, 600);
  assert.equal(track.stopped, true);
});

import test from "node:test";
import assert from "node:assert/strict";
import { STORAGE_KEY } from "../web/conversation.js";

class Events {
  constructor() { this.listeners = {}; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, event = {}) { for (const fn of this.listeners[name] || []) fn(event); }
}
class Element extends Events {
  constructor(id = "") {
    super(); this.id = id; this.children = []; this.dataset = {}; this.disabled = false; this.hidden = false;
    this.scrollHeight = 0; this.scrollTop = 0; this.clientHeight = 100; this._text = ""; this.className = "";
    this.style = { values: {}, setProperty(name, value) { this.values[name] = value; }, removeProperty(name) { delete this.values[name]; } };
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(item => item.textContent).join(""); }
  set innerHTML(value) { this._html = value; }
  setAttribute(name, value) { (this.attributes ||= {})[name] = value; }
  removeAttribute(name) { if (this.attributes) delete this.attributes[name]; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  replaceChildren(...nodes) { this.children = []; this._text = ""; for (const node of nodes) this.appendChild(node); }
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
class AudioNode extends Events { connect() { return this; } disconnect() {} }
class AudioContext extends Events {
  constructor() { super(); this.state = "running"; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  async resume() {}
  async close() { this.state = "closed"; }
  createMediaStreamSource() { return new AudioNode(); }
  createGain() { const node = new AudioNode(); node.gain = { value: 1 }; return node; }
}
class Capture extends AudioNode {
  constructor() { super(); this.port = { onmessage: null, postMessage() {} }; Capture.latest = this; }
  ready() { this.port.onmessage({ data: { type: "ready" } }); }
  flushed() { this.port.onmessage({ data: { type: "flushed", packets: 0 } }); }
}
class Socket extends Events {
  static instances = [];
  constructor(url) { super(); this.url = url; this.readyState = 0; this.bufferedAmount = 0; this.sent = []; Socket.latest = this; Socket.instances.push(this); }
  open() { this.readyState = 1; this.emit("open"); }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.emit("close"); }
  event(value) { this.emit("message", { data: JSON.stringify(value) }); }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const DOM_IDS = ["target-language", "second-language", "target-display", "second-display", "second-pane", "settings", "original", "jump-latest", "second-jump-latest", "translated-stream", "second-stream", "source-stream", "status-title", "status-description", "translation-label", "startup-message", "primary-action", "primary-label", "primary-icon", "action-hint", "notice", "source-empty", "spoken-languages", "language-legend", "storage-warning", "export-feedback", "clear-conversation", "clear-dialog", "clear-dialog-description", "confirm-clear", "cancel-clear", "copy-translation", "share-translation", "second-copy", "second-share"];

test("one conversation survives pause, gains a second language, and drains both queues", async () => {
  const ids = DOM_IDS;
  const nodes = Object.fromEntries(ids.map(id => [id, new Element(id)]));
  const app = new Element("app");
  nodes["target-language"].options = [{ value: "ru", textContent: "Russian" }, { value: "pt", textContent: "Portuguese" }];
  nodes["second-language"].options = [{ value: "", textContent: "None" }, { value: "ru", textContent: "Russian" }, { value: "pt", textContent: "Portuguese" }];
  nodes["target-language"].value = "ru";
  nodes["second-language"].value = "";
  for (const id of ["target-language", "second-language"]) {
    Object.defineProperty(nodes[id], "selectedOptions", { get() { return this.options.filter(option => option.value === this.value); } });
  }
  nodes["source-stream"].appendChild(nodes["source-empty"]);
  const documentEvents = new Events();
  const document = {
    hidden: false, querySelector: () => app, getElementById: id => nodes[id]?.removed ? null : nodes[id],
    createElement: () => new Element(), addEventListener: documentEvents.addEventListener.bind(documentEvents),
  };
  const tracks = [];
  const globalEvents = new Events();
  const saved = new Map();
  let writeDenied = false;
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => { if (writeDenied) throw new Error("quota"); saved.set(key, value); } };
  const copies = [];
  const shares = [];
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async text => copies.push(text) }, share: async data => shares.push(data), mediaDevices: { getUserMedia: async () => {
    const track = new Track(); tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } } });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: AudioContext });
  Object.defineProperty(globalThis, "AudioWorkletNode", { configurable: true, value: Capture });
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket });
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: async () => Response.json({ value: "temporary", translation_value: "text-temporary" }) });
  Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: globalEvents.addEventListener.bind(globalEvents) });
  await import("../web/app.js");

  async function start() {
    const startIndex = Socket.instances.length;
    nodes["primary-action"].emit("click");
    assert.equal(app.dataset.state, "requesting");
    assert.equal(nodes["primary-label"].textContent, "Cancel");
    await tick();
    const [textSocket, audioSocket] = Socket.instances.slice(startIndex);
    Capture.latest.ready();
    assert.equal(app.dataset.state, "buffering");
    assert.equal(nodes["status-title"].textContent, "Speak now");
    assert.match(nodes["status-description"].textContent, /Microphone on/);
    audioSocket.open();
    audioSocket.event({ type: "session.updated" });
    assert.equal(app.dataset.state, "buffering");
    textSocket.open();
    textSocket.event({ type: "session.created" });
    await tick();
    assert.equal(app.dataset.state, "active");
    return { textSocket, audioSocket, capture: Capture.latest, track: tracks.at(-1) };
  }
  function speech(audioSocket, id, previous, transcript, languages) {
    audioSocket.event({ type: "input_audio_buffer.committed", item_id: id, previous_item_id: previous });
    audioSocket.event({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript, languages: languages.map(code => ({ code })) });
  }
  function answer(textSocket, id, parts) {
    textSocket.event({ type: "response.done", response: {
      status: "completed", metadata: { request_id: String(id) }, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ parts }) }] }],
    } });
  }
  function pause(run) {
    nodes["primary-action"].emit("click");
    assert.equal(run.track.stopped, true);
    assert.equal(nodes["status-title"].textContent, "Finishing translation");
    run.capture.flushed();
    run.audioSocket.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
    const eventId = run.audioSocket.sent.at(-1).event_id;
    run.audioSocket.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: eventId } });
  }

  assert.equal(nodes["target-display"].textContent, "Russian");
  assert.equal(nodes["second-pane"].hidden, true);
  const first = await start();
  speech(first.audioSocket, "same-id", null, "Привет.", ["ru"]);
  answer(first.textSocket, 1, [{ source: "Привет.", keep: true, translation: "" }]);
  await tick();
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Привет."]);
  assert.match(nodes["translated-stream"].children[0].className, /spoken-language/);
  assert.equal(nodes["translated-stream"].children[0].dataset.spokenCode, undefined);
  assert.equal(nodes["translated-stream"].children[0].style.values["--spoken-hue"], "275");
  pause(first);
  assert.equal(nodes["status-title"].textContent, "Paused");
  assert.equal(nodes["primary-label"].textContent, "Resume translation");
  assert.equal(nodes.notice.hidden, true);

  nodes["translated-stream"].scrollHeight = 1000;
  nodes["translated-stream"].clientHeight = 100;
  nodes["translated-stream"].scrollTop = 100;
  const firstNode = nodes["translated-stream"].children[0];
  nodes["second-language"].value = "pt";
  nodes["second-language"].emit("change");
  assert.equal(nodes["second-pane"].hidden, false);
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Привет."]);
  assert.equal(nodes["translated-stream"].children[0], firstNode);
  assert.equal(nodes["translated-stream"].scrollTop, 100);
  assert.match(nodes["second-stream"].textContent, /Waiting for translation/);
  await tick();
  const historySocket = Socket.latest;
  historySocket.open();
  historySocket.event({ type: "session.created" });
  await tick();
  assert.equal(tracks.length, 1, "translating earlier speech must not reopen the microphone");
  answer(historySocket, 1, [{ source: "Привет.", keep: false, translation: "Olá." }]);
  await tick();
  assert.deepEqual(nodes["second-stream"].children.map(node => node.textContent), ["Olá."]);
  assert.match(nodes["second-stream"].children[0].className, /spoken-language/);
  assert.equal(nodes["second-stream"].children[0].style.values["--spoken-hue"], "275");
  assert.equal(nodes["status-title"].textContent, "Paused");

  const next = await start();
  speech(next.audioSocket, "same-id", null, "Bom dia.", ["pt"]);
  answer(next.textSocket, 2, [{ source: "Bom dia.", keep: true, translation: "" }]);
  await tick();
  assert.equal(nodes["second-stream"].children[1].style.values["--spoken-hue"], undefined, "wait for both target results before choosing a language");
  const partiallySaved = JSON.parse(saved.get(STORAGE_KEY)).segments.at(-1);
  assert.equal(new Map(partiallySaved.outputs).get("pt").text, "Bom dia.", "save each completed translation even while another is pending");
  assert.equal(new Map(partiallySaved.outputs).get("ru").state, "pending");
  answer(next.textSocket, 1, [{ source: "Bom dia.", keep: false, translation: "Добрый день." }]);
  await tick();
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Привет.", "Добрый день."]);
  assert.deepEqual(nodes["second-stream"].children.map(node => node.textContent), ["Olá.", "Bom dia."]);
  assert.equal(nodes["translated-stream"].children[1].style.values["--spoken-hue"], "155");
  assert.equal(nodes["second-stream"].children[1].style.values["--spoken-hue"], nodes["translated-stream"].children[1].style.values["--spoken-hue"]);

  speech(next.audioSocket, "last", "same-id", "Adeus.", ["pt"]);
  pause(next);
  assert.equal(nodes["primary-action"].disabled, true);
  assert.equal(nodes["target-language"].disabled, true);
  await new Promise(resolve => setTimeout(resolve, 10100));
  assert.equal(nodes["status-title"].textContent, "Finishing translation");
  assert.equal(nodes["primary-action"].disabled, true);
  answer(next.textSocket, 3, [{ source: "Adeus.", keep: false, translation: "До свидания." }]);
  answer(next.textSocket, 4, [{ source: "Adeus.", keep: true, translation: "" }]);
  await tick();
  assert.equal(nodes["status-title"].textContent, "Paused");
  assert.equal(nodes["primary-action"].disabled, false);
  assert.equal(nodes.notice.hidden, true);
  assert.deepEqual(nodes["translated-stream"].children.map(node => node.textContent), ["Привет.", "Добрый день.", "До свидания."]);
  assert.deepEqual(nodes["second-stream"].children.map(node => node.textContent), ["Olá.", "Bom dia.", "Adeus."]);

  const last = await start();
  speech(last.audioSocket, "conflict", null, "Hello.", []);
  answer(last.textSocket, 2, [{ source: "Hello.", source_language: "de", keep: false, translation: "Olá." }]);
  answer(last.textSocket, 1, [{ source: "Hello.", source_language: "en", keep: false, translation: "Привет." }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).style.values["--spoken-hue"], undefined, "conflicting language estimates stay neutral");
  assert.equal(nodes["second-stream"].children.at(-1).style.values["--spoken-hue"], undefined);

  speech(last.audioSocket, "new-language", "conflict", "Hello friend.", ["en"]);
  answer(last.textSocket, 4, [{ source: "Hello friend.", source_language: "en", keep: false, translation: "Olá amigo." }]);
  answer(last.textSocket, 3, [{ source: "Hello friend.", source_language: "en", keep: false, translation: "Привет, друг." }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).style.values["--spoken-hue"], "215");
  assert.equal(nodes["second-stream"].children.at(-1).style.values["--spoken-hue"], nodes["translated-stream"].children.at(-1).style.values["--spoken-hue"]);
  assert.deepEqual(nodes["language-legend"].children.map(node => node.textContent), ["Russian", "Portuguese", "English"]);

  speech(last.audioSocket, "failure", "new-language", "Bad case.", ["en"]);
  answer(last.textSocket, 6, [{ source: "Bad case.", source_language: "en", keep: false, translation: "Caso ruim." }]);
  answer(last.textSocket, 5, [{ source: "Bad", source_language: "en", keep: false, translation: "Плохо" }]);
  await tick();
  answer(last.textSocket, 7, [{ source: "Bad", source_language: "en", keep: false, translation: "Плохо" }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).textContent, "Could not verify translation: Bad case.");
  assert.equal(nodes["translated-stream"].children.at(-1).style.values["--spoken-hue"], "215");
  assert.equal(nodes["second-stream"].children.at(-1).textContent, "Caso ruim.");

  speech(last.audioSocket, "numbers", "failure", "The price is 200 euros.", ["en"]);
  answer(last.textSocket, 8, [{ source: "The price is 200 euros.", source_language: "en", keep: false, translation: "Цена 2 евро." }]);
  answer(last.textSocket, 9, [{ source: "The price is 200 euros.", source_language: "en", keep: false, translation: "O preço é 200 euros." }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).textContent, "Check numbers: Цена 2 евро.");
  assert.equal(nodes["second-stream"].children.at(-1).textContent, "O preço é 200 euros.");
  answer(last.textSocket, 10, [{ source: "The price is 200 euros.", source_language: "en", keep: false, translation: "Цена 200 евро." }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).textContent, "Цена 200 евро.");
  assert.equal(nodes["second-stream"].children.at(-1).textContent, "O preço é 200 euros.");

  speech(last.audioSocket, "numbers-retry-failed", "numbers", "We owe 125 euros.", ["en"]);
  answer(last.textSocket, 11, [{ source: "We owe 125 euros.", source_language: "en", keep: false, translation: "Мы должны 12 евро." }]);
  answer(last.textSocket, 12, [{ source: "We owe 125 euros.", source_language: "en", keep: false, translation: "Devemos 125 euros." }]);
  await tick();
  answer(last.textSocket, 13, [{ source: "We owe 125", source_language: "en", keep: false, translation: "Мы должны 125." }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).textContent, "Check numbers: Мы должны 12 евро.");
  assert.equal(nodes["second-stream"].children.at(-1).textContent, "Devemos 125 euros.");

  speech(last.audioSocket, "numbers-inconclusive", "numbers-retry-failed", "The cost is 200 euros.", ["en"]);
  answer(last.textSocket, 14, [{ source: "The cost is 200 euros.", source_language: "en", keep: false, translation: "Цена 2 евро." }]);
  answer(last.textSocket, 15, [{ source: "The cost is 200 euros.", source_language: "en", keep: false, translation: "O custo é 200 euros." }]);
  await tick();
  answer(last.textSocket, 16, [{ source: "The cost is 200 euros.", source_language: "en", keep: false, translation: "Цена — два евро." }]);
  await tick();
  assert.equal(nodes["translated-stream"].children.at(-1).textContent, "Check numbers: Цена — два евро.");
  assert.equal(nodes["second-stream"].children.at(-1).textContent, "O custo é 200 euros.");
  pause(last);

  nodes["copy-translation"].emit("click");
  nodes["second-copy"].emit("click");
  nodes["second-share"].emit("click");
  await tick();
  assert.match(copies[0], /Привет\./);
  assert.match(copies[0], /Could not verify translation: Bad case\./);
  assert.match(copies[0], /Check numbers: Цена — два евро\./);
  assert.doesNotMatch(copies[0], /O custo é/);
  assert.match(copies[1], /O custo é 200 euros\./);
  assert.doesNotMatch(copies[1], /Цена/);
  assert.deepEqual(shares, [{ text: copies[1] }]);
  assert.doesNotMatch(saved.get(STORAGE_KEY), /text-temporary|temporary/);

  const interrupted = JSON.parse(saved.get(STORAGE_KEY));
  interrupted.segments.push({ state: "complete", text: "Unfinished speech.", languages: ["en"], outputs: [["ru", { state: "pending" }], ["pt", { state: "pending" }]] });
  interrupted.segments.push({ state: "transcribing", text: "", languages: [], outputs: [] });
  saved.set(STORAGE_KEY, JSON.stringify(interrupted));

  // A new page restores both languages and all text without starting the microphone.
  const restoredNodes = Object.fromEntries(ids.map(id => [id, new Element(id)]));
  const restoredApp = new Element("app");
  restoredNodes["target-language"].options = nodes["target-language"].options;
  restoredNodes["second-language"].options = nodes["second-language"].options;
  restoredNodes["target-language"].value = "ru";
  restoredNodes["second-language"].value = "";
  for (const id of ["target-language", "second-language"]) {
    Object.defineProperty(restoredNodes[id], "selectedOptions", { get() { return this.options.filter(option => option.value === this.value); } });
  }
  restoredNodes["source-stream"].appendChild(restoredNodes["source-empty"]);
  const restoredDocumentEvents = new Events();
  const restoredEvents = new Events();
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    hidden: false, querySelector: () => restoredApp, getElementById: id => restoredNodes[id]?.removed ? null : restoredNodes[id],
    createElement: () => new Element(), addEventListener: restoredDocumentEvents.addEventListener.bind(restoredDocumentEvents),
  } });
  Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: restoredEvents.addEventListener.bind(restoredEvents) });
  await import("../web/app.js?restored");
  assert.equal(restoredNodes["second-language"].value, "pt");
  assert.equal(restoredNodes["second-pane"].hidden, false);
  assert.match(restoredNodes["translated-stream"].textContent, /Цена — два евро/);
  assert.match(restoredNodes["second-stream"].textContent, /O custo é 200 euros/);
  assert.match(restoredNodes["translated-stream"].textContent, /Translation interrupted: Unfinished speech/);
  assert.match(restoredNodes["source-stream"].textContent, /Transcription was interrupted/);
  assert.equal(restoredNodes["primary-label"].textContent, "Resume translation");
  assert.equal(tracks.length, 3, "reload must not start the microphone");

  // Clear during an active translation stops capture and invalidates late results.
  const pendingIndex = Socket.instances.length;
  restoredNodes["primary-action"].emit("click");
  await tick();
  const [pendingText, pendingAudio] = Socket.instances.slice(pendingIndex);
  Capture.latest.ready();
  pendingAudio.open();
  pendingAudio.event({ type: "session.updated" });
  pendingText.open();
  pendingText.event({ type: "session.created" });
  await tick();
  speech(pendingAudio, "late", null, "Late speech.", ["en"]);
  restoredNodes["clear-conversation"].emit("click");
  assert.equal(restoredNodes["confirm-clear"].textContent, "Stop and clear");
  writeDenied = true;
  restoredNodes["confirm-clear"].emit("click");
  assert.equal(tracks.at(-1).stopped, true);
  answer(pendingText, 1, [{ source: "Late speech.", keep: false, translation: "Поздняя речь." }]);
  await tick();
  assert.doesNotMatch(restoredNodes["translated-stream"].textContent, /Late speech|Поздняя речь|Привет/);
  assert.doesNotMatch(restoredNodes["source-stream"].textContent, /Late speech|Привет/);
  assert.notEqual(JSON.parse(saved.get(STORAGE_KEY)).segments.length, 0);
  assert.match(restoredNodes["storage-warning"].textContent, /saved conversation could not be removed/);
  assert.equal(restoredNodes["clear-conversation"].disabled, false);
  pendingAudio.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const eventId = pendingAudio.sent.at(-1).event_id;
  pendingAudio.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: eventId } });
  await tick();
  assert.equal(restoredNodes["primary-label"].textContent, "Start translating");
  writeDenied = false;
  restoredNodes["clear-conversation"].emit("click");
  restoredNodes["confirm-clear"].emit("click");
  assert.equal(JSON.parse(saved.get(STORAGE_KEY)).segments.length, 0);
  assert.equal(JSON.parse(saved.get(STORAGE_KEY)).second, "pt");

  saved.set(STORAGE_KEY, "changed by another tab");
  restoredEvents.emit("storage", { key: STORAGE_KEY, newValue: "changed by another tab" });
  assert.equal(restoredNodes["primary-action"].disabled, true);
  assert.match(restoredNodes["storage-warning"].textContent, /another tab/);
});

test("early transcripts wait for both translations and a text connection failure is visible", async () => {
  const nodes = Object.fromEntries(DOM_IDS.map(id => [id, new Element(id)]));
  const app = new Element("app");
  nodes["target-language"].options = [{ value: "ru", textContent: "Russian" }];
  nodes["second-language"].options = [{ value: "", textContent: "None" }, { value: "pt", textContent: "Portuguese" }];
  nodes["target-language"].value = "ru";
  nodes["second-language"].value = "pt";
  for (const id of ["target-language", "second-language"]) {
    Object.defineProperty(nodes[id], "selectedOptions", { get() { return this.options.filter(option => option.value === this.value); } });
  }
  nodes["source-stream"].appendChild(nodes["source-empty"]);
  const documentEvents = new Events(), globalEvents = new Events(), tracks = [], saved = new Map();
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    hidden: false, querySelector: () => app, getElementById: id => nodes[id]?.removed ? null : nodes[id],
    createElement: () => new Element(), addEventListener: documentEvents.addEventListener.bind(documentEvents),
  } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => {
    const track = new Track(); tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } } });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: AudioContext });
  Object.defineProperty(globalThis, "AudioWorkletNode", { configurable: true, value: Capture });
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket });
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: async () => Response.json({ value: "temporary", translation_value: "text-temporary" }) });
  Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: globalEvents.addEventListener.bind(globalEvents) });
  await import("../web/app.js?early-transcript");

  async function listenBeforeTranslator() {
    const index = Socket.instances.length;
    nodes["primary-action"].emit("click");
    await tick();
    const [textSocket, audioSocket] = Socket.instances.slice(index);
    Capture.latest.ready();
    assert.equal(app.dataset.state, "buffering");
    assert.equal(nodes["status-title"].textContent, "Speak now");
    assert.equal(nodes["primary-label"].textContent, "Pause");
    assert.equal(nodes["clear-conversation"].disabled, false);
    audioSocket.open();
    audioSocket.event({ type: "session.updated" });
    audioSocket.event({ type: "input_audio_buffer.committed", item_id: "early", previous_item_id: null });
    audioSocket.event({ type: "conversation.item.input_audio_transcription.completed", item_id: "early", transcript: "Hello.", languages: [{ code: "en" }] });
    assert.match(nodes["translated-stream"].textContent, /Waiting for translation/);
    return { textSocket, audioSocket, track: tracks.at(-1), capture: Capture.latest };
  }

  const first = await listenBeforeTranslator();
  nodes["primary-action"].emit("click");
  assert.equal(first.track.stopped, true);
  first.capture.flushed();
  first.audioSocket.event({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
  const barrierId = first.audioSocket.sent.at(-1).event_id;
  first.audioSocket.event({ type: "error", error: { code: "input_audio_buffer_commit_empty", event_id: barrierId } });
  assert.equal(app.dataset.state, "finishing");
  first.textSocket.open();
  first.textSocket.event({ type: "session.created" });
  await tick();
  assert.equal(first.textSocket.sent.filter(event => event.type === "response.create").length, 2);
  for (const [id, translation] of [[1, "Привет."], [2, "Olá."]]) first.textSocket.event({ type: "response.done", response: {
    status: "completed", metadata: { request_id: String(id) }, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ parts: [{ source: "Hello.", source_language: "en", keep: false, translation }] }) }] }],
  } });
  await tick();
  assert.match(nodes["translated-stream"].textContent, /Привет/);
  assert.match(nodes["second-stream"].textContent, /Olá/);
  assert.equal(nodes["status-title"].textContent, "Paused");

  const second = await listenBeforeTranslator();
  second.textSocket.emit("error");
  await tick();
  assert.equal(second.track.stopped, true);
  assert.match(nodes["translated-stream"].textContent, /Translation unavailable: Hello\./);
  assert.match(nodes["second-stream"].textContent, /Translation unavailable: Hello\./);
  assert.match(nodes.notice.textContent, /Some captured speech could not be fully processed/);
});

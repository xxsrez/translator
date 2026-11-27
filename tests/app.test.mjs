import test from "node:test";
import assert from "node:assert/strict";

class Events {
  constructor() { this.listeners = {}; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, event = {}) { for (const fn of this.listeners[name] || []) fn(event); }
}
class TextNode {
  constructor(value) { this.data = value; }
  appendData(value) { this.data += value; }
  get length() { return this.data.length; }
  get textContent() { return this.data; }
}
class Element extends Events {
  constructor(id = "") { super(); this.id = id; this.children = []; this.dataset = {}; this.disabled = false; this.hidden = false; this.scrollHeight = 0; this.scrollTop = 0; this.clientHeight = 100; this._text = ""; this.className = ""; }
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
class Track extends Events { stop() { this.stopped = true; this.emit("ended"); } }
class Channel extends Events {
  constructor() { super(); this.readyState = "connecting"; }
  open() { this.readyState = "open"; this.emit("open"); }
  send() {}
  close() { this.readyState = "closed"; this.emit("close"); }
}
class Peer extends Events {
  constructor() { super(); this.connectionState = "new"; this.channel = new Channel(); Peer.latest = this; }
  addTrack() {}
  createDataChannel() { return this.channel; }
  async createOffer() { return { sdp: "offer" }; }
  async setLocalDescription(offer) { this.localDescription = offer; }
  async setRemoteDescription(answer) { this.remoteDescription = answer; }
  close() { this.connectionState = "closed"; this.emit("connectionstatechange"); }
}

test("source-only speech is accessible, transcript gaps stay ordered and manual scrolling is respected", async () => {
  const ids = ["target-language", "target-display", "settings", "original", "jump-latest", "source-hint", "source-hint-action", "translated-stream", "source-stream", "status-title", "status-description", "translation-label", "primary-action", "primary-label", "primary-icon", "action-hint", "notice", "translated-empty", "source-empty"];
  const nodes = Object.fromEntries(ids.map(id => [id, new Element(id)]));
  const app = new Element("app");
  nodes["target-language"].value = "ru";
  nodes["target-language"].selectedOptions = [{ textContent: "Русский" }];
  nodes["translated-stream"].appendChild(nodes["translated-empty"]);
  nodes["source-stream"].appendChild(nodes["source-empty"]);
  nodes["source-hint"].hidden = true;
  const documentEvents = new Events();
  const document = { hidden: false, querySelector: () => app, getElementById: id => nodes[id]?.removed ? null : nodes[id], createElement: () => new Element(), createTextNode: text => new TextNode(text), addEventListener: documentEvents.addEventListener.bind(documentEvents) };
  const track = new Track();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => stream } } });
  Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: Peer });
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: async url => url === "/api/session" ? Response.json({ value: "temporary" }) : new Response("answer") });
  Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: () => {} });
  await import("../web/app.js");
  nodes["target-language"].selectedOptions = [{ textContent: "Португальский" }];
  nodes["target-language"].emit("change");
  assert.equal(nodes["target-display"].textContent, "Португальский");
  nodes["target-language"].selectedOptions = [{ textContent: "Русский" }];
  nodes["settings"].open = true;
  nodes["primary-action"].emit("click");
  assert.equal(nodes["settings"].open, false);
  await new Promise(resolve => setImmediate(resolve));
  Peer.latest.channel.open();
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.created" }) });
  track.emit("mute");
  assert.equal(nodes["status-title"].textContent, "Микрофон приостановлен");
  track.emit("unmute");
  assert.equal(nodes["status-title"].textContent, "Идёт перевод");
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.input_transcript.delta", delta: "before" }) });
  await new Promise(resolve => setTimeout(resolve, 3100));
  assert.equal(nodes["source-hint"].hidden, false);
  nodes["source-hint-action"].emit("click");
  assert.equal(nodes["settings"].open, true);
  assert.equal(nodes["original"].open, true);
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.output_transcript.delta", delta: "до" }) });
  assert.equal(nodes["source-hint"].hidden, true);
  nodes["translated-stream"].scrollHeight = 1000;
  nodes["translated-stream"].clientHeight = 100;
  nodes["translated-stream"].scrollTop = 100;
  nodes["translated-stream"].emit("scroll");
  assert.equal(nodes["jump-latest"].hidden, false);
  track.emit("mute");
  track.emit("unmute");
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.output_transcript.delta", delta: "после" }) });
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.input_transcript.delta", delta: "after" }) });
  const translated = nodes["translated-stream"].children;
  const original = nodes["source-stream"].children;
  const gap = "Микрофон был приостановлен системой; часть речи могла быть пропущена.";
  assert.deepEqual(translated.map(node => node.className), ["gap-note", "message", "gap-note", "message"]);
  assert.deepEqual(translated.map(node => node.textContent), [gap, "до", gap, "после"]);
  assert.deepEqual(original.map(node => node.className), ["gap-note", "source-message", "gap-note", "source-message"]);
  assert.deepEqual(original.map(node => node.textContent), [gap, "before", gap, "after"]);
  assert.equal(nodes["translated-stream"].scrollTop, 100);
  nodes["jump-latest"].emit("click");
  assert.equal(nodes["translated-stream"].scrollTop, 1000);
  assert.equal(nodes["jump-latest"].hidden, true);
  nodes["source-stream"].scrollHeight = 600;
  nodes["original"].open = true;
  nodes["original"].emit("toggle");
  assert.equal(nodes["source-stream"].scrollTop, 600);
  nodes["primary-action"].emit("click");
  Peer.latest.channel.emit("message", { data: JSON.stringify({ type: "session.closed" }) });
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../web/capture-processor.js", import.meta.url), "utf8");
function makeProcessor(rate) {
  let Type;
  class Base {
    constructor() {
      this.port = { messages: [], onmessage: null, postMessage(value) { this.messages.push(value); } };
    }
  }
  vm.runInNewContext(source, {
    AudioWorkletProcessor: Base,
    sampleRate: rate,
    registerProcessor(name, value) { assert.equal(name, "translator-capture"); Type = value; },
    ArrayBuffer, DataView, Math,
  });
  return new Type();
}

test("audio worklet converts common sample rates into 24 kHz mono PCM and flushes the tail", () => {
  for (const rate of [16000, 24000, 44100, 48000]) {
    const processor = makeProcessor(rate);
    let remaining = rate;
    while (remaining) {
      const count = Math.min(128, remaining);
      processor.process([[new Float32Array(count).fill(0.5)]]);
      remaining -= count;
    }
    processor.port.onmessage({ data: { type: "flush" } });
    const packets = processor.port.messages.filter(item => item.type === "audio");
    const samples = packets.reduce((sum, item) => sum + item.buffer.byteLength / 2, 0);
    assert.equal(samples, 24000, `input sample rate ${rate}`);
    assert.equal(new DataView(packets[0].buffer).getInt16(0, true), 16384);
    assert.equal(processor.port.messages.at(-1).type, "flushed");
  }
});

test("flush seals a partial capture and reports the final packet exactly once", () => {
  const processor = makeProcessor(48000);
  processor.process([[new Float32Array(129).fill(0.25)]]);
  processor.port.onmessage({ data: { type: "flush" } });
  const messages = processor.port.messages;
  assert.equal(messages.filter(item => item.type === "ready").length, 1);
  const packets = messages.filter(item => item.type === "audio");
  assert.equal(packets.length, 1);
  assert.equal(packets[0].buffer.byteLength, 130);
  assert.deepEqual({ packets: messages.at(-1).packets, samples: messages.at(-1).samples }, { packets: 1, samples: 65 });
  assert.equal(processor.process([[new Float32Array(128).fill(0.25)]]), false);
  processor.port.onmessage({ data: { type: "flush" } });
  assert.equal(messages.filter(item => item.type === "audio").length, 1);
});

test("worklet bounds unacknowledged packets and reports overflow", () => {
  const processor = makeProcessor(24000);
  const packet = new Float32Array(4800).fill(0.25);
  for (let i = 0; i < 25; i++) assert.equal(processor.process([[packet]]), true);
  assert.equal(processor.process([[packet]]), false);
  assert.equal(processor.port.messages.filter(item => item.type === "audio").length, 25);
  assert.equal(processor.port.messages.at(-1).type, "overflow");
  assert.equal(processor.port.messages.at(-1).packets, 25);
  assert.equal(processor.process([[packet]]), false);
});

test("acknowledgements allow capture to continue beyond the in-flight limit", () => {
  const processor = makeProcessor(24000);
  const packet = new Float32Array(4800).fill(0.25);
  for (let i = 0; i < 60; i++) {
    assert.equal(processor.process([[packet]]), true);
    processor.port.onmessage({ data: { type: "ack" } });
  }
  assert.equal(processor.port.messages.filter(item => item.type === "audio").length, 60);
  assert.equal(processor.port.messages.some(item => item.type === "overflow"), false);
});

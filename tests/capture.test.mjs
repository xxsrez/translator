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

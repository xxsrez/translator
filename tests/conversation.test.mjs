import test from "node:test";
import assert from "node:assert/strict";
import { decodeConversation, encodeConversation } from "../web/conversation.js";

test("stored conversation keeps text, warnings and language choices without runtime objects", () => {
  const original = {
    target: "ru", second: "pt", view: { originalOpen: true, scroll: [17, 42] },
    segments: [{
      state: "complete", text: "The price is 200.", languages: ["en"], sourceLanguage: "en",
      outputs: new Map([
        ["ru", { state: "done", text: "Цена 2.", numberMismatch: true, sourceLanguage: "en" }],
        ["pt", { state: "pending" }],
      ]),
      sourceNode: { secret: "not saved" },
    }, { state: "transcribing", text: "", languages: [], outputs: new Map() }],
  };
  const encoded = encodeConversation(original);
  assert.doesNotMatch(encoded, /not saved|sourceNode/);
  const restored = decodeConversation(encoded);
  assert.equal(restored.target, "ru");
  assert.equal(restored.second, "pt");
  assert.deepEqual(restored.view.scroll, [17, 42]);
  assert.equal(restored.segments[0].outputs.get("ru").numberMismatch, true);
  assert.deepEqual(restored.segments[0].outputs.get("pt"), { state: "failed", reason: "translation_interrupted" });
  assert.equal(restored.segments[1].state, "failed");
  assert.equal(restored.segments[1].failureReason, "transcription_interrupted");
});

test("invalid saved conversations fail instead of being silently treated as empty", () => {
  assert.throws(() => decodeConversation("not json"));
  assert.throws(() => decodeConversation('{"version":2,"target":"ru","second":"","segments":[]}'));
  assert.throws(() => decodeConversation('{"version":1,"target":"ru","second":"","segments":[{"state":"complete","text":"x","languages":[],"outputs":[["ru",{"state":"done"}]]}]}'));
});

import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../worker/index.mjs";

const assets = { "/": { body: "<h1>Translator</h1>", type: "text/html; charset=utf-8" } };
const origin = "https://example.chatgpt.site";
const identity = { "oai-authenticated-user-id": "owner" };
function request(path, options = {}) { return new Request(origin + path, options); }
function session(body, extraHeaders = {}) {
  return request("/api/session", { method: "POST", headers: { ...identity, origin, "content-type": "application/json", ...extraHeaders }, body: JSON.stringify(body) });
}

test("protected routes require identity and serve restrictive headers", async () => {
  const worker = createWorker(assets, async () => { throw new Error("unexpected fetch"); });
  assert.equal((await worker.fetch(request("/"), {})).status, 401);
  const page = await worker.fetch(request("/", { headers: identity }), {});
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(page.headers.get("content-security-policy"), /wss:\/\/api\.openai\.com/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal((await worker.fetch(request("/not-found", { headers: identity }), {})).status, 404);
});

test("session issuance validates origin, method, body and language before calling OpenAI", async () => {
  let calls = 0;
  const worker = createWorker(assets, async () => { calls++; return new Response("{}"); });
  const env = { OPENAI_API_KEY: "server-secret-for-test" };
  assert.equal((await worker.fetch(request("/api/session", { method: "POST", headers: { origin, "content-type": "application/json" }, body: '{}' }), env)).status, 401);
  assert.equal((await worker.fetch(session({ language: "ru" }, { origin: "https://elsewhere.example" }), env)).status, 403);
  assert.equal((await worker.fetch(request("/api/session", { method: "GET", headers: identity }), env)).status, 405);
  assert.equal((await worker.fetch(session({ language: "bad" }), env)).status, 400);
  assert.equal((await worker.fetch(session({ language: "ru", model: "other" }), env)).status, 400);
  assert.equal((await worker.fetch(session({ language: "ru", padding: "x".repeat(2000) }), env)).status, 400);
  assert.equal((await worker.fetch(session({ language: "ru" }), {})).status, 503);
  assert.equal(calls, 0);
});

test("session issues two short-lived keys and no conversation text passes through Worker", async () => {
  const upstream = [];
  const worker = createWorker(assets, async (url, options) => {
    upstream.push({ url, options });
    const body = JSON.parse(options.body);
    return Response.json({ value: body.session.type === "transcription" ? "audio-ephemeral" : "text-ephemeral", expires_at: 123456 });
  });
  const result = await worker.fetch(session({ language: "pt" }), { OPENAI_API_KEY: "server-secret-for-test" });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { value: "audio-ephemeral", expires_at: 123456, translation_value: "text-ephemeral", translation_expires_at: 123456 });
  assert.equal(upstream.length, 2);
  assert.ok(upstream.every(call => call.url === "https://api.openai.com/v1/realtime/client_secrets"));
  const configs = upstream.map(call => JSON.parse(call.options.body));
  assert.ok(configs.every(body => body.expires_after.seconds === 30));
  assert.equal(configs[0].session.type, "transcription");
  assert.equal(configs[0].session.audio.input.transcription.model, "gpt-transcribe");
  assert.equal(configs[0].session.audio.input.turn_detection.type, "server_vad");
  assert.equal(configs[1].session.model, "gpt-realtime-2.1-mini");
  assert.equal((await worker.fetch(request("/api/translate", { method: "POST", headers: identity }), {})).status, 405);
});

test("failure of either upstream key does not disclose response bodies or credentials", async () => {
  let calls = 0;
  const worker = createWorker(assets, async () => {
    calls++;
    return calls === 1 ? Response.json({ value: "ephemeral-test", expires_at: 123 }) : new Response("secret upstream details", { status: 401 });
  });
  const result = await worker.fetch(session({ language: "ru" }), { OPENAI_API_KEY: "server-secret-for-test" });
  assert.equal(result.status, 502);
  assert.doesNotMatch(await result.text(), /secret upstream details|server-secret-for-test|ephemeral-test/);
});

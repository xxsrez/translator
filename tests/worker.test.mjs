import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../worker/index.mjs";

const assets = { "/": { body: "<h1>Slack Translator</h1>", type: "text/html; charset=utf-8" } };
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
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal((await worker.fetch(request("/not-found", { headers: identity }), {})).status, 404);
});

test("session issuance validates origin, method, body and supported languages before calling OpenAI", async () => {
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

test("successful issuance exposes only an ephemeral secret and fixes the upstream configuration", async () => {
  let upstream;
  const worker = createWorker(assets, async (url, options) => {
    upstream = { url, options };
    return Response.json({ value: "ephemeral-test", expires_at: 123456, session: { extra: "not returned" } });
  });
  const result = await worker.fetch(session({ language: "pt" }), { OPENAI_API_KEY: "server-secret-for-test" });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { value: "ephemeral-test", expires_at: 123456 });
  assert.equal(upstream.url, "https://api.openai.com/v1/realtime/translations/client_secrets");
  const body = JSON.parse(upstream.options.body);
  assert.equal(body.expires_after.seconds, 30);
  assert.equal(body.session.model, "gpt-realtime-translate");
  assert.equal(body.session.audio.input.transcription.model, "gpt-realtime-whisper");
  assert.equal(body.session.audio.output.language, "pt");
});

test("upstream errors do not disclose response bodies or credentials", async () => {
  const worker = createWorker(assets, async () => new Response("secret upstream details", { status: 401 }));
  const result = await worker.fetch(session({ language: "ru" }), { OPENAI_API_KEY: "server-secret-for-test" });
  const body = await result.text();
  assert.equal(result.status, 502);
  assert.doesNotMatch(body, /secret upstream details|server-secret-for-test/);
});

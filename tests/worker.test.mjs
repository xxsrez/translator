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
  assert.equal((await worker.fetch(request("/", { headers: { "oai-authenticated-user-id": "   " } }), {})).status, 401);
  const page = await worker.fetch(request("/", { headers: identity }), {});
  assert.equal(page.status, 200);
  // Owner authorization belongs to the private Sites gateway, not the Worker.
  const otherIdentity = { "oai-authenticated-user-id": "another-user" };
  assert.equal((await worker.fetch(request("/", { headers: otherIdentity }), {})).status, 200);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(page.headers.get("content-security-policy"), /wss:\/\/api\.openai\.com/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal((await worker.fetch(request("/not-found", { headers: identity }), {})).status, 404);
});

test("binary icons are served byte-for-byte with their declared content type", async () => {
  const bytes = [0, 137, 80, 78, 71, 255];
  const iconAssets = { "/apple-touch-icon.png": { body: btoa(String.fromCharCode(...bytes)), encoding: "base64", type: "image/png" } };
  const worker = createWorker(iconAssets, async () => { throw new Error("unexpected fetch"); });
  const result = await worker.fetch(request("/apple-touch-icon.png", { headers: identity }), {});
  assert.equal(result.headers.get("content-type"), "image/png");
  assert.deepEqual([...new Uint8Array(await result.arrayBuffer())], bytes);
  const head = await worker.fetch(request("/apple-touch-icon.png", { method: "HEAD", headers: identity }), {});
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
});

test("session issuance validates origin, method, body and language before calling OpenAI", async () => {
  let calls = 0;
  const worker = createWorker(assets, async () => { calls++; return new Response("{}"); });
  const env = { OPENAI_API_KEY: "server-secret-for-test" };
  assert.equal((await worker.fetch(request("/api/session", { method: "POST", headers: { origin, "content-type": "application/json" }, body: '{}' }), env)).status, 401);
  assert.equal((await worker.fetch(session({ language: "ru" }, { origin: "https://elsewhere.example" }), env)).status, 403);
  assert.equal((await worker.fetch(session({ language: "ru" }, { origin: "null" }), env)).status, 403);
  assert.equal((await worker.fetch(request("/api/session", { method: "POST", headers: { ...identity, "content-type": "application/json" }, body: '{}' }), env)).status, 403);
  assert.equal((await worker.fetch(session({ language: "ru" }, { "content-type": "text/plain" }), env)).status, 415);
  assert.equal((await worker.fetch(request("/api/session", { method: "GET", headers: identity }), env)).status, 405);
  assert.equal((await worker.fetch(session({ language: "bad" }), env)).status, 400);
  assert.equal((await worker.fetch(session({ language: "ru", model: "other" }), env)).status, 400);
  assert.equal((await worker.fetch(session({ language: "ru", padding: "x".repeat(2000) }), env)).status, 400);
  assert.equal((await worker.fetch(session({ language: "ru" }), {})).status, 503);
  assert.equal(calls, 0);
});

test("session issues two short-lived keys and no conversation text passes through Worker", async () => {
  const upstream = [];
  const expiry = Math.floor(Date.now() / 1000) + 30;
  const worker = createWorker(assets, async (url, options) => {
    upstream.push({ url, options });
    const body = JSON.parse(options.body);
    return Response.json({ value: body.session.type === "transcription" ? "audio-ephemeral" : "text-ephemeral", expires_at: expiry });
  });
  const result = await worker.fetch(session({ language: "pt" }), { OPENAI_API_KEY: "server-secret-for-test" });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { value: "audio-ephemeral", expires_at: expiry, translation_value: "text-ephemeral", translation_expires_at: expiry });
  assert.equal(upstream.length, 2);
  assert.ok(upstream.every(call => call.url === "https://api.openai.com/v1/realtime/client_secrets"));
  const configs = upstream.map(call => JSON.parse(call.options.body));
  assert.ok(configs.every(body => body.expires_after.seconds === 30));
  assert.equal(configs[0].session.type, "transcription");
  assert.equal(configs[0].session.audio.input.transcription.model, "gpt-transcribe");
  assert.equal(configs[0].session.audio.input.turn_detection.type, "server_vad");
  assert.equal(configs[1].session.model, "gpt-realtime-2.1-mini");
  // Sites must exclude other visitors: the Worker alone accepts another nonempty identity.
  const anotherUser = await worker.fetch(session({ language: "ru" }, { "oai-authenticated-user-id": "another-user" }), { OPENAI_API_KEY: "server-secret-for-test" });
  assert.equal(anotherUser.status, 200);
  assert.equal(upstream.length, 4);
  assert.equal((await worker.fetch(request("/api/translate", { method: "POST", headers: identity }), {})).status, 405);
});

test("an expired or malformed client secret is not sent to the browser", async () => {
  const expiry = Math.floor(Date.now() / 1000) - 1;
  for (const body of [
    { value: "expired-test-secret", expires_at: expiry },
    { value: "", expires_at: expiry + 60 },
    { value: "expired-test-secret", expires_at: String(expiry + 60) },
    { value: "expired-test-secret", expires_at: expiry + 600 },
  ]) {
    const worker = createWorker(assets, async () => Response.json(body));
    const result = await worker.fetch(session({ language: "ru" }), { OPENAI_API_KEY: "server-secret-for-test" });
    assert.equal(result.status, 502);
    assert.doesNotMatch(await result.text(), /expired-test-secret|server-secret-for-test/);
  }
});

test("a burst of valid starts is limited within one Worker isolate", async () => {
  let time = 1_000_000;
  let calls = 0;
  const worker = createWorker(assets, async () => {
    calls++;
    return Response.json({ value: "temporary-test", expires_at: Math.floor(time / 1000) + 30 });
  }, () => time);
  const env = { OPENAI_API_KEY: "server-secret-for-test" };
  assert.equal((await worker.fetch(session({ language: "invalid" }), env)).status, 400);
  for (let i = 0; i < 6; i++) assert.equal((await worker.fetch(session({ language: "ru" }), env)).status, 200);
  assert.equal((await worker.fetch(session({ language: "ru" }), env)).status, 429);
  assert.equal(calls, 12, "a rejected start must not call OpenAI");
  time += 60_000;
  assert.equal((await worker.fetch(session({ language: "ru" }), env)).status, 200);
  assert.equal(calls, 14);
});

test("concurrent starts share the same per-isolate burst limit", async () => {
  let calls = 0;
  const expiry = Math.floor(Date.now() / 1000) + 30;
  const worker = createWorker(assets, async () => {
    calls++;
    return Response.json({ value: "temporary-test", expires_at: expiry });
  });
  const env = { OPENAI_API_KEY: "server-secret-for-test" };
  const replies = await Promise.all(Array.from({ length: 10 }, () => worker.fetch(session({ language: "ru" }), env)));
  assert.equal(replies.filter(reply => reply.status === 200).length, 6);
  assert.equal(replies.filter(reply => reply.status === 429).length, 4);
  assert.equal(calls, 12);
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

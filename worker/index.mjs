const LANGUAGES = new Set(["ru", "en", "pt", "es", "fr", "de", "it", "zh", "ja", "ko", "hi", "id", "vi"]);
const OPENAI_SESSION_URL = "https://api.openai.com/v1/realtime/client_secrets";
const MAX_REQUEST_BYTES = 1024;
const MAX_SESSION_REQUESTS = 6;
const SESSION_REQUEST_WINDOW_MS = 60_000;
const SECRET_MAX_REMAINING_MS = 35_000;
const TRANSCRIPTION_PROMPT = "An in-person multilingual conversation. Speakers may use Russian, Portuguese, English, Finnish or other languages, and can switch or mix languages within a sentence. The transcript preserves each spoken language.";

function response(body, status, contentType) {
  return new Response(body, {
    status,
    headers: {
      "content-type": contentType,
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.openai.com wss://api.openai.com; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "permissions-policy": "microphone=(self), camera=(), geolocation=()",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    },
  });
}

function json(body, status = 200) {
  return response(JSON.stringify(body), status, "application/json; charset=utf-8");
}

async function readLimited(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new Error("request_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function validSecret(data, currentTime) {
  return typeof data?.value === "string" && !!data.value && data.value.length <= 2048 &&
    Number.isInteger(data.expires_at) && data.expires_at * 1000 > currentTime + 1000 &&
    data.expires_at * 1000 <= currentTime + SECRET_MAX_REMAINING_MS;
}

async function matchesOwner(identity, expected) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity)));
  const actual = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  let difference = 0;
  for (let index = 0; index < actual.length; index++) difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
}

export function createWorker(assets, fetcher = globalThis.fetch, now = () => Date.now()) {
  // This is a best-effort guard against accidental bursts within one Worker isolate.
  // It is not a shared rate limit or a spending cap.
  let sessionRequests = [];
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const identity = request.headers.get("oai-authenticated-user-id");
      if (!identity) return json({ error: "Please sign in to your account." }, 401);
      const ownerHash = env?.OWNER_ID_SHA256;
      if (typeof ownerHash !== "string" || !/^[0-9a-f]{64}$/.test(ownerHash)) {
        return json({ error: "The site owner is not configured." }, 503);
      }
      try {
        if (!await matchesOwner(identity, ownerHash)) return json({ error: "This site is available only to its owner." }, 403);
      } catch {
        return json({ error: "Could not verify site access." }, 503);
      }

      if (url.pathname === "/api/session") {
        if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
        if (request.headers.get("origin") !== url.origin) return json({ error: "Invalid request origin." }, 403);
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
          return json({ error: "Expected a JSON request." }, 415);
        }
        let input;
        try { input = JSON.parse(await readLimited(request)); }
        catch { return json({ error: "Invalid request." }, 400); }
        if (!input || typeof input !== "object" || Array.isArray(input) || !LANGUAGES.has(input.language) || Object.keys(input).some(key => key !== "language")) {
          return json({ error: "Choose a supported translation language." }, 400);
        }
        if (!env || typeof env.OPENAI_API_KEY !== "string" || !env.OPENAI_API_KEY) {
          return json({ error: "The translation service is not configured." }, 503);
        }
        const time = now();
        sessionRequests = sessionRequests.filter(started => time - started < SESSION_REQUEST_WINDOW_MS);
        if (sessionRequests.length >= MAX_SESSION_REQUESTS) {
          return json({ error: "Too many starts in a short time. Wait a minute and try again." }, 429);
        }
        sessionRequests.push(time);
        const configs = [
          {
            type: "transcription",
            audio: { input: {
              format: { type: "audio/pcm", rate: 24000 },
              transcription: { model: "gpt-transcribe", prompt: TRANSCRIPTION_PROMPT },
              turn_detection: { type: "server_vad", threshold: 0.35, prefix_padding_ms: 300, silence_duration_ms: 700 },
            } },
          },
          { type: "realtime", model: "gpt-realtime-2.1-mini", output_modalities: ["text"] },
        ];
        try {
          const results = await Promise.all(configs.map(config => fetcher(OPENAI_SESSION_URL, {
            method: "POST",
            headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
            body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 30 }, session: config }),
            signal: AbortSignal.timeout(15000),
          })));
          if (results.some(result => !result.ok)) {
            const limited = results.some(result => result.status === 429);
            return json({ error: limited ? "The OpenAI limit has been reached or the service is busy. Try again later." : "Could not start an OpenAI session. Check API access and project settings." }, limited ? 429 : 502);
          }
          const [audio, text] = await Promise.all(results.map(result => result.json()));
          if (!validSecret(audio, now()) || !validSecret(text, now())) return json({ error: "The service returned an invalid response." }, 502);
          return json({ value: audio.value, expires_at: audio.expires_at, translation_value: text.value, translation_expires_at: text.expires_at });
        } catch {
          return json({ error: "Could not reach OpenAI. Check your connection and try again." }, 502);
        }
      }

      if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed." }, 405);
      const asset = assets[url.pathname];
      if (!asset) return response("Not found", 404, "text/plain; charset=utf-8");
      const body = asset.encoding === "base64" ? Uint8Array.from(atob(asset.body), char => char.charCodeAt(0)) : asset.body;
      return response(request.method === "HEAD" ? null : body, 200, asset.type);
    },
  };
}

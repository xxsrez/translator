const LANGUAGES = new Set(["ru", "en", "pt", "es", "fr", "de", "it", "zh", "ja", "ko", "hi", "id", "vi"]);
const OPENAI_URL = "https://api.openai.com/v1/realtime/translations/client_secrets";
const MAX_REQUEST_BYTES = 1024;

function response(body, status, contentType) {
  return new Response(body, {
    status,
    headers: {
      "content-type": contentType,
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.openai.com; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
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

export function createWorker(assets, fetcher = globalThis.fetch) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const identity = request.headers.get("oai-authenticated-user-id");
      if (!identity) return json({ error: "Требуется вход в личный аккаунт." }, 401);

      if (url.pathname === "/api/session") {
        if (request.method !== "POST") return json({ error: "Метод не поддерживается." }, 405);
        if (request.headers.get("origin") !== url.origin) return json({ error: "Недопустимый источник запроса." }, 403);
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
          return json({ error: "Ожидается запрос JSON." }, 415);
        }
        let input;
        try {
          input = JSON.parse(await readLimited(request));
        } catch {
          return json({ error: "Некорректный запрос." }, 400);
        }
        if (!input || typeof input !== "object" || Array.isArray(input) || !LANGUAGES.has(input.language) || Object.keys(input).some(key => key !== "language")) {
          return json({ error: "Выберите поддерживаемый язык перевода." }, 400);
        }
        if (!env || typeof env.OPENAI_API_KEY !== "string" || !env.OPENAI_API_KEY) {
          return json({ error: "Сервис перевода ещё не настроен." }, 503);
        }
        try {
          const upstream = await fetcher(OPENAI_URL, {
            method: "POST",
            headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
            body: JSON.stringify({
              expires_after: { anchor: "created_at", seconds: 30 },
              session: {
                model: "gpt-realtime-translate",
                audio: { input: { transcription: { model: "gpt-realtime-whisper" } }, output: { language: input.language } },
              },
            }),
            signal: AbortSignal.timeout(15000),
          });
          if (!upstream.ok) {
            const message = upstream.status === 429
              ? "Лимит OpenAI исчерпан или сервис временно занят. Попробуйте позже."
              : "Не удалось начать сеанс OpenAI. Проверьте доступ к API и настройки проекта.";
            return json({ error: message }, upstream.status === 429 ? 429 : 502);
          }
          const data = await upstream.json();
          if (typeof data.value !== "string" || !data.value || data.value.length > 2048 || !Number.isFinite(data.expires_at)) {
            return json({ error: "Сервис вернул некорректный ответ." }, 502);
          }
          return json({ value: data.value, expires_at: data.expires_at });
        } catch {
          return json({ error: "Не удалось связаться с OpenAI. Проверьте соединение и попробуйте снова." }, 502);
        }
      }

      if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Метод не поддерживается." }, 405);
      const asset = assets[url.pathname];
      if (!asset) return response("Не найдено", 404, "text/plain; charset=utf-8");
      return response(request.method === "HEAD" ? null : asset.body, 200, asset.type);
    },
  };
}

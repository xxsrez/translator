import test from "node:test";
import assert from "node:assert/strict";
import { RealtimeTextTranslator, renderTranslation } from "../web/translator.js";

function result(parts) {
  return { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ parts }) }] }] };
}
function functionResult(parts) {
  return { status: "completed", output: [{ type: "function_call", name: "return_parts", arguments: JSON.stringify({ parts }) }] };
}
test("target-language fragments are reconstructed verbatim even if the model omitted boundary spaces", () => {
  const source = "Да, всё верно. That's exactly right, я уже проверил.";
  const parts = [
    { source: "Да, всё верно.", keep: true, translation: "изменение игнорируется" },
    { source: "That's exactly right,", keep: false, translation: "Это именно так," },
    { source: "я уже проверил.", keep: true, translation: "" },
  ];
  assert.equal(renderTranslation(result(parts), source, "ru", ["ru", "en"]), "Да, всё верно. Это именно так, я уже проверил.");
});

test("mixed Russian and Portuguese preserves Russian and translates the foreign word", () => {
  const parts = [
    { source: "Привет, ", keep: true, translation: "" },
    { source: "can you tell me, ", keep: false, translation: "можешь сказать мне, " },
    { source: "где находится ", keep: true, translation: "" },
    { source: "farmácia?", keep: false, translation: "аптека?" },
  ];
  assert.equal(renderTranslation(functionResult(parts), "Привет, can you tell me, где находится farmácia?", "ru", ["ru", "en", "pt"]), "Привет, можешь сказать мне, где находится аптека?");
});

test("Russian words are retained in a mixed-script phrase when detection reports only English", () => {
  const parts = [
    { source: "Привет, ", keep: true, translation: "" },
    { source: "hello.", keep: false, translation: "здравствуй." },
  ];
  assert.equal(renderTranslation(result(parts), "Привет, hello.", "ru", ["en"]), "Привет, здравствуй.");
});

test("Portuguese words survive a Russian-only language hint in a mixed-script phrase", () => {
  const parts = [
    { source: "Привет, ", keep: false, translation: "Olá," },
    { source: "obrigado!", keep: true, translation: "" },
  ];
  assert.equal(renderTranslation(result(parts), "Привет, obrigado!", "pt", ["ru"]), "Olá, obrigado!");
  assert.equal(renderTranslation(result(parts), "Привет, obrigado!", "pt", ["ru", "pt"]), "Olá, obrigado!");
  assert.equal(renderTranslation(result([{ source: "Привет, obrigado!", keep: true, translation: "" }]), "Привет, obrigado!", "pt", ["ru", "pt"]), null);
});

test("a mixed English and Portuguese turn can translate the English part even if only Portuguese was detected", () => {
  const parts = [
    { source: "Obrigado, ", source_language: "pt", keep: true, translation: "" },
    { source: "thank you.", source_language: "en", keep: false, translation: "muito obrigado." },
  ];
  assert.equal(renderTranslation(result(parts), "Obrigado, thank you.", "pt", ["pt"]), "Obrigado, muito obrigado.");
});

test("a split Portuguese turn cannot silently paraphrase its Portuguese parts", () => {
  const parts = [
    { source: "Bom dia. ", source_language: "pt", keep: false, translation: "Olá." },
    { source: "Obrigado.", source_language: "pt", keep: true, translation: "" },
  ];
  assert.equal(renderTranslation(result(parts), "Bom dia. Obrigado.", "pt", ["pt"]), null);
});

test("a Russian fragment is not lost when a language hint omits Russian", () => {
  const source = "Спасибо, всё понятно.";
  assert.equal(renderTranslation(result([{ source, keep: true, translation: "" }]), source, "ru", ["pt"]), source);
});

test("a different detected Cyrillic language cannot be silently kept as Russian", () => {
  const parts = [
    { source: "Дякую, ", keep: true, translation: "" },
    { source: "hello.", keep: false, translation: "здравствуй." },
  ];
  assert.equal(renderTranslation(result(parts), "Дякую, hello.", "ru", ["uk", "en"]), null);
});

test("a detected target-language fragment cannot be silently paraphrased", () => {
  const russian = "Спасибо, я всё понял.";
  assert.equal(renderTranslation(result([{ source: russian, keep: false, translation: "Спасибо." }]), russian, "ru", ["ru"]), null);
  assert.equal(renderTranslation(result([{ source: russian, keep: false, translation: russian }]), russian, "ru", ["ru"]), russian);
  assert.equal(renderTranslation(result([{ source: "Thank you.", keep: false, translation: "Thanks." }]), "Thank you.", "en", ["en"]), null);
  const parts = [
    { source: "Спасибо, ", keep: false, translation: "Благодарю, " },
    { source: "hello.", keep: false, translation: "привет." },
  ];
  assert.equal(renderTranslation(result(parts), "Спасибо, hello.", "ru", ["ru", "en"]), null);
  const mixed = "Спасибо, я всё понял. Thank you.";
  assert.equal(renderTranslation(result([{ source: mixed, keep: false, translation: "Спасибо." }]), mixed, "ru", ["ru", "en"]), null);
  const brand = "Да, я пользуюсь OpenAI.";
  assert.equal(renderTranslation(result([{ source: brand, keep: false, translation: "Я пользуюсь ОпенАИ." }]), brand, "ru", ["ru"]), null);
  assert.equal(renderTranslation(result([{ source: russian, keep: false, translation: "Спасибо." }]), russian, "ru", []), null);
});

test("model cannot change punctuation or numbers in isolated source parts", () => {
  const question = [{ source: "Вы согласны", keep: true, translation: "" }, { source: "?", keep: false, translation: "!" }];
  assert.equal(renderTranslation(result(question), "Вы согласны?", "ru", ["ru"]), "Вы согласны?");
  const price = [{ source: "Цена ", keep: true, translation: "" }, { source: "100", keep: false, translation: "1000" }, { source: " евро.", keep: true, translation: "" }];
  assert.equal(renderTranslation(result(price), "Цена 100 евро.", "ru", ["ru"]), "Цена 100 евро.");
});

test("source changes and foreign fragments presented as target-language text are rejected", () => {
  assert.equal(renderTranslation(result([{ source: "Hello", keep: false, translation: "Привет" }]), "Hello world", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello world", keep: true, translation: "" }]), "Hello world", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello world", keep: false, translation: "Hello world" }]), "Hello world", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Bonjour.", keep: false, translation: "bonjour." }]), "Bonjour.", "en", ["fr"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello world", keep: false, translation: "Привет world" }]), "Hello world", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Где farmácia?", keep: true, translation: "" }]), "Где farmácia?", "ru", ["ru", "pt"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello world", keep: false, translation: "" }]), "Hello world", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "apart", keep: false, translation: "порознь" }]), "a part", "ru", ["en"]), null);
});

test("Latin names and foreign words are rejected when Russian output would not be verifiable", () => {
  const namedParts = [
    { source: "John", keep: true, translation: "" },
    { source: " lives here.", keep: false, translation: " живёт здесь." },
  ];
  assert.equal(renderTranslation(result(namedParts), "John lives here.", "ru", ["en"]), null);
  const brand = [{ source: "I use OpenAI.", keep: false, translation: "Я использую OpenAI." }];
  assert.equal(renderTranslation(result(brand), "I use OpenAI.", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello", keep: true, translation: "" }]), "Hello", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Where?", keep: true, translation: "" }]), "Where?", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Please.", keep: true, translation: "" }]), "Please.", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "John lives here.", keep: false, translation: "Джон живёт здесь." }]), "John lives here.", "ru", ["en"]), "Джон живёт здесь.");
});

test("empty, truncated and ambiguous output cannot silently become a translation", () => {
  const partial = result([{ source: "Hello", keep: false, translation: "Привет" }]);
  partial.status = "incomplete";
  assert.equal(renderTranslation(partial, "Hello", "ru", ["en"]), null);
  assert.equal(renderTranslation({ status: "completed", output: [] }, "Hello", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello", keep: false, translation: "Привет" }, { source: "!", keep: false, translation: "!" }]), "Hello", "ru", ["en"]), null);
});

class Socket {
  constructor(url, protocols) { this.url = url; this.protocols = protocols; this.listeners = {}; this.readyState = 0; this.sent = []; Socket.latest = this; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, event = {}) { for (const fn of this.listeners[name] || []) fn(event); }
  open() { this.readyState = 1; this.emit("open"); }
  send(value) { this.sent.push(JSON.parse(value)); }
  event(value) { this.emit("message", { data: JSON.stringify(value) }); }
  close() { this.readyState = 3; this.emit("close"); }
}
test("direct OpenAI responses are matched to their request when results arrive out of order", async () => {
  const translator = new RealtimeTextTranslator({ WebSocketClass: Socket });
  const connecting = translator.connect("temporary-test");
  Socket.latest.open();
  Socket.latest.event({ type: "session.created" });
  await connecting;
  const a = translator.translate("Hello.", "ru", ["en"]);
  const b = translator.translate("Thanks.", "ru", ["en"]);
  assert.equal(Socket.latest.url, "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini");
  assert.equal(Socket.latest.sent[0].response.conversation, "none");
  assert.equal(Socket.latest.sent[0].response.metadata.request_id, "1");
  const responseB = result([{ source: "Thanks.", keep: false, translation: "Спасибо." }]);
  const responseA = result([{ source: "Hello.", keep: false, translation: "Привет." }]);
  responseB.metadata = { request_id: "2" };
  responseA.metadata = { request_id: "1" };
  Socket.latest.event({ type: "response.done", response: responseB });
  Socket.latest.event({ type: "response.done", response: responseA });
  assert.deepEqual(await Promise.all([a, b]), ["Привет.", "Спасибо."]);
  translator.close();
});

test("closing the text connection rejects pending translations", async () => {
  const translator = new RealtimeTextTranslator({ WebSocketClass: Socket });
  const connecting = translator.connect("temporary-test");
  Socket.latest.open();
  Socket.latest.event({ type: "session.created" });
  await connecting;
  const pending = translator.translate("Hello.", "ru", ["en"]);
  const rejected = assert.rejects(pending, /translation_closed/);
  translator.close();
  await rejected;
});

test("malformed responses reject pending translations without leaving a stuck promise", async () => {
  const translator = new RealtimeTextTranslator({ WebSocketClass: Socket });
  const connecting = translator.connect("temporary-test");
  Socket.latest.open();
  Socket.latest.event({ type: "session.created" });
  await connecting;
  const pending = translator.translate("Hello.", "ru", ["en"]);
  const rejected = assert.rejects(pending, /translation_invalid/);
  Socket.latest.event({ type: "response.done", response: { status: "completed", metadata: { request_id: "1" }, output: [null] } });
  await rejected;
  assert.equal(translator.pending.size, 0);
  translator.close();
});

test("a translation timeout rejects only that request and leaves other translations running", async () => {
  const timers = new Map();
  let next = 0, failures = 0;
  const clock = {
    setTimeout(fn, ms) { const id = ++next; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const translator = new RealtimeTextTranslator({ WebSocketClass: Socket, clock, onFailure: () => { failures++; } });
  const connecting = translator.connect("temporary-test");
  Socket.latest.open();
  Socket.latest.event({ type: "session.created" });
  await connecting;
  const first = assert.rejects(translator.translate("Hello.", "ru", ["en"]), /translation_timeout/);
  const second = translator.translate("Thanks.", "ru", ["en"]);
  const [timeoutId, timeout] = [...timers.entries()].find(([, timer]) => timer.ms === 20000);
  timers.delete(timeoutId);
  timeout.fn();
  Socket.latest.event({ type: "error", error: { code: "late_error", event_id: "translation-1" } });
  const response = result([{ source: "Thanks.", keep: false, translation: "Спасибо." }]);
  response.metadata = { request_id: "2" };
  Socket.latest.event({ type: "response.done", response });
  await first;
  assert.equal(await second, "Спасибо.");
  assert.equal(failures, 0);
  assert.equal(Socket.latest.readyState, 1);
  assert.equal(timers.size, 0);
  translator.close();
});

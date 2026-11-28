import test from "node:test";
import assert from "node:assert/strict";
import { RealtimeTextTranslator, renderTranslation, renderTranslationDetails } from "../web/translator.js";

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

test("a split Portuguese turn preserves its Portuguese parts", () => {
  const parts = [
    { source: "Bom dia. ", source_language: "pt", keep: false, translation: "Olá." },
    { source: "Obrigado.", source_language: "pt", keep: true, translation: "" },
  ];
  assert.equal(renderTranslation(result(parts), "Bom dia. Obrigado.", "pt", ["pt"]), "Bom dia. Obrigado.");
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

test("a detected target-language fragment is copied instead of being paraphrased", () => {
  const russian = "Спасибо, я всё понял.";
  assert.equal(renderTranslation(result([{ source: russian, keep: false, translation: "Спасибо." }]), russian, "ru", ["ru"]), russian);
  assert.equal(renderTranslation(result([{ source: russian, keep: false, translation: russian }]), russian, "ru", ["ru"]), russian);
  assert.equal(renderTranslation(result([{ source: "Thank you.", keep: false, translation: "Thanks." }]), "Thank you.", "en", ["en"]), "Thank you.");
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

test("recognizable product names may remain verbatim without accepting ordinary foreign words", () => {
  const namedParts = [
    { source: "John", keep: true, translation: "" },
    { source: " lives here.", keep: false, translation: " живёт здесь." },
  ];
  assert.equal(renderTranslation(result(namedParts), "John lives here.", "ru", ["en"]), null);
  const brand = [{ source: "I use OpenAI.", keep: false, translation: "Я использую OpenAI." }];
  assert.equal(renderTranslation(result(brand), "I use OpenAI.", "ru", ["en"]), "Я использую OpenAI.");
  assert.equal(renderTranslation(result([{ source: "I use GPT.", source_language: "en", keep: false, translation: "Я использую GPT." }]), "I use GPT.", "ru", ["en"]), "Я использую GPT.");
  assert.equal(renderTranslation(result([{ source: "I use Wi-Fi.", source_language: "en", keep: false, translation: "Я использую Wi-Fi." }]), "I use Wi-Fi.", "ru", ["en"]), "Я использую Wi-Fi.");
  assert.equal(renderTranslation(result([{ source: "OpenAI", source_language: "und", keep: true, translation: "" }, { source: " works.", source_language: "en", keep: false, translation: "работает." }]), "OpenAI works.", "ru", ["en"]), "OpenAI работает.");
  assert.equal(renderTranslation(result([{ source: "Где EXIT?", source_language: "ru", keep: false, translation: "Где выход?" }]), "Где EXIT?", "ru", ["ru"]), null);
  assert.equal(renderTranslation(result([{ source: "Где EXIT?", source_language: "ru", keep: true, translation: "" }]), "Где EXIT?", "ru", ["ru"]), null);
  assert.equal(renderTranslation(result([{ source: "I use OpenAI.", source_language: "en", keep: false, translation: "Я использую Google." }]), "I use OpenAI.", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello", keep: true, translation: "" }]), "Hello", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Where?", keep: true, translation: "" }]), "Where?", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Please.", keep: true, translation: "" }]), "Please.", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "John lives here.", keep: false, translation: "Джон живёт здесь." }]), "John lives here.", "ru", ["en"]), "Джон живёт здесь.");
});

test("conflicting Cyrillic language hints never allow target-language text to be paraphrased", () => {
  const source = "Спасибо.";
  assert.equal(renderTranslation(result([{ source, source_language: "ru", keep: false, translation: "Благодарю." }]), source, "ru", ["uk"]), null);
  assert.equal(renderTranslation(result([{ source, source_language: "ru", keep: true, translation: "" }]), source, "ru", ["uk"]), null);
});

test("foreign script left in an English translation is not accepted as complete", () => {
  const source = "Да, это важно.";
  const mixed = [{ source, source_language: "ru", keep: false, translation: "Yes, это важно." }];
  assert.equal(renderTranslation(result(mixed), source, "en", ["ru"]), null);
  assert.equal(renderTranslation(result([{ source, source_language: "ru", keep: false, translation: "Yes, this matters." }]), source, "en", ["ru"]), "Yes, this matters.");
});

test("a declared foreign phrase is not accepted unchanged just because the target was also detected", () => {
  const source = "Muito obrigado.";
  const parts = [{ source, source_language: "pt", keep: false, translation: source }];
  assert.equal(renderTranslation(result(parts), source, "en", ["pt", "en"]), null);
});

test("an explicitly identified shared single word can remain unchanged", () => {
  const source = "Hotel.";
  const shared = [{ source, source_language: "en", keep: false, translation: "Hotel.", identical_in_target: true }];
  assert.equal(renderTranslation(result(shared), source, "pt", ["en"]), source);
  shared[0].keep = true;
  assert.equal(renderTranslation(result(shared), source, "pt", ["en"]), source);
  assert.equal(renderTranslation(result([{ source: "Bonjour.", source_language: "fr", keep: false, translation: "Bonjour" }]), "Bonjour.", "en", ["fr"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello world", source_language: "en", keep: false, translation: "Hello world", identical_in_target: true }]), "Hello world", "pt", ["en"]), null);
});

test("a declared Ukrainian fragment can be translated to Russian without a transcription hint", () => {
  const parts = [{ source: "Дякую.", source_language: "uk", keep: false, translation: "Спасибо." }];
  assert.equal(renderTranslation(result(parts), "Дякую.", "ru", []), "Спасибо.");
});

test("target-language spans remain unchanged even in a multilingual turn", () => {
  const parts = [
    { source: "Thank you. ", source_language: "en", keep: false, translation: "Thanks." },
    { source: "Да.", source_language: "ru", keep: false, translation: "Yes." },
  ];
  assert.equal(renderTranslation(result(parts), "Thank you. Да.", "en", ["en", "ru"]), "Thank you. Yes.");
});

test("an unsplit mixed phrase requires a safer source split", () => {
  const source = "I think, да, это верно.";
  const translated = [{ source, source_language: "en", keep: false, translation: "Я думаю, да, это верно." }];
  assert.equal(renderTranslation(result(translated), source, "ru", ["ru", "en"]), null);
  translated[0].translation = "Я думаю, что это правда.";
  assert.equal(renderTranslation(result(translated), source, "ru", ["ru", "en"]), null);
  translated[0].translation = "да, это верно.";
  assert.equal(renderTranslation(result(translated), source, "ru", ["ru", "en"]), null);
  translated[0].translation = "I think, да, это верно.";
  assert.equal(renderTranslation(result(translated), source, "ru", ["ru", "en"]), null);
  assert.equal(renderTranslation(result([{ source: "Well, да.", source_language: "en", keep: false, translation: "Тогда." }]), "Well, да.", "ru", ["ru", "en"]), null);
  assert.equal(renderTranslation(result([{ source: "Да, do not send the money.", source_language: "en", keep: false, translation: "Да, да." }]), "Да, do not send the money.", "ru", ["ru", "en"]), null);
});

test("a lexical source cannot translate to punctuation alone or be split within a word", () => {
  assert.equal(renderTranslation(result([{ source: "Do not send money.", source_language: "en", keep: false, translation: "!" }]), "Do not send money.", "ru", ["en"]), null);
  const parts = [{ source: "now", source_language: "en", keep: false, translation: "сейчас" }, { source: "here", source_language: "en", keep: false, translation: "здесь" }];
  assert.equal(renderTranslation(result(parts), "nowhere", "ru", ["en"]), null);
});

test("clear changes to standalone numbers are marked without treating ambiguous formatting as wrong", () => {
  function details(source, translation) {
    return renderTranslationDetails(result([{ source, source_language: "en", keep: false, translation }]), source, "ru", ["en"]);
  }
  assert.equal(details("The price is 200 euros.", "Цена — 2 евро.").numberMismatch, true);
  assert.equal(details("The temperature is −5 degrees.", "Температура 5 градусов.").numberMismatch, true);
  assert.equal(details("The temperature is −5 degrees.", "Температура минус 5 градусов.").numberMismatch, undefined);
  assert.equal(details("The temperature is − 5 degrees.", "Температура −5 градусов.").numberMismatch, undefined);
  assert.equal(details("The temperature is −5 degrees.", "Температура минус 5 градусов.").numbersMatched, true);
  assert.equal(details("The price is ٢٠٠ euros.", "Цена — 200 евро.").numberMismatch, undefined);
  assert.equal(details("Buy 3 apples and 2 pears.", "Купи 2 груши и 3 яблока.").numberMismatch, undefined);
  assert.equal(details("The price is 200 euros.", "Цена — двести евро.").numberMismatch, undefined);
  assert.equal(details("The price is 200 euros.", "Цена — двести евро.").numbersMatched, undefined);
  assert.equal(details("The price is 1,250.50 euros.", "Цена — 1 250,50 евро.").numberMismatch, undefined);
  assert.equal(details("The device is GPT-4.", "Это версия устройства.").numberMismatch, undefined);
});

test("a translated piece can retain a needed leading separator", () => {
  const parts = [{ source: "Привет,", source_language: "ru", keep: true, translation: "" }, { source: "hello", source_language: "en", keep: false, translation: " здравствуй" }];
  assert.equal(renderTranslation(result(parts), "Привет,hello", "ru", ["ru", "en"]), "Привет, здравствуй");
});

test("a declared target-language piece can be kept when the turn-level language hint misses it", () => {
  const parts = [
    { source: "Obrigado, ", source_language: "pt", keep: false, translation: "Thank you," },
    { source: "I agree.", source_language: "en", keep: true, translation: "" },
  ];
  assert.equal(renderTranslation(result(parts), "Obrigado, I agree.", "en", ["pt"]), "Thank you, I agree.");
});

test("source language is the majority of original letters, not the translation language", () => {
  const parts = [
    { source: "Hello there. ", source_language: "en", keep: false, translation: "Привет." },
    { source: "Да.", source_language: "ru", keep: true, translation: "" },
  ];
  assert.deepEqual(renderTranslationDetails(result(parts), "Hello there. Да.", "ru", ["en", "ru"]), { text: "Привет. Да.", sourceLanguage: "en" });
  const tied = [
    { source: "Hi ", source_language: "en", keep: false, translation: "Привет" },
    { source: "да", source_language: "ru", keep: true, translation: "" },
  ];
  assert.deepEqual(renderTranslationDetails(result(tied), "Hi да", "ru", ["en", "ru"]), { text: "Привет да", sourceLanguage: null });
});

test("unknown language stays neutral unless a single transcription hint is available", () => {
  const parts = [{ source: "Hello.", source_language: "und", keep: false, translation: "Привет." }];
  assert.equal(renderTranslationDetails(result(parts), "Hello.", "ru", []).sourceLanguage, null);
  assert.equal(renderTranslationDetails(result(parts), "Hello.", "ru", ["en"]).sourceLanguage, "en");
  assert.equal(renderTranslationDetails(result(parts), "Hello.", "ru", ["en", "pt"]).sourceLanguage, null);
  assert.equal(renderTranslationDetails(result([{ source: "123!", source_language: "und", keep: true, translation: "" }]), "123!", "ru", ["en"]).sourceLanguage, null);
});

test("empty, truncated and ambiguous output cannot silently become a translation", () => {
  const partial = result([{ source: "Hello", keep: false, translation: "Привет" }]);
  partial.status = "incomplete";
  assert.equal(renderTranslation(partial, "Hello", "ru", ["en"]), null);
  assert.equal(renderTranslation({ status: "completed", output: [] }, "Hello", "ru", ["en"]), null);
  assert.equal(renderTranslation(result([{ source: "Hello", keep: false, translation: "Привет" }, { source: "!", keep: false, translation: "!" }]), "Hello", "ru", ["en"]), null);
});

test("harmless typography in source pieces is matched against the untouched original", () => {
  const original = "That's  a café.";
  const parts = [{ source: "That’s a cafe\u0301.", source_language: "en", keep: false, translation: "Это кафе." }];
  assert.equal(renderTranslation(result(parts), original, "ru", ["en"]), "Это кафе.");
  const kept = [{ source: "That’s a cafe\u0301.", source_language: "en", keep: true, translation: "" }];
  assert.equal(renderTranslation(result(kept), original, "en", ["en"]), original);
  assert.equal(renderTranslation(result([{ source: "apart", source_language: "en", keep: false, translation: "порознь" }]), "a part", "ru", ["en"]), null);
});

test("a completed function call can coexist with harmless explanatory text, but not a refusal", () => {
  const response = functionResult([{ source: "Hello.", source_language: "en", keep: false, translation: "Привет." }]);
  response.output.unshift({ type: "message", content: [{ type: "output_text", text: "Here is the translation." }] });
  assert.equal(renderTranslation(response, "Hello.", "ru", ["en"]), "Привет.");
  response.output[0].content.push({ type: "refusal", refusal: "No." });
  assert.equal(renderTranslation(response, "Hello.", "ru", ["en"]), null);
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
  assert.deepEqual(await Promise.all([a, b]), [
    { text: "Привет.", sourceLanguage: "en" },
    { text: "Спасибо.", sourceLanguage: "en" },
  ]);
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
  assert.deepEqual(await second, { text: "Спасибо.", sourceLanguage: "en" });
  assert.equal(failures, 0);
  assert.equal(Socket.latest.readyState, 1);
  assert.equal(timers.size, 0);
  translator.close();
});

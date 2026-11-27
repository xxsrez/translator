import { TranslationSession } from "./session.js";

const app = document.querySelector(".app");
const target = document.getElementById("target-language");
const targetDisplay = document.getElementById("target-display");
const settings = document.getElementById("settings");
const original = document.getElementById("original");
const translated = document.getElementById("translated-stream");
const source = document.getElementById("source-stream");
const jumpLatest = document.getElementById("jump-latest");
const statusTitle = document.getElementById("status-title");
const statusDescription = document.getElementById("status-description");
const translationLabel = document.getElementById("translation-label");
const primary = document.getElementById("primary-action");
const primaryLabel = document.getElementById("primary-label");
const primaryIcon = document.getElementById("primary-icon");
const hint = document.getElementById("action-hint");
const notice = document.getElementById("notice");
const MAX_TEXT_PER_SESSION = 100000;
const MAX_WAITING_TRANSLATIONS = 64;
const MAX_ACTIVE_TRANSLATIONS = 3;
let current = null;
let wakeLock = null;
let activeTranslations = 0;
const translationQueue = [];

function showNotice(text) {
  notice.textContent = text;
  notice.hidden = !text;
}

function setButton(label, stop) {
  primaryLabel.textContent = label;
  primaryIcon.innerHTML = stop
    ? '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"></rect>'
    : '<path d="m9 6 9 6-9 6V6Z" fill="currentColor"></path>';
}

function addMarker(container, text) {
  const marker = document.createElement("p");
  marker.className = "gap-note";
  marker.textContent = text;
  container.appendChild(marker);
}

function announceSession(container, kind) {
  if (!current || current.announced[kind]) return;
  current.announced[kind] = true;
  if (current.previous[kind]) addMarker(container, `Новый сеанс · ${current.languageLabel}`);
}

function atBottom(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 40;
}

function updateJump() {
  jumpLatest.hidden = atBottom(translated) || !translated.querySelector(".message, .gap-note");
}

function markGap(text) {
  if (!current) return;
  const followTranslation = atBottom(translated);
  const followSource = atBottom(source);
  announceSession(translated, "translation");
  announceSession(source, "source");
  addMarker(translated, text);
  addMarker(source, text);
  if (followTranslation) translated.scrollTop = translated.scrollHeight;
  if (followSource) source.scrollTop = source.scrollHeight;
  updateJump();
}

function setEmptyMessage(text) {
  const empty = document.getElementById("translated-empty");
  if (empty) empty.textContent = text;
}

function updateSlot(node, text, className, container) {
  const follow = atBottom(container);
  node.className = className;
  node.textContent = text;
  if (follow) container.scrollTop = container.scrollHeight;
  if (container === translated) updateJump();
}

function translationFailed(job) {
  updateSlot(job.slot.target, `Не переведено: ${job.text}`, "gap-note untranslated", translated);
}

async function translate(job) {
  try {
    let text;
    try {
      text = await job.record.translator.translate(job.text, job.language, job.languages);
    } catch (error) {
      if (error?.message !== "translation_invalid") throw error;
      text = await job.record.translator.translate(job.text, job.language, job.languages, true);
    }
    updateSlot(job.slot.target, text, "message", translated);
  } catch {
    translationFailed(job);
  }
}

function closeWhenDone(record) {
  if (!record?.closing || record.pendingJobs !== 0) return;
  if (record.closeTimer) clearTimeout(record.closeTimer);
  record.closeTimer = null;
  record.translator?.close();
  if (record === current && session.state === "stopped") {
    statusTitle.textContent = "Перевод остановлен";
    primary.disabled = false;
  }
}

function cancelTranslations(record) {
  if (!record) return;
  for (let i = translationQueue.length - 1; i >= 0; i--) {
    if (translationQueue[i].record !== record) continue;
    const [job] = translationQueue.splice(i, 1);
    translationFailed(job);
    record.pendingJobs--;
  }
  record.translator?.close();
  closeWhenDone(record);
}

function finishTranslations(record, cancel) {
  if (!record) return;
  record.closing = true;
  if (cancel) cancelTranslations(record);
  else if (record.pendingJobs) record.closeTimer = setTimeout(() => cancelTranslations(record), 10000);
  closeWhenDone(record);
}

function drainTranslations() {
  while (activeTranslations < MAX_ACTIVE_TRANSLATIONS && translationQueue.length) {
    const job = translationQueue.shift();
    activeTranslations++;
    void translate(job).finally(() => {
      activeTranslations--;
      job.record.pendingJobs--;
      closeWhenDone(job.record);
      drainTranslations();
    });
  }
}

function enqueueTranslation(job) {
  if (translationQueue.length >= MAX_WAITING_TRANSLATIONS) { translationFailed(job); return; }
  job.record.pendingJobs++;
  translationQueue.push(job);
  drainTranslations();
}

function onSegment(event) {
  if (!current || !event?.id) return;
  if (event.type === "start") {
    if (current.slots.has(event.id)) return;
    const followTranslation = atBottom(translated);
    const followSource = atBottom(source);
    document.getElementById("translated-empty")?.remove();
    document.getElementById("source-empty")?.remove();
    announceSession(translated, "translation");
    announceSession(source, "source");
    const output = document.createElement("p");
    output.className = "message pending-message";
    output.lang = current.language;
    output.textContent = "Распознаю…";
    const input = document.createElement("p");
    input.className = "source-message pending-message";
    input.textContent = "Распознаю…";
    translated.appendChild(output);
    source.appendChild(input);
    current.slots.set(event.id, { target: output, source: input });
    if (followTranslation) translated.scrollTop = translated.scrollHeight;
    if (followSource) source.scrollTop = source.scrollHeight;
    updateJump();
    return;
  }
  const slot = current.slots.get(event.id);
  if (!slot) return;
  current.slots.delete(event.id);
  if (event.type === "failed") {
    updateSlot(slot.target, "Не удалось распознать фрагмент речи.", "gap-note", translated);
    updateSlot(slot.source, "Не удалось распознать фрагмент речи.", "gap-note", source);
    return;
  }
  if (event.type !== "complete") return;
  if (!event.transcript.trim()) { slot.target.remove(); slot.source.remove(); updateJump(); return; }
  current.received = true;
  current.textLength += event.transcript.length;
  updateSlot(slot.source, event.transcript, "source-message", source);
  updateSlot(slot.target, "Перевожу…", "message pending-message", translated);
  translationLabel.textContent = "Текущий сеанс";
  enqueueTranslation({ record: current, slot, text: event.transcript, language: current.language, languages: event.languages });
  if (current.textLength > MAX_TEXT_PER_SESSION) session.stop("text_limit");
}

async function requestWakeLock() {
  if (!navigator.wakeLock?.request) return;
  const generation = session.generation;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (session.state !== "active" || session.generation !== generation) await lock.release();
    else wakeLock = lock;
  } catch { /* Keeping the screen awake is optional. */ }
}

function releaseWakeLock() {
  const lock = wakeLock;
  wakeLock = null;
  if (lock) void lock.release().catch(() => {});
}

function errorText(reason) {
  if (reason.startsWith("session:")) return reason.slice("session:".length);
  return {
    permission: "Доступ к микрофону не разрешён. Проверьте разрешения сайта в браузере и попробуйте снова.",
    microphone: "Микрофон недоступен. Проверьте устройство и разрешения браузера.",
    microphone_ended: "Микрофон перестал работать. Часть речи могла быть пропущена.",
    audio_interrupted: "Запись была прервана системой. Часть речи могла быть пропущена.",
    unsupported: "Этот браузер не поддерживает необходимый доступ к микрофону или потоковую запись.",
    timeout: "Подключение заняло слишком много времени. Попробуйте снова.",
    connection: "Соединение прервано. Часть речи могла быть пропущена.",
    offline: "Нет соединения с сетью. Часть речи могла быть пропущена.",
    order: "Не удалось сохранить порядок распознанной речи. Часть фраз могла быть пропущена.",
    translation_connection: "Соединение с переводчиком прервано. Часть речи могла остаться без перевода.",
    service: "Сервис распознавания сообщил об ошибке. Попробуйте начать новый сеанс.",
  }[reason] || "Не удалось начать перевод. Попробуйте снова.";
}

function onState(state, reason, detail = {}) {
  app.dataset.state = state;
  if (state !== "active") app.dataset.microphoneMuted = "false";
  const busy = ["requesting", "connecting", "active", "finishing"].includes(state);
  target.disabled = busy;
  primary.disabled = state === "finishing";
  setButton(busy ? "Остановить" : current?.received ? "Начать новый сеанс" : "Начать перевод", busy);
  if (state === "requesting") {
    showNotice("");
    setEmptyMessage("Подключаем перевод…");
    statusTitle.textContent = "Запрашиваем микрофон";
    statusDescription.textContent = "Ожидаем разрешение браузера";
    hint.textContent = "Разрешите доступ, чтобы начать.";
    translationLabel.textContent = "Подключение";
  } else if (state === "connecting") {
    statusTitle.textContent = "Подключаем перевод";
    statusDescription.textContent = "Микрофон включён";
    hint.textContent = "Обычно подключение занимает несколько секунд.";
  } else if (state === "active") {
    current.translator = session.textTranslator;
    statusTitle.textContent = "Идёт перевод";
    statusDescription.textContent = "Микрофон включён";
    translationLabel.textContent = "Ожидаем речь";
    setEmptyMessage("Ждём речь собеседника…");
    hint.textContent = "Для ограничения расхода сеанс завершится через 20 минут.";
    void requestWakeLock();
  } else if (state === "finishing") {
    releaseWakeLock();
    statusTitle.textContent = "Завершаем перевод";
    statusDescription.textContent = "Микрофон выключен";
    hint.textContent = "Получаем оставшийся текст.";
  } else if (state === "stopped") {
    releaseWakeLock();
    statusTitle.textContent = "Перевод остановлен";
    statusDescription.textContent = "Микрофон выключен";
    translationLabel.textContent = current?.received ? "Сеанс завершён" : "Ожидает запуска";
    setEmptyMessage("Нажмите «Начать перевод» — текст появится здесь.");
    hint.textContent = "Текст останется на экране до закрытия страницы.";
    let stopMessage = "";
    if (reason === "hidden") stopMessage = "Страница ушла в фон: микрофон выключен. Для продолжения начните новый сеанс.";
    else if (reason === "limit") stopMessage = "Сеанс завершён через 20 минут. Для продолжения начните новый сеанс.";
    else if (reason === "text_limit") stopMessage = "Достигнут предел текста на экране. Для продолжения начните новый сеанс.";
    else if (reason === "microphone_muted") {
      markGap("Микрофон был приостановлен системой; часть речи могла быть пропущена.");
      stopMessage = "Микрофон был приостановлен системой. Для продолжения начните новый сеанс.";
    }
    if (detail.tailRisk || detail.tailIncomplete) {
      markGap("Последняя фраза могла остаться незавершённой.");
      stopMessage = [stopMessage, "Последняя фраза могла остаться незавершённой."].filter(Boolean).join(" ");
    }
    showNotice(stopMessage);
    if (current?.pendingJobs && reason !== "hidden") {
      statusTitle.textContent = "Завершаем перевод";
      primary.disabled = true;
    }
    finishTranslations(current, reason === "hidden");
  } else if (state === "error") {
    releaseWakeLock();
    statusTitle.textContent = "Перевод остановлен";
    statusDescription.textContent = "Микрофон выключен";
    translationLabel.textContent = "Нет соединения";
    setEmptyMessage("Нажмите «Начать перевод», чтобы попробовать снова.");
    hint.textContent = "Начните новый сеанс, когда будете готовы.";
    const message = errorText(reason);
    if (["connection", "offline", "microphone_ended", "audio_interrupted", "timeout", "service", "order", "translation_connection"].includes(reason)) markGap(message);
    showNotice(message);
    finishTranslations(current, true);
  }
}

const session = new TranslationSession({
  mediaDevices: navigator.mediaDevices,
  AudioContextClass: globalThis.AudioContext || globalThis.webkitAudioContext,
  AudioWorkletNodeClass: globalThis.AudioWorkletNode,
  WebSocketClass: globalThis.WebSocket,
  fetcher: globalThis.fetch.bind(globalThis),
  onState,
  onSegment,
  onNotice: reason => {
    if (reason === "microphone_muted") {
      app.dataset.microphoneMuted = "true";
      statusTitle.textContent = "Микрофон приостановлен";
      statusDescription.textContent = "Часть речи может быть пропущена";
      showNotice("Микрофон временно приостановлен системой. Часть речи может быть пропущена.");
    } else {
      app.dataset.microphoneMuted = "false";
      statusTitle.textContent = "Идёт перевод";
      statusDescription.textContent = "Микрофон включён";
      if (current) current.microphoneMuted = false;
      showNotice("");
    }
  },
});

primary.addEventListener("click", () => {
  settings.open = false;
  if (["requesting", "connecting", "active", "finishing"].includes(session.state)) {
    session.stop();
    return;
  }
  current = {
    language: target.value,
    languageLabel: target.selectedOptions[0].textContent,
    received: false,
    textLength: 0,
    translator: null,
    pendingJobs: 0,
    closing: false,
    closeTimer: null,
    slots: new Map(),
    announced: { translation: false, source: false },
    previous: {
      translation: !!translated.querySelector(".message, .gap-note"),
      source: !!source.querySelector(".source-message, .gap-note"),
    },
  };
  void session.start(target.value);
});
target.addEventListener("change", () => { targetDisplay.textContent = target.selectedOptions[0].textContent; });
original.addEventListener("toggle", () => { if (original.open) source.scrollTop = source.scrollHeight; });
translated.addEventListener("scroll", updateJump);
jumpLatest.addEventListener("click", () => {
  translated.scrollTop = translated.scrollHeight;
  updateJump();
});
function hidePage() {
  session.stop("hidden");
  if (current?.pendingJobs) finishTranslations(current, true);
}
document.addEventListener("visibilitychange", () => { if (document.hidden) hidePage(); });
globalThis.addEventListener("pagehide", hidePage);
globalThis.addEventListener("offline", () => session.interrupt("offline"));
target.disabled = false;
primary.disabled = false;

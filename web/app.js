import { TranslationSession } from "./session.js";

const app = document.querySelector(".app");
const target = document.getElementById("target-language");
const translated = document.getElementById("translated-stream");
const source = document.getElementById("source-stream");
const statusTitle = document.getElementById("status-title");
const statusDescription = document.getElementById("status-description");
const translationLabel = document.getElementById("translation-label");
const primary = document.getElementById("primary-action");
const primaryLabel = document.getElementById("primary-label");
const primaryIcon = document.getElementById("primary-icon");
const hint = document.getElementById("action-hint");
const notice = document.getElementById("notice");
const MAX_TEXT_PER_STREAM = 100000;
let current = null;
let wakeLock = null;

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

function markGap(text) {
  if (!current) return;
  announceSession(translated, "translation");
  announceSession(source, "source");
  addMarker(translated, text);
  addMarker(source, text);
  current.translation = null;
  current.source = null;
}

function atBottom(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 40;
}

function appendText(kind, delta) {
  if (!current || !delta) return;
  const container = kind === "translation" ? translated : source;
  const follow = atBottom(container);
  if (!current[kind]) {
    const empty = document.getElementById(kind === "translation" ? "translated-empty" : "source-empty");
    if (empty) empty.remove();
    announceSession(container, kind);
    const paragraph = document.createElement("p");
    paragraph.className = kind === "translation" ? "message" : "source-message";
    if (kind === "translation") paragraph.lang = current.language;
    const text = document.createTextNode("");
    paragraph.appendChild(text);
    container.appendChild(paragraph);
    current[kind] = text;
  }
  const textNode = current[kind];
  const remaining = MAX_TEXT_PER_STREAM - textNode.length;
  textNode.appendData(delta.slice(0, Math.max(0, remaining)));
  current.received = true;
  if (kind === "translation") translationLabel.textContent = "Текущий сеанс";
  if (follow) container.scrollTop = container.scrollHeight;
  if (delta.length > remaining) session.stop("text_limit");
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
    unsupported: "Этот браузер не поддерживает необходимый доступ к микрофону или WebRTC.",
    timeout: "Подключение заняло слишком много времени. Попробуйте снова.",
    connection: "Соединение прервано. Часть речи могла быть пропущена.",
    offline: "Нет соединения с сетью. Часть речи могла быть пропущена.",
    service: "Сервис перевода сообщил об ошибке. Попробуйте начать новый сеанс.",
  }[reason] || "Не удалось начать перевод. Попробуйте снова.";
}

function onState(state, reason, detail = {}) {
  app.dataset.state = state;
  const busy = ["requesting", "connecting", "active", "finishing"].includes(state);
  target.disabled = busy;
  primary.disabled = state === "finishing";
  setButton(busy ? "Остановить" : current?.received ? "Начать новый сеанс" : "Начать перевод", busy);
  if (state === "requesting") {
    showNotice("");
    statusTitle.textContent = "Запрашиваем микрофон";
    statusDescription.textContent = "Ожидаем разрешение браузера";
    hint.textContent = "Разрешите доступ, чтобы начать.";
    translationLabel.textContent = "Подключение";
  } else if (state === "connecting") {
    statusTitle.textContent = "Подключаем перевод";
    statusDescription.textContent = "Микрофон включён";
    hint.textContent = "Обычно подключение занимает несколько секунд.";
  } else if (state === "active") {
    statusTitle.textContent = "Идёт перевод";
    statusDescription.textContent = "Микрофон включён";
    translationLabel.textContent = "Ожидаем речь";
    hint.textContent = "Для ограничения расхода сеанс завершится через 20 минут.";
    if (globalThis.matchMedia?.("(max-width: 560px) and (max-height: 650px)").matches) {
      document.querySelector(".translation-card")?.scrollIntoView({ block: "start", behavior: "auto" });
    }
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
    hint.textContent = "Текст останется на экране до закрытия страницы.";
    if (reason === "hidden") showNotice("Страница ушла в фон: микрофон выключен. Для продолжения начните новый сеанс.");
    else if (reason === "limit") showNotice("Сеанс завершён через 20 минут. Для продолжения начните новый сеанс.");
    else if (reason === "text_limit") showNotice("Достигнут предел текста на экране. Для продолжения начните новый сеанс.");
    else if (reason === "session_closed") { markGap("Сервис завершил сеанс; часть речи могла быть пропущена."); showNotice("Сервис завершил сеанс. Для продолжения начните новый."); }
    else showNotice("");
    if (detail.tailRisk || detail.tailIncomplete) {
      markGap("Последняя фраза могла остаться незавершённой.");
      showNotice("Последняя фраза могла остаться незавершённой.");
    }
  } else if (state === "error") {
    releaseWakeLock();
    statusTitle.textContent = "Перевод остановлен";
    statusDescription.textContent = "Микрофон выключен";
    translationLabel.textContent = "Нет соединения";
    hint.textContent = "Начните новый сеанс, когда будете готовы.";
    const message = errorText(reason);
    if (["connection", "offline", "microphone_ended", "timeout", "service"].includes(reason)) markGap(message);
    showNotice(message);
  }
}

const session = new TranslationSession({
  mediaDevices: navigator.mediaDevices,
  PeerConnection: globalThis.RTCPeerConnection,
  fetcher: globalThis.fetch.bind(globalThis),
  onState,
  onText: appendText,
  onNotice: reason => {
    if (reason === "microphone_muted") {
      if (current && !current.microphoneMuted) {
        current.microphoneMuted = true;
        markGap("Микрофон был приостановлен системой; часть речи могла быть пропущена.");
      }
      showNotice("Микрофон временно приостановлен системой. Часть речи может быть пропущена.");
    } else {
      if (current) current.microphoneMuted = false;
      showNotice("");
    }
  },
});

primary.addEventListener("click", () => {
  if (["requesting", "connecting", "active", "finishing"].includes(session.state)) {
    session.stop();
    return;
  }
  current = {
    language: target.value,
    languageLabel: target.selectedOptions[0].textContent,
    received: false,
    translation: null,
    source: null,
    announced: { translation: false, source: false },
    previous: {
      translation: !!translated.querySelector(".message, .gap-note"),
      source: !!source.querySelector(".source-message, .gap-note"),
    },
  };
  void session.start(target.value);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) session.stop("hidden"); });
globalThis.addEventListener("pagehide", () => session.stop("hidden"));
globalThis.addEventListener("offline", () => session.interrupt("offline"));
target.disabled = false;
primary.disabled = false;

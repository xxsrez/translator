import { TranslationSession } from "./session.js";

const app = document.querySelector(".app");
const target = document.getElementById("target-language");
const targetDisplay = document.getElementById("target-display");
const settings = document.getElementById("settings");
const original = document.getElementById("original");
const translated = document.getElementById("translated-stream");
const source = document.getElementById("source-stream");
const jumpLatest = document.getElementById("jump-latest");
const sourceHint = document.getElementById("source-hint");
const sourceHintAction = document.getElementById("source-hint-action");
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
  const followTranslation = atBottom(translated);
  const followSource = atBottom(source);
  announceSession(translated, "translation");
  announceSession(source, "source");
  addMarker(translated, text);
  addMarker(source, text);
  current.translation = null;
  current.source = null;
  if (followTranslation) translated.scrollTop = translated.scrollHeight;
  if (followSource) source.scrollTop = source.scrollHeight;
  updateJump();
}

function atBottom(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 40;
}

function updateJump() {
  jumpLatest.hidden = atBottom(translated) || !translated.querySelector(".message, .gap-note");
}

function clearSourceHint() {
  if (current?.sourceHintTimer) clearTimeout(current.sourceHintTimer);
  if (current) current.sourceHintTimer = null;
  sourceHint.hidden = true;
}

function appendText(kind, delta) {
  if (!current || !delta) return;
  if (kind === "translation") {
    current.translationReceived = true;
    clearSourceHint();
  } else if (!current.translationReceived && !current.sourceHintTimer && sourceHint.hidden && session.state === "active") {
    const thisSession = current;
    current.sourceHintTimer = setTimeout(() => {
      thisSession.sourceHintTimer = null;
      if (current === thisSession && session.state === "active" && !thisSession.translationReceived) sourceHint.hidden = false;
    }, 3000);
  }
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
  if (kind === "translation") updateJump();
  if (delta.length > remaining) session.stop("text_limit");
}

function setEmptyMessage(text) {
  const empty = document.getElementById("translated-empty");
  if (empty) empty.textContent = text;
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
  if (state !== "active") {
    app.dataset.microphoneMuted = "false";
    clearSourceHint();
  }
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
    setEmptyMessage("Нажмите «Начать перевод», чтобы попробовать снова.");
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
      app.dataset.microphoneMuted = "true";
      statusTitle.textContent = "Микрофон приостановлен";
      statusDescription.textContent = "Часть речи может быть пропущена";
      if (current && !current.microphoneMuted) {
        current.microphoneMuted = true;
        markGap("Микрофон был приостановлен системой; часть речи могла быть пропущена.");
      }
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
  clearSourceHint();
  current = {
    language: target.value,
    languageLabel: target.selectedOptions[0].textContent,
    received: false,
    translationReceived: false,
    sourceHintTimer: null,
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
target.addEventListener("change", () => { targetDisplay.textContent = target.selectedOptions[0].textContent; });
original.addEventListener("toggle", () => { if (original.open) source.scrollTop = source.scrollHeight; });
sourceHintAction.addEventListener("click", () => {
  settings.open = true;
  original.open = true;
  source.scrollTop = source.scrollHeight;
});
translated.addEventListener("scroll", updateJump);
jumpLatest.addEventListener("click", () => {
  translated.scrollTop = translated.scrollHeight;
  updateJump();
});
document.addEventListener("visibilitychange", () => { if (document.hidden) session.stop("hidden"); });
globalThis.addEventListener("pagehide", () => session.stop("hidden"));
globalThis.addEventListener("offline", () => session.interrupt("offline"));
target.disabled = false;
primary.disabled = false;

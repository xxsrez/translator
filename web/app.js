import { TranslationSession } from "./session.js";
import { RealtimeTextTranslator } from "./translator.js";

const app = document.querySelector(".app");
const target = document.getElementById("target-language");
const second = document.getElementById("second-language");
const settings = document.getElementById("settings");
const original = document.getElementById("original");
const source = document.getElementById("source-stream");
const statusTitle = document.getElementById("status-title");
const statusDescription = document.getElementById("status-description");
const translationLabel = document.getElementById("translation-label");
const startupMessage = document.getElementById("startup-message");
const primary = document.getElementById("primary-action");
const primaryLabel = document.getElementById("primary-label");
const primaryIcon = document.getElementById("primary-icon");
const hint = document.getElementById("action-hint");
const notice = document.getElementById("notice");
const spokenLanguages = document.getElementById("spoken-languages");
const languageLegend = document.getElementById("language-legend");
const panes = [
  { stream: document.getElementById("translated-stream"), display: document.getElementById("target-display"), jump: document.getElementById("jump-latest"), nodes: new Map() },
  { section: document.getElementById("second-pane"), stream: document.getElementById("second-stream"), display: document.getElementById("second-display"), jump: document.getElementById("second-jump-latest"), nodes: new Map() },
];
const MAX_TEXT_PER_SESSION = 100000;
const MAX_ACTIVE_TRANSLATIONS = 3;
const segments = [];
const translationQueue = [];
const spokenColors = new Map();
const reservedHues = { en: 215, ru: 275, pt: 155 };
const additionalHues = [25, 48, 335, 190, 85, 5, 305, 115, 238, 63, 350, 180];
let additionalColorCount = 0;
let languageNames;
try { languageNames = new Intl.DisplayNames(["en"], { type: "language" }); } catch { /* Language codes remain readable. */ }
let activeTranslations = 0;
let current = null;
let historyRecord = null;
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

function atBottom(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 40;
}

function updateJump(pane) {
  pane.jump.hidden = atBottom(pane.stream) || !pane.stream.querySelector(".message, .gap-note");
}

function updateNode(node, text, className, container) {
  const follow = atBottom(container);
  node.className = className;
  node.textContent = text;
  if (follow) container.scrollTop = container.scrollHeight;
  const pane = panes.find(item => item.stream === container);
  if (pane) updateJump(pane);
}

function sourceName(code) {
  try { return languageNames?.of(code) || code.toUpperCase(); } catch { return code.toUpperCase(); }
}

function sourceHue(code) {
  if (spokenColors.has(code)) return spokenColors.get(code);
  const hue = Object.prototype.hasOwnProperty.call(reservedHues, code) ? reservedHues[code]
    : additionalColorCount < additionalHues.length ? additionalHues[additionalColorCount++]
    : (additionalHues[0] + 137.508 * additionalColorCount++) % 360;
  spokenColors.set(code, hue);
  const item = document.createElement("li");
  item.textContent = sourceName(code);
  item.style.setProperty("--spoken-hue", String(hue));
  languageLegend.appendChild(item);
  spokenLanguages.hidden = false;
  return hue;
}

function applySourceLanguage(node, segment, text) {
  const code = segment.sourceLanguage;
  if (!code) {
    node.style.removeProperty("--spoken-hue");
    node.removeAttribute("aria-label");
    return;
  }
  node.className += " spoken-language";
  node.style.setProperty("--spoken-hue", String(sourceHue(code)));
  const label = `Spoken language: ${sourceName(code)}`;
  node.setAttribute("aria-label", `${label}. ${text}`);
}

function segmentText(segment, language) {
  if (segment.state === "transcribing") return { text: "Transcribing…", className: "message pending-message" };
  if (segment.state === "failed") return { text: "Could not transcribe this part.", className: "gap-note" };
  const result = segment.outputs.get(language);
  if (!result) return { text: "Waiting for translation…", className: "message pending-message" };
  if (result.state === "pending") return { text: "Translating…", className: "message pending-message" };
  if (result.state === "failed") {
    const label = result.reason === "translation_invalid" ? "Could not verify translation"
      : result.reason === "translation_timeout" ? "Translation timed out" : "Translation unavailable";
    return { text: `${label}: ${segment.text}`, className: "gap-note untranslated" };
  }
  return { text: result.numberMismatch ? `Check numbers: ${result.text}` : result.text, className: result.numberMismatch ? "message number-warning" : "message", language };
}

function paintSegment(pane, segment) {
  const node = pane.nodes.get(segment);
  if (!node) return;
  const display = segmentText(segment, pane.language);
  node.lang = display.language || "en";
  updateNode(node, display.text, display.className, pane.stream);
  applySourceLanguage(node, segment.state === "complete" && !display.className.includes("pending-message") ? segment : {}, display.text);
}

function appendPaneSegment(pane, segment) {
  const follow = atBottom(pane.stream);
  const empty = pane.stream.querySelector(".empty-message");
  if (empty) empty.remove();
  const node = document.createElement("p");
  pane.nodes.set(segment, node);
  pane.stream.appendChild(node);
  paintSegment(pane, segment);
  if (follow) pane.stream.scrollTop = pane.stream.scrollHeight;
  updateJump(pane);
}

function renderPane(pane, language, label) {
  pane.language = language;
  pane.display.textContent = label;
  pane.stream.setAttribute("aria-label", `Translation in ${label}`);
  pane.stream.replaceChildren();
  pane.nodes.clear();
  if (!segments.length) {
    const empty = document.createElement("p");
    empty.className = "empty-message";
    empty.textContent = "Start translating to see the conversation here.";
    pane.stream.appendChild(empty);
  } else {
    for (const segment of segments) appendPaneSegment(pane, segment);
  }
  pane.stream.scrollTop = pane.stream.scrollHeight;
  updateJump(pane);
}

function visiblePanes() { return second.value ? panes : panes.slice(0, 1); }

function refreshLanguages() {
  if (second.value === target.value) second.value = "";
  for (const option of second.options) option.disabled = !!option.value && option.value === target.value;
  if (panes[0].language !== target.value) renderPane(panes[0], target.value, target.selectedOptions[0].textContent);
  panes[1].section.hidden = !second.value;
  if (second.value && panes[1].language !== second.value) renderPane(panes[1], second.value, second.selectedOptions[0].textContent);
  if (current && !historyRecord && ["stopped", "error"].includes(session.state)) void translateEarlierSpeech();
}

function paintResult(segment, language) {
  for (const pane of visiblePanes()) if (pane.language === language) paintSegment(pane, segment);
}

function reconcileSourceLanguage(segment) {
  const results = [...segment.outputs.values()];
  if (results.some(result => result.state === "pending")) return;
  const detected = [...new Set(results.filter(result => result.state === "done").map(result => result.sourceLanguage))];
  segment.sourceLanguage = detected.length === 1 ? detected[0] : null;
  updateNode(segment.sourceNode, segment.text, "source-message", source);
  applySourceLanguage(segment.sourceNode, segment, segment.text);
  for (const pane of visiblePanes()) paintSegment(pane, segment);
}

function translationFailed(job, reason = "translation_unavailable") {
  job.segment.outputs.set(job.language, { state: "failed", reason });
  paintResult(job.segment, job.language);
  reconcileSourceLanguage(job.segment);
}

async function translate(job) {
  try {
    let result;
    let retried = false;
    try {
      result = await job.record.translator.translate(job.segment.text, job.language, job.segment.languages);
    } catch (error) {
      if (error?.message !== "translation_invalid") throw error;
      retried = true;
      result = await job.record.translator.translate(job.segment.text, job.language, job.segment.languages, true);
    }
    if (result.numberMismatch && !retried) {
      // Keep the first result visible, clearly marked, while the one permitted retry runs.
      job.segment.outputs.set(job.language, { state: "done", ...result });
      paintResult(job.segment, job.language);
      try {
        const revised = await job.record.translator.translate(job.segment.text, job.language, job.segment.languages, true);
        // An inconclusive comparison cannot clear a warning raised by the first result.
        result = revised.numbersMatched ? revised : { ...revised, numberMismatch: true };
      } catch { /* Keep the marked result if the retry fails. */ }
    }
    job.segment.outputs.set(job.language, { state: "done", ...result });
    paintResult(job.segment, job.language);
    reconcileSourceLanguage(job.segment);
  } catch (error) {
    translationFailed(job, error?.message);
  }
}

function releaseWakeLock() {
  const lock = wakeLock;
  wakeLock = null;
  if (lock) void lock.release().catch(() => {});
}

function showPaused(record) {
  if (record !== current) return;
  app.dataset.state = record.error ? "error" : "stopped";
  statusTitle.textContent = record.error ? "Translation paused" : "Paused";
  statusDescription.textContent = "Microphone off";
  translationLabel.textContent = "Paused";
  hint.textContent = "The conversation stays on this page until you reload or close it.";
  setButton(segments.length ? "Resume translation" : "Start translating", false);
  primary.disabled = false;
  target.disabled = false;
  second.disabled = false;
  releaseWakeLock();
}

function closeWhenDone(record) {
  if (!record?.closing || record.pendingJobs !== 0) return;
  record.translator?.close();
  record.translator = null;
  if (record.historyOnly) {
    if (record === historyRecord) { historyRecord = null; showPaused(current); }
  } else showPaused(record);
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

function finishTranslations(record, cancel = false) {
  if (!record) return;
  record.closing = true;
  if (cancel) cancelTranslations(record);
  closeWhenDone(record);
}

function drainTranslations() {
  while (activeTranslations < MAX_ACTIVE_TRANSLATIONS && translationQueue.length) {
    // New speech takes priority over translations of earlier history in a newly selected language.
    const index = translationQueue.findIndex(job => !job.backfill);
    const [job] = translationQueue.splice(index < 0 ? 0 : index, 1);
    activeTranslations++;
    void translate(job).finally(() => {
      activeTranslations--;
      job.record.pendingJobs--;
      closeWhenDone(job.record);
      drainTranslations();
    });
  }
}

function enqueueTranslation(record, segment, language, backfill = false) {
  if (!record.translator || segment.state !== "complete" || segment.outputs.has(language)) return;
  segment.outputs.set(language, { state: "pending" });
  paintResult(segment, language);
  record.pendingJobs++;
  translationQueue.push({ record, segment, language, backfill });
  drainTranslations();
}

async function translateEarlierSpeech() {
  const languages = [target.value, second.value].filter(Boolean);
  const missing = segments.flatMap(segment => segment.state === "complete"
    ? languages.filter(language => !segment.outputs.has(language)).map(language => ({ segment, language })) : []);
  if (!missing.length) return;
  const record = { historyOnly: true, translator: null, pendingJobs: 0, closing: false, controller: new AbortController() };
  historyRecord = record;
  app.dataset.state = "finishing";
  statusTitle.textContent = "Translating earlier speech";
  statusDescription.textContent = "Microphone off";
  setButton("Translating…", false);
  primary.disabled = true;
  target.disabled = true;
  second.disabled = true;
  try {
    const response = await globalThis.fetch("/api/session", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: target.value }), signal: record.controller.signal,
    });
    if (!response.ok) throw new Error("history_session");
    const secret = await response.json();
    if (typeof secret?.translation_value !== "string" || !secret.translation_value) throw new Error("history_session");
    const translator = new RealtimeTextTranslator({
      WebSocketClass: globalThis.WebSocket,
      onFailure: () => {
        if (historyRecord !== record) return;
        showNotice("Could not translate all earlier speech. Untranslated parts are marked in the conversation.");
        cancelTranslations(record);
      },
    });
    record.translator = translator;
    await translator.connect(secret.translation_value);
    if (historyRecord !== record) { translator.close(); return; }
    for (const item of missing) enqueueTranslation(record, item.segment, item.language, true);
    record.closing = true;
    closeWhenDone(record);
  } catch {
    if (historyRecord !== record) return;
    for (const item of missing) {
      if (!item.segment.outputs.has(item.language)) translationFailed({ segment: item.segment, language: item.language });
    }
    showNotice("Could not translate earlier speech. Untranslated parts are marked in the conversation.");
    record.closing = true;
    closeWhenDone(record);
  }
}

function onSegment(event) {
  if (!current || !event?.id) return;
  if (event.type === "start") {
    if (current.slots.has(event.id)) return;
    const segment = { state: "transcribing", text: "", languages: [], outputs: new Map(), sourceNode: document.createElement("p") };
    segments.push(segment);
    current.slots.set(event.id, segment);
    document.getElementById("source-empty")?.remove();
    const followSource = atBottom(source);
    source.appendChild(segment.sourceNode);
    updateNode(segment.sourceNode, "Transcribing…", "source-message pending-message", source);
    if (followSource) source.scrollTop = source.scrollHeight;
    for (const pane of visiblePanes()) appendPaneSegment(pane, segment);
    return;
  }
  const segment = current.slots.get(event.id);
  if (!segment) return;
  current.slots.delete(event.id);
  if (event.type === "empty") {
    segment.sourceNode.remove();
    for (const pane of panes) { pane.nodes.get(segment)?.remove(); pane.nodes.delete(segment); updateJump(pane); }
    segments.splice(segments.indexOf(segment), 1);
    return;
  }
  if (event.type === "failed") {
    segment.state = "failed";
    updateNode(segment.sourceNode, "Could not transcribe this part.", "gap-note", source);
    for (const pane of visiblePanes()) paintSegment(pane, segment);
    return;
  }
  if (event.type !== "complete") return;
  segment.state = "complete";
  segment.text = event.transcript;
  segment.languages = event.languages || [];
  current.textLength += event.transcript.length;
  updateNode(segment.sourceNode, segment.text, "source-message", source);
  translationLabel.textContent = "Translating";
  for (const language of current.languages) enqueueTranslation(current, segment, language);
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

function errorText(reason) {
  if (reason.startsWith("session:")) return reason.slice("session:".length);
  return {
    permission: "Microphone access was denied. Check your browser permissions and try again.",
    microphone: "The microphone is unavailable. Check your device and browser permissions.",
    microphone_ended: "The microphone stopped. Some speech may be missing.",
    audio_interrupted: "The system interrupted the recording. Some speech may be missing.",
    unsupported: "This browser does not support the microphone or streaming audio features required.",
    timeout: "Connecting took too long. Try again.",
    connection: "The connection was interrupted. Some speech may be missing.",
    offline: "The network is unavailable. Some speech may be missing.",
    order: "The speech order could not be confirmed. Some speech may be missing.",
    translation_connection: "The connection to the translator was interrupted. Some speech may not have been translated.",
    service: "The transcription service reported an error. Try again.",
  }[reason] || "Could not start translation. Try again.";
}

function onState(state, reason, detail = {}) {
  app.dataset.state = state;
  if (state !== "active") app.dataset.microphoneMuted = "false";
  const busy = ["requesting", "connecting", "active", "finishing"].includes(state);
  target.disabled = busy;
  second.disabled = busy;
  primary.disabled = state === "finishing";
  if (state === "requesting") {
    showNotice("");
    setButton("Cancel", true);
    startupMessage.textContent = "Waiting for microphone permission…";
    statusTitle.textContent = "Requesting microphone";
    statusDescription.textContent = "Waiting for permission";
    hint.textContent = "Allow microphone access to continue.";
    translationLabel.textContent = "Connecting";
  } else if (state === "connecting") {
    setButton("Cancel", true);
    startupMessage.textContent = "Connecting translation…";
    statusTitle.textContent = "Connecting";
    statusDescription.textContent = "Please wait before speaking";
    hint.textContent = "Translation will start when the connection is ready.";
  } else if (state === "active") {
    current.translator = session.textTranslator;
    setButton("Pause", true);
    statusTitle.textContent = "Translating";
    statusDescription.textContent = "Microphone on";
    translationLabel.textContent = "Listening";
    hint.textContent = "For cost control, listening pauses after 20 minutes.";
    for (const segment of segments) {
      for (const language of current.languages) {
        if (segment.outputs.get(language)?.state === "failed") segment.outputs.delete(language);
        enqueueTranslation(current, segment, language, true);
      }
    }
    void requestWakeLock();
  } else if (state === "finishing") {
    setButton("Finishing…", true);
    statusTitle.textContent = "Finishing translation";
    statusDescription.textContent = "Microphone off";
    hint.textContent = "Processing speech captured before the pause.";
  } else if (state === "stopped" || state === "error") {
    if (current) current.error = state === "error";
    let message = state === "error" ? errorText(reason) : "";
    if (state === "stopped" && reason === "hidden") message = "The page went into the background; some speech may be missing.";
    else if (state === "stopped" && reason === "limit") message = "Listening paused after 20 minutes. Resume when you are ready.";
    else if (state === "stopped" && reason === "text_limit") message = "The current listening period reached its text limit. Resume when you are ready.";
    else if (state === "stopped" && reason === "microphone_muted") message = "The system paused the microphone; some speech may be missing.";
    else if (state === "stopped" && ["microphone_ended", "audio_interrupted"].includes(reason)) message = errorText(reason);
    if (detail.tailIncomplete) message = [message, "The end of the recording could not be fully processed."].filter(Boolean).join(" ");
    showNotice(message);
    if (current?.pendingJobs) {
      app.dataset.state = "finishing";
      statusTitle.textContent = "Finishing translation";
      statusDescription.textContent = "Microphone off";
      setButton("Finishing…", true);
      primary.disabled = true;
      target.disabled = true;
      second.disabled = true;
    }
    finishTranslations(current, reason === "hidden" || reason === "offline" || reason === "translation_connection");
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
      statusTitle.textContent = "Microphone interrupted";
      statusDescription.textContent = "Some speech may be missing";
      showNotice("The system interrupted the microphone. Some speech may be missing.");
    } else {
      app.dataset.microphoneMuted = "false";
      statusTitle.textContent = "Translating";
      statusDescription.textContent = "Microphone on";
      showNotice("");
    }
  },
});

primary.addEventListener("click", () => {
  settings.open = false;
  if (historyRecord) return;
  if (["requesting", "connecting", "active", "finishing"].includes(session.state)) {
    session.stop();
    return;
  }
  current = {
    languages: [target.value, second.value].filter(Boolean),
    textLength: 0,
    translator: null,
    pendingJobs: 0,
    closing: false,
    error: false,
    slots: new Map(),
  };
  void session.start(target.value);
});
document.addEventListener("click", event => {
  if (settings.open && !settings.contains(event.target)) settings.open = false;
});
target.addEventListener("change", refreshLanguages);
second.addEventListener("change", refreshLanguages);
original.addEventListener("toggle", () => { if (original.open) source.scrollTop = source.scrollHeight; });
for (const pane of panes) {
  pane.stream.addEventListener("scroll", () => updateJump(pane));
  pane.jump.addEventListener("click", () => { pane.stream.scrollTop = pane.stream.scrollHeight; updateJump(pane); });
}
function hidePage() {
  session.stop("hidden");
  if (current?.pendingJobs) finishTranslations(current, true);
  if (historyRecord) {
    const record = historyRecord;
    record.controller.abort();
    record.closing = true;
    cancelTranslations(record);
  }
  releaseWakeLock();
}
document.addEventListener("visibilitychange", () => { if (document.hidden) hidePage(); });
globalThis.addEventListener("pagehide", hidePage);
globalThis.addEventListener("offline", () => {
  session.interrupt("offline");
  if (current?.pendingJobs && ["stopped", "error"].includes(session.state)) {
    showNotice(errorText("offline"));
    finishTranslations(current, true);
  }
  if (historyRecord) {
    const record = historyRecord;
    showNotice(errorText("offline"));
    record.controller.abort();
    record.closing = true;
    cancelTranslations(record);
  }
});
refreshLanguages();
target.disabled = false;
second.disabled = false;
primary.disabled = false;

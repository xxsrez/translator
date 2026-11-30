import { RealtimeTextTranslator } from "./translator.js";

const REALTIME_URL = "wss://api.openai.com/v1/realtime?intent=transcription";
const CONNECT_TIMEOUT_MS = 30000;
const SESSION_LIMIT_MS = 20 * 60 * 1000;
const FINISH_TIMEOUT_MS = 60000;
const FORCE_COMMIT_MS = 8000;
const PCM_BYTES_PER_MS = 48;
const MAX_SEEN_EVENTS = 4096;
const AUDIO_HIGH_WATER_BYTES = 256 * 1024;
const AUDIO_DRAIN_INTERVAL_MS = 25;
const MAX_CAPTURE_BUFFER_BYTES = 24_000 * 2 * 30;
const CAPTURE_PACKET_BYTES = 24_000 * 2 / 5;
const TRANSCRIPTION_PROMPT = "An in-person multilingual conversation. Speakers may use Russian, Portuguese, English, Finnish or other languages, and can switch or mix languages within a sentence. The transcript preserves each spoken language.";

function sessionConfig() {
  return {
    type: "transcription",
    audio: { input: {
      format: { type: "audio/pcm", rate: 24000 },
      transcription: { model: "gpt-transcribe", prompt: TRANSCRIPTION_PROMPT },
      turn_detection: { type: "server_vad", threshold: 0.35, prefix_padding_ms: 300, silence_duration_ms: 700 },
    } },
  };
}

function toBase64(bytes) {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}

export class TranslationSession {
  constructor({ mediaDevices, AudioContextClass, AudioWorkletNodeClass, WebSocketClass, TextTranslatorClass = RealtimeTextTranslator, fetcher, onState, onSegment, onNotice, onTranslatorReady = () => {}, clock = globalThis }) {
    this.mediaDevices = mediaDevices;
    this.AudioContextClass = AudioContextClass;
    this.AudioWorkletNodeClass = AudioWorkletNodeClass;
    this.WebSocketClass = WebSocketClass;
    this.TextTranslatorClass = TextTranslatorClass;
    this.fetcher = fetcher;
    this.onState = onState;
    this.onSegment = onSegment;
    this.onNotice = onNotice;
    this.onTranslatorReady = onTranslatorReady;
    this.clock = clock;
    this.state = "idle";
    this.generation = 0;
    this.seenEvents = new Set();
  }

  setState(state, reason = "", detail = {}) {
    this.state = state;
    this.onState(state, reason, detail);
  }

  isCurrent(generation) { return this.generation === generation; }

  clearTimer(name) {
    if (this[name]) this.clock.clearTimeout(this[name]);
    this[name] = null;
  }

  clearResources() {
    if (this.controller) this.controller.abort();
    for (const timer of ["connectTimer", "sessionTimer", "finishTimer", "forceTimer", "drainTimer"]) this.clearTimer(timer);
    const stream = this.stream;
    this.stream = null;
    if (stream) stream.getTracks().forEach(track => track.stop());
    if (this.capture) {
      this.capture.port.onmessage = null;
      this.capture.disconnect();
      this.capture = null;
    }
    if (this.sourceNode) { this.sourceNode.disconnect(); this.sourceNode = null; }
    if (this.silentGain) { this.silentGain.disconnect(); this.silentGain = null; }
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < 2) socket.close();
    const translator = this.textTranslator;
    this.textTranslator = null;
    if (translator) translator.close();
    const audioContext = this.audioContext;
    this.audioContext = null;
    if (audioContext && audioContext.state !== "closed") void Promise.resolve(audioContext.close()).catch(() => {});
    this.controller = null;
    this.audioQueue = [];
    this.queuedAudioBytes = 0;
  }

  stop(reason = "manual") {
    if (reason === "clear" && ["requesting", "connecting", "buffering", "active", "finishing"].includes(this.state)) {
      this.generation++;
      this.clearResources();
      this.setState("stopped", reason, { tailIncomplete: false });
      return;
    }
    if (this.state === "finishing") {
      if (reason === "hidden") {
        this.finishReason = "hidden";
        this.finishStop(false);
      }
      return;
    }
    if (!["requesting", "connecting", "buffering", "active"].includes(this.state)) return;
    if (["buffering", "active"].includes(this.state) && reason !== "hidden") {
      this.finishReason = reason;
      this.setState("finishing", reason);
      this.clearTimer("sessionTimer");
      this.clearTimer("forceTimer");
      const stream = this.stream;
      this.stream = null;
      if (stream) stream.getTracks().forEach(track => track.stop());
      this.finishTimer = this.clock.setTimeout(() => this.finishStop(false), FINISH_TIMEOUT_MS);
      try { this.capture.port.postMessage({ type: "flush" }); } catch { this.afterCaptureFlushed(false); }
      return;
    }
    const tailIncomplete = ["buffering", "active"].includes(this.state);
    for (const id of this.pending || []) this.onSegment({ type: "failed", id });
    this.pending?.clear();
    this.generation++;
    this.clearResources();
    this.setState("stopped", reason, { tailIncomplete });
  }

  afterCaptureFlushed(flushed) {
    if (this.state !== "finishing" || this.captureFlushDone) return;
    this.captureFlushDone = true;
    this.captureFlushed = flushed && !this.bufferOverflow;
    this.maybeFinalize();
  }

  maybeFinalize() {
    if (this.state !== "finishing" || !this.captureFlushDone || this.finishStage || this.audioQueue.length ||
        !this.transcriptionReady || this.socket?.readyState !== 1) return;
    this.finishStage = "disabling_vad";
    try {
      this.socket.send(JSON.stringify({
        type: "session.update",
        event_id: `finish-vad-${this.generation}`,
        session: { type: "transcription", audio: { input: { turn_detection: null } } },
      }));
    } catch {
      this.finishStop(false);
    }
  }

  commitFinalAudio() {
    if (this.state !== "finishing" || !["disabling_vad", "waiting_for_forced"].includes(this.finishStage)) return;
    if (this.forcePending.size) { this.finishStage = "waiting_for_forced"; return; }
    this.finishStage = "final_commit";
    this.finalCommitId = `finish-audio-${this.generation}`;
    this.barrierCommitId = `finish-barrier-${this.generation}`;
    try {
      this.socket.send(JSON.stringify({ type: "input_audio_buffer.commit", event_id: this.finalCommitId }));
      // With no further audio, the second commit must report an empty buffer.
      this.socket.send(JSON.stringify({ type: "input_audio_buffer.commit", event_id: this.barrierCommitId }));
    }
    catch { this.finishStop(false); }
  }

  tryFinish() {
    if (this.state === "finishing" && this.finishStage === "committed" && this.pending.size === 0 && this.vadStopped.size === 0 && this.textReady) this.finishStop(this.captureFlushed);
  }

  finishStop(flushed) {
    if (this.state !== "finishing") return;
    const reason = this.finishReason;
    if (!flushed) {
      for (const id of this.pending) this.onSegment({ type: "failed", id });
      this.pending.clear();
    }
    const translator = this.translatorNotified ? this.textTranslator : null;
    if (translator) this.textTranslator = null;
    this.generation++;
    this.clearResources();
    this.setState("stopped", reason, { tailIncomplete: !flushed, translator });
  }

  fail(reason) {
    if (!["requesting", "connecting", "buffering", "active", "finishing"].includes(this.state)) return;
    const wasListening = ["buffering", "active", "finishing"].includes(this.state);
    for (const id of this.pending || []) this.onSegment({ type: "failed", id });
    this.pending?.clear();
    let translator = null;
    if (wasListening && !["offline", "translation_connection"].includes(reason) && this.translatorNotified && this.textTranslator?.ready) {
      translator = this.textTranslator;
      this.textTranslator = null;
    }
    this.generation++;
    this.clearResources();
    this.setState("error", reason, { tailIncomplete: wasListening, translator });
  }

  interrupt(reason) { this.fail(reason); }

  scheduleForcedCommit(generation) {
    this.clearTimer("forceTimer");
    this.forceTimer = this.clock.setTimeout(() => {
      if (!this.isCurrent(generation) || !["buffering", "active"].includes(this.state) || !this.speaking || this.socket?.readyState !== 1) return;
      if (!this.audioQueue.length) this.forceCommit(generation);
      if (!this.isCurrent(generation)) return;
      this.scheduleForcedCommit(generation);
    }, FORCE_COMMIT_MS);
  }

  forceCommit(generation) {
    if (!this.isCurrent(generation) || !["buffering", "active"].includes(this.state) || !this.speaking ||
        this.socket?.readyState !== 1 || this.forcePending.size) return false;
    const eventId = `force-${generation}-${++this.forceSequence}`;
    this.forcePending.add(eventId);
    try { this.socket.send(JSON.stringify({ type: "input_audio_buffer.commit", event_id: eventId })); }
    catch { this.fail("connection"); return false; }
    if (!this.isCurrent(generation)) return false;
    this.nextForceAudioBytes = this.sentAudioBytes + FORCE_COMMIT_MS * PCM_BYTES_PER_MS;
    return true;
  }

  maybeForceForAudio(generation) {
    if (this.speaking && this.nextForceAudioBytes !== null && this.sentAudioBytes >= this.nextForceAudioBytes && this.forceCommit(generation)) {
      this.scheduleForcedCommit(generation);
    }
  }

  maybeReady(generation) {
    if (!this.isCurrent(generation)) return;
    if (this.captureReady && this.textReady && !this.translatorNotified) {
      this.translatorNotified = true;
      this.onTranslatorReady(this.textTranslator);
      if (!this.isCurrent(generation)) return;
    }
    if (!this.captureReady || !this.textReady || !this.transcriptionReady) return;
    this.clearTimer("connectTimer");
    if (this.state === "buffering") this.setState("active");
    if (this.state === "finishing") { this.maybeFinalize(); this.tryFinish(); }
  }

  captureIsLive() {
    const track = this.stream?.getAudioTracks()[0];
    if (!track || track.readyState !== "live") { this.fail("microphone_ended"); return false; }
    if (track.muted === true) { this.fail("audio_interrupted"); return false; }
    return true;
  }

  drainAudio(generation) {
    if (!this.isCurrent(generation) || !this.transcriptionReady || this.socket?.readyState !== 1 ||
        !["buffering", "active", "finishing"].includes(this.state)) return;
    this.clearTimer("drainTimer");
    let sent = 0;
    while (this.audioQueue.length && this.socket.bufferedAmount < AUDIO_HIGH_WATER_BYTES && sent < 8) {
      const buffer = this.audioQueue[0];
      try { this.socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio: toBase64(new Uint8Array(buffer)) })); }
      catch { this.fail("connection"); return; }
      if (!this.isCurrent(generation)) return;
      this.audioQueue.shift();
      this.queuedAudioBytes -= buffer.byteLength;
      this.sentAudioBytes += buffer.byteLength;
      sent++;
      this.maybeForceForAudio(generation);
      if (!this.isCurrent(generation)) return;
    }
    if (this.audioQueue.length) {
      this.drainTimer = this.clock.setTimeout(() => this.drainAudio(generation), AUDIO_DRAIN_INTERVAL_MS);
    } else this.maybeFinalize();
  }

  activate(generation) {
    if (!this.isCurrent(generation) || this.state !== "connecting" || this.capture) return;
    if (this.audioContext?.state !== "running") { this.fail("audio_interrupted"); return; }
    const track = this.stream?.getAudioTracks()[0];
    if (!track || track.readyState !== "live") { this.fail("microphone_ended"); return; }
    if (track.muted === true) { this.fail("audio_interrupted"); return; }
    try {
      this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);
      this.capture = new this.AudioWorkletNodeClass(this.audioContext, "translator-capture", {
        numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
      });
      this.capture.addEventListener?.("processorerror", () => {
        if (!this.isCurrent(generation)) return;
        if (["buffering", "active"].includes(this.state)) this.stop("audio_interrupted");
        if (this.state === "finishing") this.afterCaptureFlushed(false);
        else if (this.state === "connecting") this.fail("audio_interrupted");
      });
      this.silentGain = this.audioContext.createGain();
      this.silentGain.gain.value = 0;
      this.capture.port.onmessage = event => {
        if (!this.isCurrent(generation)) return;
        if (event.data?.type === "ready" && this.state === "connecting") {
          if (!this.captureIsLive()) return;
          this.captureReady = true;
          this.sessionTimer = this.clock.setTimeout(() => this.stop("limit"), SESSION_LIMIT_MS);
          this.setState("buffering");
          this.maybeReady(generation);
        } else if (event.data?.type === "flushed") {
          this.afterCaptureFlushed(Number.isInteger(event.data.packets) && event.data.packets === this.capturePackets);
        } else if (event.data?.type === "overflow") {
          this.bufferOverflow = true;
          if (["buffering", "active"].includes(this.state)) this.stop("buffer_limit");
          this.afterCaptureFlushed(Number.isInteger(event.data.packets) && event.data.packets === this.capturePackets);
        } else if (event.data?.type === "audio" && event.data.buffer instanceof ArrayBuffer &&
                   (["buffering", "active"].includes(this.state) || (this.state === "finishing" && !this.captureFlushDone))) {
          try { this.capture.port.postMessage({ type: "ack" }); } catch { this.fail("audio_interrupted"); return; }
          this.capturePackets++;
          if (this.queuedAudioBytes + event.data.buffer.byteLength > MAX_CAPTURE_BUFFER_BYTES) {
            this.bufferOverflow = true;
            if (this.state !== "finishing") this.stop("buffer_limit");
            return;
          }
          this.audioQueue.push(event.data.buffer);
          this.queuedAudioBytes += event.data.buffer.byteLength;
          this.drainAudio(generation);
          if (["buffering", "active"].includes(this.state) && this.queuedAudioBytes >= MAX_CAPTURE_BUFFER_BYTES - CAPTURE_PACKET_BYTES) this.stop("buffer_limit");
        }
      };
      this.sourceNode.connect(this.capture);
      this.capture.connect(this.silentGain);
      this.silentGain.connect(this.audioContext.destination);
    } catch {
      this.fail("unsupported");
    }
  }

  resolveSegment(event) {
    const id = event.item_id;
    if (!this.pending.has(id)) {
      if (!this.committed.has(id) && this.earlyResults.size < 32) this.earlyResults.set(id, event);
      return;
    }
    this.pending.delete(id);
    if (event.type === "conversation.item.input_audio_transcription.failed" || typeof event.transcript !== "string") {
      this.onSegment({ type: "failed", id });
    } else if (!event.transcript.trim()) {
      this.onSegment({ type: "empty", id });
    } else {
      const languages = Array.isArray(event.languages)
        ? event.languages.map(item => item?.code).filter(code => typeof code === "string" && /^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(code)).slice(0, 8)
        : [];
      this.onSegment({ type: "complete", id, transcript: event.transcript, languages });
    }
    this.tryFinish();
  }

  handleEvent(raw, generation) {
    if (!this.isCurrent(generation) || typeof raw !== "string" || raw.length > 65536) return;
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    if (!event || typeof event !== "object") return;
    if (typeof event.event_id === "string") {
      if (this.seenEvents.has(event.event_id)) return;
      this.seenEvents.add(event.event_id);
      if (this.seenEvents.size > MAX_SEEN_EVENTS) this.seenEvents.delete(this.seenEvents.values().next().value);
    }
    if (event.type === "session.updated" || event.type === "transcription_session.updated") {
      if (this.state === "finishing" && this.finishStage === "disabling_vad" && event.session?.audio?.input?.turn_detection === null) this.commitFinalAudio();
      else if (!this.transcriptionReady) {
        if (["connecting", "buffering"].includes(this.state) && !this.captureIsLive()) return;
        this.transcriptionReady = true;
        this.drainAudio(generation);
        this.maybeReady(generation);
        this.maybeFinalize();
      }
    } else if (event.type === "error") {
      if (event.error?.code === "input_audio_buffer_commit_empty" && event.error?.event_id === this.barrierCommitId && this.finishStage === "final_commit") {
        this.finishStage = "committed";
        this.tryFinish();
      } else if (event.error?.code === "input_audio_buffer_commit_empty" && event.error?.event_id === this.finalCommitId && ["final_commit", "committed"].includes(this.finishStage)) {
        // There was no audio left after a preceding automatic commit.
      } else if (event.error?.code === "input_audio_buffer_commit_empty" && event.error?.event_id?.startsWith("force-")) {
        // A forced commit can race with an automatic server-VAD commit.
        this.forcePending.delete(event.error.event_id);
        if (this.finishStage === "waiting_for_forced") this.commitFinalAudio();
        else this.maybeForceForAudio(generation);
      } else this.fail("service");
    } else if (event.type === "input_audio_buffer.speech_started") {
      this.speaking = true;
      const startMs = Number.isFinite(event.audio_start_ms) && event.audio_start_ms >= 0 ? event.audio_start_ms : this.sentAudioBytes / PCM_BYTES_PER_MS;
      this.nextForceAudioBytes = (startMs + FORCE_COMMIT_MS) * PCM_BYTES_PER_MS;
      if (["buffering", "active"].includes(this.state)) {
        this.maybeForceForAudio(generation);
        if (this.isCurrent(generation)) this.scheduleForcedCommit(generation);
      }
    } else if (event.type === "input_audio_buffer.speech_stopped") {
      this.speaking = false;
      this.nextForceAudioBytes = null;
      if (typeof event.item_id === "string" && !this.committed.has(event.item_id)) this.vadStopped.add(event.item_id);
      this.clearTimer("forceTimer");
    } else if (event.type === "input_audio_buffer.committed" && typeof event.item_id === "string") {
      if (this.committed.has(event.item_id)) return;
      if ((event.previous_item_id ?? null) !== this.lastCommitted) { this.fail("order"); return; }
      this.lastCommitted = event.item_id;
      this.committed.add(event.item_id);
      this.pending.add(event.item_id);
      this.onSegment({ type: "start", id: event.item_id });
      if (!this.isCurrent(generation)) return;
      const automatic = this.vadStopped.delete(event.item_id);
      if (!automatic && this.forcePending.size) {
        this.forcePending.delete(this.forcePending.values().next().value);
        if (this.finishStage === "waiting_for_forced") this.commitFinalAudio();
        else this.maybeForceForAudio(generation);
      }
      if (this.earlyResults.has(event.item_id)) {
        const early = this.earlyResults.get(event.item_id);
        this.earlyResults.delete(event.item_id);
        this.resolveSegment(early);
      }
      this.tryFinish();
    } else if (["conversation.item.input_audio_transcription.completed", "conversation.item.input_audio_transcription.failed"].includes(event.type) && typeof event.item_id === "string") {
      this.resolveSegment(event);
    }
  }

  async start(language) {
    if (["requesting", "connecting", "buffering", "active", "finishing"].includes(this.state)) return;
    const generation = ++this.generation;
    this.seenEvents.clear();
    this.committed = new Set();
    this.pending = new Set();
    this.earlyResults = new Map();
    this.lastCommitted = null;
    this.speaking = false;
    this.finishStage = null;
    this.finalCommitId = null;
    this.barrierCommitId = null;
    this.captureFlushed = false;
    this.captureFlushDone = false;
    this.capturePackets = 0;
    this.captureReady = false;
    this.transcriptionReady = false;
    this.textReady = false;
    this.translatorNotified = false;
    this.audioQueue = [];
    this.queuedAudioBytes = 0;
    this.bufferOverflow = false;
    this.forceSequence = 0;
    this.forcePending = new Set();
    this.sentAudioBytes = 0;
    this.nextForceAudioBytes = null;
    this.vadStopped = new Set();
    this.audioReady = false;
    this.controller = new AbortController();
    this.setState("requesting");
    const failStart = error => {
      if (!this.isCurrent(generation)) return;
      const reason = error?.publicMessage ? `session:${error.publicMessage}`
        : error?.name === "NotAllowedError" || error?.name === "SecurityError" ? "permission"
        : error?.name === "NotFoundError" || error?.name === "NotReadableError" ? "microphone"
        : error?.message === "unsupported" ? "unsupported"
        : error?.message === "microphone" ? "microphone" : "connection";
      this.fail(reason);
    };
    try {
      if (!this.mediaDevices?.getUserMedia || !this.AudioContextClass || !this.AudioWorkletNodeClass || !this.WebSocketClass) throw new Error("unsupported");
      const context = new this.AudioContextClass();
      this.audioContext = context;
      context.addEventListener?.("statechange", () => {
        if (!this.isCurrent(generation) || context.state === "running") return;
        if (["buffering", "active"].includes(this.state)) this.stop("audio_interrupted");
        if (this.state === "finishing") this.afterCaptureFlushed(false);
        else if (this.state === "connecting" && this.audioReady) this.fail("audio_interrupted");
      });
      const resume = Promise.resolve(context.resume()).then(() => null, error => error);
      const module = Promise.resolve().then(() => {
        if (!context.audioWorklet?.addModule) throw new Error("unsupported");
        return context.audioWorklet.addModule("/capture-processor.js");
      }).then(() => null, error => error);
      const stream = await this.mediaDevices.getUserMedia({ audio: true });
      if (!this.isCurrent(generation)) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== "live") throw new Error("microphone");
      track.addEventListener("ended", () => {
        if (!this.isCurrent(generation)) return;
        if (["buffering", "active"].includes(this.state)) this.stop("microphone_ended");
        else if (this.state !== "finishing") this.fail("microphone_ended");
      });
      track.addEventListener("mute", () => {
        if (this.isCurrent(generation) && ["buffering", "active"].includes(this.state)) {
          this.onNotice("microphone_muted");
          this.stop("microphone_muted");
        } else if (this.isCurrent(generation) && this.state === "connecting") {
          this.fail("audio_interrupted");
        }
      });
      track.addEventListener("unmute", () => { if (this.isCurrent(generation) && ["buffering", "active"].includes(this.state)) this.onNotice(""); });
      this.setState("connecting");
      this.connectTimer = this.clock.setTimeout(() => this.fail("timeout"), CONNECT_TIMEOUT_MS);
      // Permission has been granted: request credentials while the audio graph is prepared.
      const network = (async () => {
        const secretResponse = await this.fetcher("/api/session", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ language }), signal: this.controller.signal,
        });
        if (!this.isCurrent(generation)) return;
        if (!secretResponse.ok) {
          const failure = await secretResponse.json().catch(() => ({}));
          const error = new Error("session");
          error.publicMessage = typeof failure.error === "string" ? failure.error : "Could not start transcription.";
          throw error;
        }
        const secret = await secretResponse.json();
        if (!this.isCurrent(generation)) return;
        if (!secret || typeof secret.value !== "string" || !secret.value || typeof secret.translation_value !== "string" || !secret.translation_value) throw new Error("session");
        const translator = new this.TextTranslatorClass({
          WebSocketClass: this.WebSocketClass,
          clock: this.clock,
          onFailure: () => { if (this.isCurrent(generation) && this.textTranslator === translator) this.fail("translation_connection"); },
        });
        this.textTranslator = translator;
        void Promise.resolve(translator.connect(secret.translation_value)).then(() => {
          if (!this.isCurrent(generation) || this.textTranslator !== translator) { translator.close(); return; }
          this.textReady = true;
          this.maybeReady(generation);
        }).catch(() => { if (this.isCurrent(generation)) this.fail("translation_connection"); });

        // Neither socket waits for the other to connect.
        const socket = new this.WebSocketClass(REALTIME_URL, ["realtime", "openai-insecure-api-key." + secret.value]);
        this.socket = socket;
        socket.addEventListener("open", () => {
          if (!this.isCurrent(generation)) return;
          try { socket.send(JSON.stringify({ type: "session.update", session: sessionConfig() })); }
          catch { this.fail("connection"); }
        });
        socket.addEventListener("message", event => this.handleEvent(event.data, generation));
        socket.addEventListener("error", () => { if (this.isCurrent(generation)) this.state === "finishing" ? this.finishStop(false) : this.fail("connection"); });
        socket.addEventListener("close", () => { if (this.isCurrent(generation)) this.state === "finishing" ? this.finishStop(false) : this.fail("connection"); });
      })().catch(failStart);
      const [resumeError, moduleError] = await Promise.all([resume, module]);
      if (!this.isCurrent(generation)) return;
      if (resumeError) throw resumeError;
      if (moduleError) throw moduleError;
      if (context.state !== "running") throw new Error("unsupported");
      this.audioReady = true;
      this.activate(generation);
      await network;
    } catch (error) {
      failStart(error);
    }
  }
}

const CALL_URL = "https://api.openai.com/v1/realtime/translations/calls";
const CONNECT_TIMEOUT_MS = 30000;
const SESSION_LIMIT_MS = 20 * 60 * 1000;
const FINISH_TIMEOUT_MS = 3000;
const MAX_SEEN_EVENTS = 4096;

export class TranslationSession {
  constructor({ mediaDevices, PeerConnection, fetcher, onState, onText, onNotice, clock = globalThis }) {
    this.mediaDevices = mediaDevices;
    this.PeerConnection = PeerConnection;
    this.fetcher = fetcher;
    this.onState = onState;
    this.onText = onText;
    this.onNotice = onNotice;
    this.clock = clock;
    this.state = "idle";
    this.generation = 0;
    this.seenEvents = new Set();
  }

  setState(state, reason = "", detail = {}) {
    this.state = state;
    this.onState(state, reason, detail);
  }

  isCurrent(generation) {
    return this.generation === generation;
  }

  clearResources() {
    if (this.controller) this.controller.abort();
    if (this.connectTimer) this.clock.clearTimeout(this.connectTimer);
    if (this.sessionTimer) this.clock.clearTimeout(this.sessionTimer);
    if (this.finishTimer) this.clock.clearTimeout(this.finishTimer);
    this.connectTimer = null;
    this.sessionTimer = null;
    this.finishTimer = null;
    const stream = this.stream;
    this.stream = null;
    if (stream) stream.getTracks().forEach(track => track.stop());
    const channel = this.channel;
    this.channel = null;
    if (channel && channel.readyState !== "closed") channel.close();
    const peer = this.peer;
    this.peer = null;
    if (peer && peer.connectionState !== "closed") peer.close();
    this.controller = null;
  }

  stop(reason = "manual") {
    if (this.state === "finishing") {
      if (reason === "hidden") this.finishStop(false);
      return;
    }
    if (!["requesting", "connecting", "active"].includes(this.state)) return;
    if (this.state === "active" && !["hidden", "session_closed"].includes(reason) && this.channel?.readyState === "open") {
      this.finishReason = reason;
      this.setState("finishing", reason);
      if (this.sessionTimer) this.clock.clearTimeout(this.sessionTimer);
      this.sessionTimer = null;
      const stream = this.stream;
      this.stream = null;
      if (stream) stream.getTracks().forEach(track => track.stop());
      try {
        this.channel.send(JSON.stringify({ type: "session.close" }));
        this.finishTimer = this.clock.setTimeout(() => this.finishStop(false), FINISH_TIMEOUT_MS);
      } catch {
        this.finishStop(false);
      }
      return;
    }
    const tailIncomplete = this.state === "active";
    this.generation += 1;
    this.clearResources();
    this.setState("stopped", reason, { tailIncomplete, tailRisk: tailIncomplete });
  }

  finishStop(flushed) {
    if (this.state !== "finishing") return;
    const reason = this.finishReason;
    this.generation += 1;
    this.clearResources();
    this.setState("stopped", reason, { tailIncomplete: !flushed, tailRisk: true });
  }

  fail(reason) {
    if (!["requesting", "connecting", "active", "finishing"].includes(this.state)) return;
    this.generation += 1;
    this.clearResources();
    this.setState("error", reason);
  }

  interrupt(reason) {
    if (["requesting", "connecting", "active", "finishing"].includes(this.state)) this.fail(reason);
  }

  activateIfReady(generation) {
    if (!this.isCurrent(generation) || this.state !== "connecting" || !this.channelReady || !this.serverReady) return;
    if (this.connectTimer) this.clock.clearTimeout(this.connectTimer);
    this.connectTimer = null;
    this.setState("active");
    this.sessionTimer = this.clock.setTimeout(() => this.stop("limit"), SESSION_LIMIT_MS);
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
    if (event.type === "session.created") {
      this.serverReady = true;
      this.activateIfReady(generation);
    } else if (event.type === "error") {
      this.fail("service");
    } else if (event.type === "session.closed") {
      if (this.state === "finishing") this.finishStop(true);
      else this.stop("session_closed");
    } else if (typeof event.delta === "string") {
      if (event.type === "session.output_transcript.delta") this.onText("translation", event.delta);
      if (event.type === "session.input_transcript.delta") this.onText("source", event.delta);
    }
  }

  async start(language) {
    if (["requesting", "connecting", "active", "finishing"].includes(this.state)) return;
    const generation = ++this.generation;
    this.seenEvents.clear();
    this.channelReady = false;
    this.serverReady = false;
    this.controller = new AbortController();
    this.setState("requesting");
    try {
      if (!this.mediaDevices?.getUserMedia || !this.PeerConnection) throw new Error("unsupported");
      const stream = await this.mediaDevices.getUserMedia({ audio: true });
      if (!this.isCurrent(generation)) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error("microphone");
      track.addEventListener("ended", () => { if (this.isCurrent(generation) && this.state !== "finishing") this.fail("microphone_ended"); });
      track.addEventListener("mute", () => { if (this.isCurrent(generation) && this.state === "active") this.onNotice("microphone_muted"); });
      track.addEventListener("unmute", () => { if (this.isCurrent(generation) && this.state === "active") this.onNotice(""); });

      const peer = new this.PeerConnection();
      this.peer = peer;
      peer.addTrack(track, stream);
      const channel = peer.createDataChannel("oai-events");
      this.channel = channel;
      channel.addEventListener("message", event => this.handleEvent(event.data, generation));
      channel.addEventListener("open", () => {
        if (!this.isCurrent(generation)) return;
        this.channelReady = true;
        this.activateIfReady(generation);
      });
      channel.addEventListener("close", () => {
        if (!this.isCurrent(generation)) return;
        if (this.state === "finishing") this.finishStop(false);
        else this.fail("connection");
      });
      peer.addEventListener("connectionstatechange", () => {
        if (this.isCurrent(generation) && ["failed", "disconnected", "closed"].includes(peer.connectionState)) this.fail("connection");
      });
      this.setState("connecting");
      this.connectTimer = this.clock.setTimeout(() => this.fail("timeout"), CONNECT_TIMEOUT_MS);

      const offer = await peer.createOffer();
      if (!this.isCurrent(generation)) return;
      await peer.setLocalDescription(offer);
      if (!this.isCurrent(generation)) return;
      const secretResponse = await this.fetcher("/api/session", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ language }), signal: this.controller.signal,
      });
      if (!this.isCurrent(generation)) return;
      if (!secretResponse.ok) {
        const failure = await secretResponse.json().catch(() => ({}));
        const error = new Error("session");
        error.publicMessage = typeof failure.error === "string" ? failure.error : "Не удалось получить доступ к переводу.";
        throw error;
      }
      const secret = await secretResponse.json();
      if (!this.isCurrent(generation)) return;
      if (!secret || typeof secret.value !== "string" || !secret.value) throw new Error("session");
      const sdpResponse = await this.fetcher(CALL_URL, {
        method: "POST", headers: { authorization: `Bearer ${secret.value}`, "content-type": "application/sdp" },
        body: peer.localDescription.sdp, signal: this.controller.signal,
      });
      if (!this.isCurrent(generation)) return;
      if (!sdpResponse.ok) throw new Error("connection");
      const answer = await sdpResponse.text();
      if (!this.isCurrent(generation)) return;
      await peer.setRemoteDescription({ type: "answer", sdp: answer });
    } catch (error) {
      if (!this.isCurrent(generation)) return;
      const reason = error?.publicMessage ? `session:${error.publicMessage}`
        : error?.name === "NotAllowedError" || error?.name === "SecurityError" ? "permission"
        : error?.name === "NotFoundError" || error?.name === "NotReadableError" ? "microphone"
        : error?.message === "unsupported" ? "unsupported"
        : error?.message === "microphone" ? "microphone" : "connection";
      this.fail(reason);
    }
  }
}

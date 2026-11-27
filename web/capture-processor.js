// Resample the microphone stream to signed 16-bit PCM at 24 kHz for Realtime transcription.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.phase = 0;
    this.sum = 0;
    this.count = 0;
    this.samples = [];
    this.ready = false;
    this.sealed = false;
    this.packets = 0;
    this.emittedSamples = 0;
    this.port.onmessage = event => {
      if (event.data?.type === "flush") {
        if (!this.sealed) {
          this.sealed = true;
          // Preserve a final fractional resampling interval, at most one output sample.
          if (this.count) {
            const averaged = Math.max(-1, Math.min(1, this.sum / this.count));
            this.samples.push(averaged < 0 ? Math.round(averaged * 32768) : Math.round(averaged * 32767));
            this.sum = 0;
            this.count = 0;
            this.phase = 0;
          }
          this.emitSamples();
        }
        this.port.postMessage({ type: "flushed", packets: this.packets, samples: this.emittedSamples });
      }
    };
  }

  emitSamples() {
    if (!this.samples.length) return;
    const buffer = new ArrayBuffer(this.samples.length * 2);
    const view = new DataView(buffer);
    for (let i = 0; i < this.samples.length; i++) view.setInt16(i * 2, this.samples[i], true);
    this.emittedSamples += this.samples.length;
    this.packets++;
    this.samples = [];
    this.port.postMessage({ type: "audio", buffer }, [buffer]);
  }

  process(inputs) {
    if (this.sealed) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    if (!this.ready) { this.ready = true; this.port.postMessage({ type: "ready" }); }
    for (const value of channel) {
      this.sum += value;
      this.count++;
      this.phase += 24000;
      if (this.phase >= sampleRate) {
        const averaged = Math.max(-1, Math.min(1, this.sum / this.count));
        const sample = averaged < 0 ? Math.round(averaged * 32768) : Math.round(averaged * 32767);
        while (this.phase >= sampleRate) {
          this.samples.push(sample);
          this.phase -= sampleRate;
          if (this.samples.length >= 4800) this.emitSamples();
        }
        this.sum = 0;
        this.count = 0;
      }
    }
    return true;
  }
}
registerProcessor("translator-capture", CaptureProcessor);

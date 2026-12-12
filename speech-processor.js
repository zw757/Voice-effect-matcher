// Keep audio processing off the UI thread. Only the local English recognizer
// needs the continuous stream. Cloud recognition gets one clip per pause.
class SpeechProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.auto = options.processorOptions?.auto;
    this.frameSize = this.auto ? Math.round(sampleRate / 50) : 2048;
    this.samples = new Float32Array(this.frameSize);
    this.used = 0;
    this.frames = [];
    this.noise = 0.002;
    this.voiced = 0;
    this.quiet = 0;
    this.active = false;
  }

  // Each frame is 20 ms. Keep a short lead-in so quiet initial consonants survive.
  detectSpeech(frame) {
    let energy = 0;
    for (const sample of frame) energy += sample * sample;
    const rms = Math.sqrt(energy / frame.length);
    const threshold = Math.max(0.006, this.noise * 3);
    const speaking = rms > threshold * (this.active ? 0.65 : 1);
    this.frames.push(frame);
    if (!this.active) {
      if (this.frames.length > 16) this.frames.shift();
      if (!speaking) this.noise += (rms - this.noise) * 0.05;
      this.voiced = speaking ? this.voiced + 1 : Math.max(0, this.voiced - 1);
      if (this.voiced < 4) return;
      this.active = true;
    }
    this.quiet = speaking ? 0 : this.quiet + 1;
    if (this.quiet < 25 && this.frames.length < 750) return;

    // Trim trailing silence to 120 ms and bound continuous speech to 15 seconds.
    const count = this.frames.length - Math.max(0, this.quiet - 6);
    const pcm = new Int16Array(count * frame.length);
    let offset = 0;
    for (let i = 0; i < count; i++) {
      for (const sample of this.frames[i]) {
        pcm[offset++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
      }
    }
    this.port.postMessage(pcm, [pcm.buffer]);
    this.frames.length = 0;
    this.active = false;
    this.voiced = 0;
    this.quiet = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const count = Math.min(channel.length - offset, this.samples.length - this.used);
      this.samples.set(channel.subarray(offset, offset + count), this.used);
      this.used += count;
      offset += count;
      if (this.used === this.samples.length) {
        if (this.auto) this.detectSpeech(this.samples);
        else this.port.postMessage(this.samples, [this.samples.buffer]);
        this.samples = new Float32Array(this.frameSize);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("voice-input", SpeechProcessor);

import {
  clearPreferredMicDeviceId,
  resolvePreferredMicDeviceId,
} from "@/lib/mic-preference";

const CAPTURE_RATE = 16_000;
/** 50 ms of speech per frame. */
const FRAME_SAMPLES = 800;
/** A granted microphone opens well within this; longer means a prompt is up. */
const MIC_PROMPT_DELAY_MS = 300;

export function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Firefox cannot resample inside an AudioContext, so capture runs at the
 *  device rate and is averaged down to 16 kHz here. */
class Downsampler {
  private readonly ratio: number;
  private phase = 0;
  private sum = 0;
  private count = 0;
  private out = new Int16Array(FRAME_SAMPLES);
  private filled = 0;

  constructor(inputRate: number) {
    this.ratio = inputRate / CAPTURE_RATE;
  }

  push(input: Float32Array, emit: (frame: ArrayBuffer) => void) {
    for (let i = 0; i < input.length; i++) {
      this.sum += input[i];
      this.count++;
      this.phase++;
      if (this.phase < this.ratio) continue;
      this.phase -= this.ratio;
      const sample = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0;
      this.count = 0;
      this.out[this.filled++] = sample < 0 ? sample * 32768 : sample * 32767;
      if (this.filled === this.out.length) {
        emit(this.out.slice().buffer);
        this.filled = 0;
      }
    }
  }
}

// The same averaging as Downsampler, as a worklet so a busy page cannot
// glitch the audio. A blob keeps it working from a federated plugin.
const WORKLET_SOURCE = `
class PcmDownsampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / ${CAPTURE_RATE};
    this.phase = 0; this.sum = 0; this.count = 0;
    this.out = new Int16Array(${FRAME_SAMPLES}); this.filled = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      this.sum += input[i]; this.count++; this.phase++;
      if (this.phase < this.ratio) continue;
      this.phase -= this.ratio;
      const s = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0; this.count = 0;
      this.out[this.filled++] = s < 0 ? s * 32768 : s * 32767;
      if (this.filled === this.out.length) {
        this.port.postMessage(this.out.slice().buffer);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-downsampler", PcmDownsampler);
`;

/** Opens the microphone. `onWait` is true while a permission prompt is up. */
export async function requestMic(
  onWait: (waiting: boolean) => void,
): Promise<MediaStream> {
  const open = async (deviceId?: string) => {
    const timer = setTimeout(() => onWait(true), MIC_PROMPT_DELAY_MS);
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
        video: false,
      });
    } finally {
      clearTimeout(timer);
      onWait(false);
    }
  };

  const preferred = await resolvePreferredMicDeviceId();
  try {
    return await open(preferred ?? undefined);
  } catch (err) {
    if (!preferred || (err as Error)?.name !== "OverconstrainedError") {
      throw err;
    }
    await clearPreferredMicDeviceId();
    return open();
  }
}

/** Streams a microphone as 16 kHz 16-bit mono PCM frames. */
export class MicStreamer {
  private ctx: AudioContext | null = null;
  private nodes: AudioNode[] = [];

  constructor(private readonly stream: MediaStream) {}

  async start(onFrame: (frame: ArrayBuffer) => void) {
    const ctx = new AudioContext();
    this.ctx = ctx;
    await ctx.resume();
    const source = ctx.createMediaStreamSource(this.stream);
    // Pulling the graph needs an output; this one is silent.
    const silent = ctx.createGain();
    silent.gain.value = 0;
    silent.connect(ctx.destination);
    this.nodes = [source, silent];

    try {
      const url = URL.createObjectURL(
        new Blob([WORKLET_SOURCE], { type: "text/javascript" }),
      );
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const worklet = new AudioWorkletNode(ctx, "pcm-downsampler");
      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) =>
        onFrame(event.data);
      source.connect(worklet).connect(silent);
      this.nodes.push(worklet);
    } catch {
      const downsampler = new Downsampler(ctx.sampleRate);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) =>
        downsampler.push(event.inputBuffer.getChannelData(0), onFrame);
      source.connect(processor).connect(silent);
      this.nodes.push(processor);
    }
  }

  /** Off sends silence; the microphone stays open for when it comes back. */
  setEnabled(enabled: boolean) {
    this.stream.getAudioTracks().forEach((track) => (track.enabled = enabled));
  }

  stop() {
    for (const node of this.nodes) node.disconnect();
    this.nodes = [];
    this.stream.getTracks().forEach((track) => track.stop());
    void this.ctx?.close();
    this.ctx = null;
  }
}

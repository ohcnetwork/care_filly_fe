import {
  type MedispeakSessionHandle,
  openLiveSocket,
} from "@/lib/medispeak-api";

import { FILLY_LIVE_INSTRUCTIONS } from "../instructions";
import { MicStreamer, PcmPlayer, requestMic, toBase64 } from "./audio";
import { LIVE_TOOLS } from "./tools";

/** Live voice cannot be used here: not configured, or the server is down. */
export class LiveUnavailableError extends Error {}

/** The microphone could not be opened. */
export class LiveMicError extends Error {
  constructor(readonly reason: unknown) {
    super("microphone unavailable");
  }
}

const SETUP_TIMEOUT_MS = 10_000;
/** Declared in tools.ts; the agent handles it itself. */
const END_TOOL = "end_conversation";
const END_FALLBACK_MS = 8000;
/** Beyond this much unsent audio the connection is behind; frames are dropped. */
const MAX_BUFFERED_BYTES = 256 * 1024;

interface FunctionCall {
  id: string;
  name: string;
  args?: Record<string, unknown>;
}

interface LiveMessage {
  setupComplete?: unknown;
  toolCall?: { functionCalls?: FunctionCall[] };
  toolCallCancellation?: { ids?: string[] };
  serverContent?: {
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
}

export interface LiveCallbacks {
  /** What the clinician has said so far this turn. */
  onHeard: (text: string) => void;
  /** What Filly said, once its turn is done. */
  onSaid: (text: string) => void;
  /** Anything is happening, so the session is not idle. */
  onActivity: () => void;
  onWorking: (working: boolean) => void;
  onMicWait: (waiting: boolean) => void;
  /** The connection ended without `stop()`. */
  onClosed: () => void;
  /** The clinician said goodbye and Filly has finished replying. */
  onEnded: () => void;
}

interface LiveAgentOptions {
  handle: MedispeakSessionHandle;
  muted: boolean;
  runTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  callbacks: LiveCallbacks;
}

/**
 * One Gemini Live conversation, through Medispeak's relay: the microphone goes
 * up as it is spoken, Filly's voice and transcripts come down, and the model's
 * tool calls run on the page.
 */
export class LiveAgent {
  private socket: WebSocket | null = null;
  private mic: MicStreamer | null = null;
  private readonly player = new PcmPlayer();
  private stopped = false;
  private heard = "";
  private said = "";
  private heardDone = true;
  private running = 0;
  private ending = false;
  private micMuted = false;
  private endResponded = false;
  private readonly cancelledCalls = new Set<string>();

  constructor(private readonly options: LiveAgentOptions) {
    this.player.muted = options.muted;
  }

  async start() {
    const { callbacks } = this.options;
    const [socket, stream] = await Promise.allSettled([
      this.connect(),
      requestMic(callbacks.onMicWait),
    ]);
    if (stream.status === "rejected") {
      if (socket.status === "fulfilled") socket.value.close();
      throw new LiveMicError(stream.reason);
    }
    if (socket.status === "rejected") {
      stream.value.getTracks().forEach((track) => track.stop());
      throw socket.reason;
    }
    this.socket = socket.value;
    if (this.stopped) {
      this.stop();
      stream.value.getTracks().forEach((track) => track.stop());
      return;
    }
    this.mic = new MicStreamer(stream.value);
    await this.mic.start((frame) => this.sendAudio(frame));
  }

  stop() {
    this.stopped = true;
    this.mic?.stop();
    this.mic = null;
    this.player.close();
    this.socket?.close(1000);
    this.socket = null;
  }

  setMuted(muted: boolean) {
    this.player.muted = muted;
    if (muted) this.player.clear();
  }

  /** Muting stops the microphone reaching Google, not just Filly's voice. */
  setMicMuted(muted: boolean) {
    this.micMuted = muted;
    this.mic?.setEnabled(!muted);
    // Tells the server the audio stream paused, so it answers what it already heard.
    if (muted) this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  private async connect(): Promise<WebSocket> {
    let socket: WebSocket;
    try {
      socket = await openLiveSocket(this.options.handle);
    } catch {
      throw new LiveUnavailableError();
    }

    await new Promise<void>((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        socket.close();
        reject(new LiveUnavailableError());
      };
      const timer = setTimeout(fail, SETUP_TIMEOUT_MS);
      socket.onerror = fail;
      socket.onclose = fail;
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            setup: {
              systemInstruction: {
                parts: [{ text: FILLY_LIVE_INSTRUCTIONS }],
              },
              tools: LIVE_TOOLS,
            },
          }),
        );
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as LiveMessage;
        if (!message.setupComplete) return;
        clearTimeout(timer);
        resolve();
      };
    });

    socket.onmessage = (event) => void this.onMessage(event);
    socket.onerror = null;
    socket.onclose = () => {
      if (!this.stopped) {
        this.stop();
        this.options.callbacks.onClosed();
      }
    };
    return socket;
  }

  private send(message: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private sendAudio(frame: ArrayBuffer) {
    if (this.micMuted || !this.socket) return;
    if (this.socket.bufferedAmount > MAX_BUFFERED_BYTES) return;
    this.send({
      realtimeInput: {
        audio: { data: toBase64(frame), mimeType: "audio/pcm;rate=16000" },
      },
    });
  }

  private async onMessage(event: MessageEvent) {
    const message = JSON.parse(String(event.data)) as LiveMessage;
    const content = message.serverContent;
    if (content) this.onContent(content);
    for (const id of message.toolCallCancellation?.ids ?? []) {
      this.cancelledCalls.add(id);
    }
    if (message.toolCall?.functionCalls?.length) {
      await this.onToolCalls(message.toolCall.functionCalls);
    }
  }

  private onContent(content: NonNullable<LiveMessage["serverContent"]>) {
    const { callbacks } = this.options;

    if (content.inputTranscription?.text) {
      // The first words after Filly's turn start a new utterance.
      if (this.heardDone) this.heard = "";
      this.heardDone = false;
      this.heard += content.inputTranscription.text;
      callbacks.onHeard(this.heard.trim());
      callbacks.onActivity();
    }
    for (const part of content.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) {
        this.player.enqueue(part.inlineData.data);
        callbacks.onActivity();
      }
    }
    if (content.outputTranscription?.text) {
      this.said += content.outputTranscription.text;
    }
    if (content.interrupted) {
      this.player.clear();
      this.said = "";
    }
    if (content.turnComplete) {
      if (this.said.trim()) callbacks.onSaid(this.said.trim());
      this.said = "";
      this.heardDone = true;
      // The turn after the tool's answer is the goodbye itself.
      if (this.endResponded) this.finish();
    }
  }

  /** Ends the conversation once Filly's goodbye has played out. */
  private finish() {
    if (this.stopped) return;
    this.endResponded = false;
    setTimeout(() => {
      if (this.stopped) return;
      this.stop();
      this.options.callbacks.onEnded();
    }, this.player.drainMs() + 300);
  }

  private async onToolCalls(calls: FunctionCall[]) {
    const { callbacks } = this.options;
    callbacks.onActivity();
    this.running++;
    callbacks.onWorking(true);
    try {
      const responses = [];
      for (const call of calls) {
        const ends = call.name === END_TOOL;
        const output = ends
          ? { ok: true, result: "ending" }
          : await this.options
              .runTool(call.name, call.args ?? {})
              .catch(() => ({ ok: false, result: "failed" }));
        if (this.stopped) return;
        // The clinician spoke over the call: the model has dropped it.
        if (this.cancelledCalls.delete(call.id)) continue;
        if (ends) this.ending = true;
        responses.push({ id: call.id, name: call.name, response: { output } });
      }
      if (responses.length) {
        this.send({ toolResponse: { functionResponses: responses } });
        if (this.ending) {
          this.endResponded = true;
          // If the model has nothing to add, do not leave Filly listening.
          setTimeout(() => this.endResponded && this.finish(), END_FALLBACK_MS);
        }
      }
    } finally {
      this.running--;
      if (!this.running) callbacks.onWorking(false);
    }
  }
}

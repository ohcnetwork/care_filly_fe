import {
  type MedispeakSessionHandle,
  openLiveSocket,
} from "@/lib/medispeak-api";

import { fillyLiveInstructions } from "../instructions";
import { clinicianName } from "../user";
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
/**
 * A short utterance that is only a farewell ends the conversation: the model
 * never decides that, since it ended sessions mid-task. Whole utterance, so
 * "say bye to the patient" does not end it.
 */
const FAREWELL =
  /^(?:(?:ok(?:ay)?|alright|thanks?|thank you|so|well|right|yes)[,.!\s]+)*(?:good\s?bye|bye(?:[\s-]?bye)?|see (?:you|ya)(?: (?:later|soon|tomorrow))?|talk to you (?:later|soon)|that(?:'s| is) (?:all|it)(?: for now)?|we(?:'re| are) done|i(?:'m| am) done|that will be all|stop listening|tata|alvida)(?:[,.!\s]+(?:filly|philly|fili|fillie|billy|felly|thanks?|thank you|bye))*[.!\s]*$/i;
const isFarewell = (spoken: string) => FAREWELL.test(spoken.trim());
/** Greeting Filly by name asks for a spoken answer. */
const GREETING =
  /^\s*(?:hey|hay|hi|hello|okay|ok)[,\s]+(?:filly|philly|fili|fillie|billy|felly)\b/i;
const MAX_PENDING_CHUNKS = 600;
/** Silence after a farewell before the conversation ends. */
const FAREWELL_PAUSE_MS = 800;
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
  /** The language picked in Filly's menu; "auto" follows what is spoken. */
  language: string;
  /** Filly's replies are spoken aloud, not only shown. */
  speak: boolean;
  /** The voice chosen for spoken replies; empty for the model's own. */
  voice: string;
  runTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  callbacks: LiveCallbacks;
}

/**
 * One Gemini Live conversation, through Medispeak's relay: the microphone goes
 * up as it is spoken, Filly's replies come down as text, and the model's
 * tool calls run on the page.
 */
export class LiveAgent {
  private socket: WebSocket | null = null;
  private mic: MicStreamer | null = null;
  private player: PcmPlayer | null = null;
  private stopped = false;
  private heard = "";
  private said = "";
  private heardDone = true;
  private running = 0;
  private micMuted = false;
  /** The reply after a plain action (opened a page, clicked) is not shown: the page shows it. */
  private muteReply = false;
  /** This turn's reply is spoken: a brief, or the clinician said Hey Filly. */
  private speakTurn = false;
  /** Audio held until it is known whether this turn's reply is spoken. */
  private pendingAudio: string[] = [];
  private farewellTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly cancelledCalls = new Set<string>();

  constructor(private readonly options: LiveAgentOptions) {}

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
    if (this.options.speak) this.player = new PcmPlayer();
    await this.mic.start((frame) => this.sendAudio(frame));
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.farewellTimer);
    this.mic?.stop();
    this.player?.stop();
    this.player = null;
    this.mic = null;
    this.socket?.close(1000);
    this.socket = null;
  }

  /** Starts a turn from the page, as if the clinician had asked. */
  ask(text: string) {
    if (this.stopped || this.socket?.readyState !== WebSocket.OPEN)
      return false;
    this.heard = "";
    this.heardDone = true;
    this.options.callbacks.onActivity();
    this.send({ realtimeInput: { text } });
    return true;
  }

  /** Muting stops the microphone reaching Google. */
  setMicMuted(muted: boolean) {
    this.micMuted = muted;
    this.mic?.setEnabled(!muted);
    // Tells the server the audio stream paused, so it answers what it already heard.
    if (muted) this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  private async connect(): Promise<WebSocket> {
    // Looked up while the connection opens, and waited for only briefly.
    const name = clinicianName();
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
      socket.onopen = async () => {
        const who = await Promise.race([
          name,
          new Promise<string>((resolve) => setTimeout(() => resolve(""), 400)),
        ]);
        socket.send(
          JSON.stringify({
            setup: {
              systemInstruction: {
                parts: [
                  {
                    text: fillyLiveInstructions(
                      this.options.language,
                      who,
                      this.options.speak,
                    ),
                  },
                ],
              },
              ...(this.options.language !== "auto" && {
                inputLanguage: this.options.language,
              }),
              ...(this.options.speak && { speakReplies: true }),
              ...(this.options.speak &&
                this.options.voice && { voice: this.options.voice }),
              tools: LIVE_TOOLS,
            },
          }),
        );
      };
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
    // Filly's own voice would come back through the microphone.
    if (this.micMuted || !this.socket || this.player?.busy) return;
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
      if (GREETING.test(this.heard)) this.speakThisTurn();
      this.watchForFarewell();
    }
    for (const part of content.modelTurn?.parts ?? []) {
      if (!part.inlineData?.data) continue;
      callbacks.onActivity();
      // A reply the page already answers is never spoken; the others wait
      // for the word that they should be.
      if (!this.player || this.muteReply) continue;
      if (this.speakTurn) this.player.play(part.inlineData.data);
      else if (this.pendingAudio.length < MAX_PENDING_CHUNKS) {
        this.pendingAudio.push(part.inlineData.data);
      }
    }
    if (content.outputTranscription?.text) {
      this.said += content.outputTranscription.text;
    }
    if (content.interrupted) {
      this.said = "";
      this.player?.clear();
      this.pendingAudio = [];
    }
    if (content.turnComplete) {
      this.speakTurn = false;
      this.pendingAudio = [];
      const farewell = isFarewell(this.heard);
      // A silent turn is transcribed as markers such as <no speech>{pause}.
      const said =
        this.muteReply || farewell
          ? ""
          : this.said.replace(/<[^>]*>|\{[^}]*\}/g, "").trim();
      this.muteReply = false;
      if (said) callbacks.onSaid(said);
      this.said = "";
      this.heardDone = true;
      if (farewell) this.finish();
    }
  }

  /** Speaks this turn's reply, with what was held back. */
  private speakThisTurn() {
    if (this.speakTurn) return;
    this.speakTurn = true;
    for (const chunk of this.pendingAudio) this.player?.play(chunk);
    this.pendingAudio = [];
  }

  /** The transcript can land after the reply, so a goodbye is caught as it is heard. */
  private watchForFarewell() {
    clearTimeout(this.farewellTimer);
    if (!isFarewell(this.heard)) return;
    this.muteReply = true;
    this.player?.clear();
    this.farewellTimer = setTimeout(() => this.finish(), FAREWELL_PAUSE_MS);
  }

  /** Ends the conversation. */
  private finish() {
    if (this.stopped) return;
    setTimeout(() => {
      if (this.stopped) return;
      this.stop();
      this.options.callbacks.onEnded();
    }, 300);
  }

  private async onToolCalls(calls: FunctionCall[]) {
    const { callbacks } = this.options;
    callbacks.onActivity();
    this.running++;
    callbacks.onWorking(true);
    try {
      const responses = [];
      // Reading the page is a brief: its reply is spoken.
      if (
        calls.some(
          (call) => call.name === "read_page" || call.name === "read_tabs",
        )
      )
        this.speakThisTurn();
      for (const call of calls) {
        const output = await this.options
          .runTool(call.name, call.args ?? {})
          .catch(() => ({ ok: false, result: "failed" }));
        if (this.stopped) return;
        // The clinician spoke over the call: the model has dropped it.
        if (this.cancelledCalls.delete(call.id)) continue;
        responses.push({ id: call.id, name: call.name, response: { output } });
      }
      if (responses.length) {
        // Only plain actions that worked stay silent; a look, a lookup or a
        // failure is followed by what the clinician needs to hear.
        this.muteReply = responses.every(
          ({ response }) => !!(response.output as { note?: string }).note,
        );
        this.send({ toolResponse: { functionResponses: responses } });
      }
    } finally {
      this.running--;
      if (!this.running) callbacks.onWorking(false);
    }
  }
}

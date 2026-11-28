import { type AudioDevices, type AudioInput, type AudioOutput } from "./audio.js";
import { EventBus, type Logger } from "./events.js";
import { type ServerEvent } from "./protocol.js";
import type { WebSocketFactory } from "./session.js";
/** @internal `code` if it is a language code, else a `ConfigurationError`. */
export declare function languageCode(code: string, name: string): string;
/** @internal The source language as sent: `null` to detect it. */
export declare function sourceCode(code: string | undefined): string | null;
/**
 * @internal What an interpreter's server events mean, on either transport:
 * what was heard, its translation as it comes and once said, the recording
 * disclosure and errors, as the SDK's own events.
 */
export declare class InterpreterReader {
    private readonly bus;
    sessionId: string | null;
    private recorded;
    private disclosure;
    private readonly said;
    private readonly began;
    constructor(bus: EventBus);
    /** A translation is being made. */
    get busy(): boolean;
    emit(event: Record<string, unknown>): void;
    /**
     * Take in one server event and emit what it means. Returns its type, for
     * what is the transport's own (audio, how a call ends). A translation's
     * text is built from its deltas: Nur sends one `transcript.done` for each
     * sentence, never one for the whole reply.
     */
    read(event: ServerEvent): string;
}
/** @internal What an interpreter needs from the client that opens it. */
export interface InterpreterHost {
    readonly model: string;
    readonly logger: Logger;
    readonly webSocket: WebSocketFactory;
    /** The translations WebSocket's URL for `query`, with a fresh ticket. */
    url(query: URLSearchParams): Promise<string>;
    resolveVoice(voice: string): Promise<string | null>;
}
export interface InterpreterOptions {
    /** The language to interpret into: a BCP 47 code such as `"es"` or `"ar-EG"`. */
    language: string;
    /** The language spoken. Leave it out (or `"auto"`) to detect it sentence by sentence. */
    sourceLanguage?: string;
    /** A voice id (`ev_…`) or a voice's name in your library. */
    voice?: string;
    /** Refinements such as register or terminology ("Keep product names in English."). */
    instructions?: string;
    /** Text alone, for subtitles: no speech, so translations arrive sooner. */
    textOnly?: boolean;
    /** Speech to interpret, in real time; or send it yourself with `sendAudio()`. */
    input?: AudioInput;
    /** Where the translation plays; it also arrives as `audio.output.chunk` events. */
    output?: AudioOutput;
    /** An input and an output together. */
    audio?: AudioDevices;
    connectTimeoutMs?: number;
}
/**
 * A live interpreter over a WebSocket. Make one with `nur.interpreter()`.
 *
 * `transcript.final` is what was heard, in the speaker's language;
 * `response.text.delta` and `response.completed` are its translation;
 * `audio.output.chunk` is the translation spoken, 16-bit PCM at 24 kHz;
 * `session.ended` comes once, however it ends.
 */
export declare class Interpreter {
    private readonly host;
    private readonly options;
    readonly events: EventBus;
    language: string;
    sourceLanguage: string | null;
    private readonly input;
    private readonly output;
    private readonly reader;
    private readonly outResampler;
    private readonly sendResamplers;
    private socket;
    private starting;
    private ready;
    private ended;
    private closing;
    private listening;
    private readonly endedPromise;
    private markEnded;
    private settle;
    private configuration;
    constructor(host: InterpreterHost, options: InterpreterOptions);
    /** Subscribe to this interpreter's events. Returns a function that unsubscribes. */
    get on(): EventBus["on"];
    /** The next event matching a pattern, or a rejection after `timeoutMs`. */
    get wait(): EventBus["wait"];
    /** The session's id, once the gateway has said it. */
    get sessionId(): string | null;
    /** Connect, and resolve once the interpreter is listening. */
    start(): Promise<this>;
    private open;
    /**
     * Interpret until the input runs out (and its last translation has
     * played) or the session ends. Without an input, until you close it.
     */
    run(): Promise<void>;
    /** Hang up. `session.ended` follows with reason `closed`. */
    close(): void;
    /** Speech you capture yourself: 16-bit mono PCM, sent at the pace it was recorded. */
    sendAudio(pcm: Uint8Array, sampleRate?: number): void;
    /** Have `text` interpreted and spoken, as if someone had said it. */
    translate(text: string): void;
    /** Interpret into another language, or from another, from the next sentence on. `"auto"` detects the source again. */
    setLanguages(languages: {
        language?: string;
        sourceLanguage?: string;
    }): void;
    private receive;
    private listen;
    /** Wait for a translation still being made, then for it to play. */
    private finishSpeaking;
    private send;
    private requireLive;
    private finish;
}
//# sourceMappingURL=interpreter.d.ts.map
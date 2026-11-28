// Live translation: someone speaks, and a beat later Nur says it in another
// language.
//
// On a server (Node 22+, Deno, Bun), over a WebSocket:
//
//     const interpreter = nur.interpreter({ language: "ar-EG", sourceLanguage: "en" });
//     interpreter.on("transcript.final", (event) => console.log("heard:", event.text));
//     interpreter.on("response.completed", (event) => console.log("said:", event.text));
//     interpreter.on("audio.output.chunk", (event) => line.play(event.pcm));   // 24 kHz PCM
//     await interpreter.start();
//     line.onAudio((pcm) => interpreter.sendAudio(pcm, 8_000));
//
// In a page, open one over WebRTC instead: `interpret(join)` from
// `@eesi/sdk/browser`, with a secret from `nur.translationSecret()`.

import { type AudioDevices, type AudioInput, type AudioOutput, base64ToBytes, bytesToBase64, Resampler } from "./audio.js";
import { ConfigurationError, RealtimeConnectionError, SessionClosedError } from "./errors.js";
import { EventBus, type Logger, type NurEvent } from "./events.js";
import { appendAudio, canonicalType, errorOf, INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE, responseIdOf, type ServerEvent, userText } from "./protocol.js";
import type { WebSocketFactory, WebSocketLike } from "./session.js";

/** A language as the API takes it: a BCP 47 code such as `es`, `pt-BR` or `ar-EG`. */
const LANGUAGE_CODE = /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8}){0,3}$/;

/** How long `run()` waits, once the input has run out, for the last translation to finish and play. */
const FINISH_TIMEOUT_MS = 30_000;

/** @internal `code` if it is a language code, else a `ConfigurationError`. */
export function languageCode(code: string, name: string): string {
    if (typeof code !== "string" || !LANGUAGE_CODE.test(code)) {
        throw new ConfigurationError(`${name} is a language code such as "es" or "ar-EG", not ${JSON.stringify(code)}.`);
    }
    return code;
}

/** @internal The source language as sent: `null` to detect it. */
export function sourceCode(code: string | undefined): string | null {
    return code === undefined || code === "auto" ? null : languageCode(code, "sourceLanguage");
}

/**
 * @internal What an interpreter's server events mean, on either transport:
 * what was heard, its translation as it comes and once said, the recording
 * disclosure and errors, as the SDK's own events.
 */
export class InterpreterReader {
    sessionId: string | null = null;
    private recorded = false;
    private disclosure: string | null = null;
    private readonly said = new Map<string, string>();
    private readonly began = Date.now();

    constructor(private readonly bus: EventBus) {}

    /** A translation is being made. */
    get busy(): boolean {
        return this.said.size > 0;
    }

    emit(event: Record<string, unknown>): void {
        this.bus.emit({ at: (Date.now() - this.began) / 1000, sessionId: this.sessionId, playerId: null, ...event } as unknown as NurEvent);
    }

    /**
     * Take in one server event and emit what it means. Returns its type, for
     * what is the transport's own (audio, how a call ends). A translation's
     * text is built from its deltas: Nur sends one `transcript.done` for each
     * sentence, never one for the whole reply.
     */
    read(event: ServerEvent): string {
        const kind = canonicalType(event.type);
        const id = responseIdOf(event);
        if (kind === "eesi.recording_disclosure") {
            const told = (event.disclosure ?? {}) as { recorded?: unknown; text?: unknown };
            this.recorded = told.recorded === true;
            this.disclosure = this.recorded && typeof told.text === "string" ? told.text : null;
        } else if (kind === "eesi.session") {
            if (typeof event.session_id === "string") this.sessionId = event.session_id;
        } else if (kind === "session.created") {
            this.emit({ type: "session.started", model: "nur-v1", resumed: false, recorded: this.recorded, disclosure: this.disclosure });
        } else if (kind === "conversation.item.input_audio_transcription.completed") {
            const text = typeof event.transcript === "string" ? event.transcript.trim() : "";
            if (text) this.emit({ type: "transcript.final", text, itemId: typeof event.item_id === "string" ? event.item_id : null, turns: [] });
        } else if (kind === "response.created") {
            this.said.set(id, "");
            this.emit({ type: "response.started", responseId: id });
        } else if (kind === "response.output_audio_transcript.delta" || kind === "response.output_text.delta") {
            if (typeof event.delta === "string" && event.delta) {
                this.said.set(id, (this.said.get(id) ?? "") + event.delta);
                this.emit({ type: "response.text.delta", responseId: id, text: event.delta });
            }
        } else if (kind === "response.done") {
            const text = (this.said.get(id) ?? "").trim();
            this.said.delete(id);
            if (text) this.emit({ type: "response.completed", responseId: id, text, latency: null });
        } else if (kind === "error") {
            this.emit({ type: "error", ...errorOf(event) });
        }
        return kind;
    }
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
export class Interpreter {
    readonly events: EventBus;
    language: string;
    sourceLanguage: string | null;
    private readonly input: AudioInput | null;
    private readonly output: AudioOutput | null;
    private readonly reader: InterpreterReader;
    private readonly outResampler: Resampler | null;
    private readonly sendResamplers = new Map<number, Resampler>();
    private socket: WebSocketLike | null = null;
    private starting: Promise<this> | null = null;
    private ready = false;
    private ended = false;
    private closing = false;
    private listening: Promise<void> | null = null;
    private readonly endedPromise: Promise<void>;
    private markEnded!: () => void;
    private settle: { resolve: () => void; reject: (error: Error) => void } | null = null;
    private configuration: Record<string, unknown> = {};

    constructor(
        private readonly host: InterpreterHost,
        private readonly options: InterpreterOptions,
    ) {
        this.language = languageCode(options.language, "language");
        this.sourceLanguage = sourceCode(options.sourceLanguage);
        this.input = options.input ?? options.audio?.input ?? null;
        this.output = options.output ?? options.audio?.output ?? null;
        this.events = new EventBus(host.logger);
        this.reader = new InterpreterReader(this.events);
        this.outResampler = this.output && this.output.sampleRate !== OUTPUT_SAMPLE_RATE ? new Resampler(OUTPUT_SAMPLE_RATE, this.output.sampleRate) : null;
        this.endedPromise = new Promise((resolve) => {
            this.markEnded = resolve;
        });
    }

    /** Subscribe to this interpreter's events. Returns a function that unsubscribes. */
    get on(): EventBus["on"] {
        return this.events.on.bind(this.events);
    }

    /** The next event matching a pattern, or a rejection after `timeoutMs`. */
    get wait(): EventBus["wait"] {
        return this.events.wait.bind(this.events);
    }

    /** The session's id, once the gateway has said it. */
    get sessionId(): string | null {
        return this.reader.sessionId;
    }

    /** Connect, and resolve once the interpreter is listening. */
    start(): Promise<this> {
        // However a start fails, the interpreter ends: session.ended once, devices closed.
        this.starting ??= this.open().catch((error: unknown) => {
            this.close();
            throw error;
        });
        return this.starting;
    }

    private async open(): Promise<this> {
        const output: Record<string, unknown> = { language: this.language, format: { type: "audio/pcm", rate: OUTPUT_SAMPLE_RATE } };
        if (this.options.voice) output.voice = await this.host.resolveVoice(this.options.voice);
        this.configuration = { type: "translation", audio: { input: { language: this.sourceLanguage ?? "auto" }, output } };
        if (this.options.instructions) this.configuration.instructions = this.options.instructions;
        if (this.options.textOnly) this.configuration.output_modalities = ["text"];
        const query = new URLSearchParams({ model: this.host.model, language: this.language, source: "sdk" });
        if (this.sourceLanguage) query.set("source_language", this.sourceLanguage);
        const url = await this.host.url(query);
        if (this.ended) throw new SessionClosedError("The interpreter was closed before it started.");
        const opened = new Promise<void>((resolve, reject) => {
            this.settle = { resolve, reject };
        });
        const socket = this.host.webSocket(url);
        this.socket = socket;
        socket.onmessage = ({ data }) => this.receive(String(data));
        socket.onclose = ({ code, reason }) => this.finish(code, reason || null);
        socket.onerror = () => undefined;
        const timer = setTimeout(
            () => this.settle?.reject(new RealtimeConnectionError("The interpreter did not start in time.", { kind: "unavailable" })),
            this.options.connectTimeoutMs ?? 20_000,
        );
        try {
            await opened;
        } finally {
            clearTimeout(timer);
        }
        if (this.input) this.listening = this.listen(this.input);
        return this;
    }

    /**
     * Interpret until the input runs out (and its last translation has
     * played) or the session ends. Without an input, until you close it.
     */
    async run(): Promise<void> {
        await this.start();
        if (this.listening) {
            await Promise.race([this.listening, this.endedPromise]);
            if (!this.ended) {
                await this.finishSpeaking();
                this.close();
            }
        }
        await this.endedPromise;
    }

    /** Hang up. `session.ended` follows with reason `closed`. */
    close(): void {
        this.closing = true;
        if (this.socket && this.socket.readyState < 2) this.socket.close(1000, "closed");
        this.finish(1000, null);
    }

    /** Speech you capture yourself: 16-bit mono PCM, sent at the pace it was recorded. */
    sendAudio(pcm: Uint8Array, sampleRate: number = INPUT_SAMPLE_RATE): void {
        this.requireLive();
        let audio = pcm;
        if (sampleRate !== INPUT_SAMPLE_RATE) {
            let resampler = this.sendResamplers.get(sampleRate);
            if (!resampler) this.sendResamplers.set(sampleRate, (resampler = new Resampler(sampleRate, INPUT_SAMPLE_RATE)));
            audio = resampler.process(pcm);
        }
        if (audio.byteLength) this.send(appendAudio(bytesToBase64(audio)));
    }

    /** Have `text` interpreted and spoken, as if someone had said it. */
    translate(text: string): void {
        this.requireLive();
        this.send(userText(text));
        this.send({ type: "response.create" });
    }

    /** Interpret into another language, or from another, from the next sentence on. `"auto"` detects the source again. */
    setLanguages(languages: { language?: string; sourceLanguage?: string }): void {
        this.requireLive();
        const audio: Record<string, unknown> = {};
        if (languages.language !== undefined) {
            this.language = languageCode(languages.language, "language");
            audio.output = { language: this.language };
        }
        if (languages.sourceLanguage !== undefined) {
            this.sourceLanguage = sourceCode(languages.sourceLanguage);
            audio.input = { language: this.sourceLanguage ?? "auto" };
        }
        if (Object.keys(audio).length) this.send({ type: "session.update", session: { type: "translation", audio } });
    }

    private receive(data: string): void {
        if (this.ended) return;
        let event: ServerEvent;
        try {
            event = JSON.parse(data) as ServerEvent;
        } catch {
            return;
        }
        if (!event || typeof event.type !== "string") return;
        const kind = this.reader.read(event);
        if (kind === "session.created") {
            this.send({ type: "session.update", session: this.configuration });
        } else if (kind === "session.updated" && !this.ready) {
            this.ready = true;
            this.settle?.resolve();
        } else if (kind === "response.output_audio.delta" && typeof event.delta === "string" && event.delta) {
            const pcm = base64ToBytes(event.delta);
            this.output?.play(this.outResampler ? this.outResampler.process(pcm) : pcm);
            this.reader.emit({ type: "audio.output.chunk", responseId: responseIdOf(event), pcm, sampleRate: OUTPUT_SAMPLE_RATE });
        }
    }

    private async listen(input: AudioInput): Promise<void> {
        const resampler = input.sampleRate === INPUT_SAMPLE_RATE ? null : new Resampler(input.sampleRate, INPUT_SAMPLE_RATE);
        try {
            for await (const frame of input.frames()) {
                if (this.ended) return;
                const pcm = resampler ? resampler.process(frame) : frame;
                if (pcm.byteLength) this.send(appendAudio(bytesToBase64(pcm)));
            }
        } catch (error) {
            if (!this.ended) this.reader.emit({ type: "error", message: `The input failed: ${error instanceof Error ? error.message : String(error)}`, code: "sdk_task_failed" });
        }
    }

    /** Wait for a translation still being made, then for it to play. */
    private async finishSpeaking(): Promise<void> {
        const deadline = Date.now() + FINISH_TIMEOUT_MS;
        while (Date.now() < deadline && !this.ended) {
            const playing = (this.output?.bufferedSeconds() ?? 0) > 0;
            if (!this.reader.busy && !playing) return;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }

    private send(event: Record<string, unknown>): void {
        if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(event));
    }

    private requireLive(): void {
        if (!this.ready || this.ended) throw new SessionClosedError("The interpreter is not running: start() it first, or open another.");
    }

    private finish(code: number, message: string | null): void {
        if (this.ended) return;
        this.ended = true;
        const reason = this.closing ? "closed" : code === 1000 ? "server_closed" : "connection_lost";
        if (!this.ready) {
            const detail = message ? `: ${message}` : "";
            this.settle?.reject(
                new RealtimeConnectionError(`The interpreter closed before it was ready (code ${code}${detail}).`, { code, kind: code === 1008 ? "at-limit" : "dropped" }),
            );
        }
        this.reader.emit({ type: "session.ended", reason, code, message });
        this.events.close();
        for (const device of new Set([this.input, this.output])) {
            try {
                device?.close?.();
            } catch (error) {
                this.host.logger.error("closing an audio device failed", error);
            }
        }
        this.markEnded();
    }
}

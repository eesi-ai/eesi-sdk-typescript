import type { InterpreterJoin } from "../nur/client.js";
import { EventBus, type Logger } from "../nur/events.js";
export interface InterpretOptions {
    /** A specific microphone: a `deviceId` from `navigator.mediaDevices.enumerateDevices()`. */
    deviceId?: string;
    /** The browser's echo cancellation. Default true; on a speaker the interpreter would otherwise hear itself. */
    echoCancellation?: boolean;
    /** Default true. */
    noiseSuppression?: boolean;
    /** Default true. */
    autoGainControl?: boolean;
    /** Where the translation plays. Default: an `Audio` element of its own. */
    element?: HTMLAudioElement;
    logger?: Logger;
}
/** A live interpreter on this page. */
export interface PageInterpreter {
    /**
     * `transcript.final` is what was heard, in the speaker's language;
     * `response.text.delta` and `response.completed` are its translation;
     * `session.ended` comes once, however it ends.
     */
    readonly on: EventBus["on"];
    readonly wait: EventBus["wait"];
    readonly peer: RTCPeerConnection;
    readonly element: HTMLAudioElement;
    readonly stream: MediaStream;
    /** Interpret into another language, or from another, from the next sentence on. `"auto"` detects the source again. */
    setLanguages(languages: {
        language?: string;
        sourceLanguage?: string;
    }): void;
    /** Stop listening for a while without hanging up. */
    setMuted(muted: boolean): void;
    /** Hang up, and release the microphone. */
    close(): void;
}
/** Open the interpreter a translation secret prepared, and resolve once the call is up. A secret works once. */
export declare function interpret(join: InterpreterJoin, options?: InterpretOptions): Promise<PageInterpreter>;
//# sourceMappingURL=interpret.d.ts.map
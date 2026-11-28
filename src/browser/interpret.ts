// Live translation in a web page: the microphone in, the translation out of
// the speakers, a beat behind, over WebRTC.
//
// Your server mints the secret with its key and sends the page its join:
//
//     const secret = await nur.translationSecret({ language: "ar-EG", sourceLanguage: "en" });
//     res.json(secret.join);
//
// The page opens the interpreter with it, after a click (browsers start
// audio only then):
//
//     import { interpret } from "@eesi/sdk/browser";
//
//     const join = await (await fetch("/api/interpreter", { method: "POST" })).json();
//     const interpreter = await interpret(join);
//     interpreter.on("transcript.final", (event) => showHeard(event.text));
//     interpreter.on("response.completed", (event) => showSaid(event.text));
//     stopButton.onclick = () => interpreter.close();
//
// The browser cancels the echo of the translation, so the interpreter does
// not hear itself on a speaker.

import type { InterpreterJoin } from "../nur/client.js";
import { AuthenticationError, RealtimeConnectionError } from "../nur/errors.js";
import { EventBus, type Logger, type NurEvent } from "../nur/events.js";
import { canonicalType, errorOf, responseIdOf, type ServerEvent } from "../nur/protocol.js";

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
export interface Interpreter {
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
    setLanguages(languages: { language?: string; sourceLanguage?: string }): void;
    /** Stop listening for a while without hanging up. */
    setMuted(muted: boolean): void;
    /** Hang up, and release the microphone. */
    close(): void;
}

/** Open the interpreter a translation secret prepared, and resolve once the call is up. A secret works once. */
export async function interpret(join: InterpreterJoin, options: InterpretOptions = {}): Promise<Interpreter> {
    const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!devices?.getUserMedia) throw new Error("This page cannot use the microphone: it needs https (or localhost) and a browser that allows it.");
    const logger: Logger = options.logger ?? { warn: (...args) => console.warn("[eesi]", ...args), error: (...args) => console.error("[eesi]", ...args) };
    const bus = new EventBus(logger);
    const began = Date.now();
    let sessionId: string | null = null;
    const stamp = () => ({ at: (Date.now() - began) / 1000, sessionId, playerId: null });
    const emit = (event: Record<string, unknown>) => bus.emit({ ...stamp(), ...event } as unknown as NurEvent);

    const stream = await devices.getUserMedia({
        audio: {
            deviceId: options.deviceId ? { exact: options.deviceId } : undefined,
            channelCount: 1,
            echoCancellation: options.echoCancellation ?? true,
            noiseSuppression: options.noiseSuppression ?? true,
            autoGainControl: options.autoGainControl ?? true,
        },
    });
    const peer = new RTCPeerConnection({ iceServers: join.iceServers });
    const element = options.element ?? new Audio();
    element.autoplay = true;
    peer.ontrack = (event) => {
        element.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    };
    for (const track of stream.getAudioTracks()) peer.addTrack(track, stream);
    const channel = peer.createDataChannel("oai-events");

    let ended = false;
    const end = (reason: string, code: number | null = null, message: string | null = null) => {
        if (ended) return;
        ended = true;
        for (const track of stream.getTracks()) track.stop();
        element.srcObject = null;
        // Closing at once can lose the last message on the channel.
        setTimeout(() => peer.close(), 100);
        emit({ type: "session.ended", reason, code, message });
    };
    peer.onconnectionstatechange = () => {
        if (peer.connectionState === "failed") end("connection_lost");
    };
    channel.onclose = () => end("connection_lost");

    let recorded = false;
    let disclosure: string | null = null;
    const said = new Map<string, string>();
    channel.onmessage = ({ data }) => {
        if (ended) return;
        let event: ServerEvent;
        try {
            event = JSON.parse(String(data)) as ServerEvent;
        } catch {
            return;
        }
        if (!event || typeof event.type !== "string") return;
        const kind = canonicalType(event.type);
        const id = responseIdOf(event);
        if (kind === "eesi.recording_disclosure") {
            const told = (event.disclosure ?? {}) as { recorded?: unknown; text?: unknown };
            recorded = told.recorded === true;
            disclosure = recorded && typeof told.text === "string" ? told.text : null;
        } else if (kind === "eesi.session") {
            if (typeof event.session_id === "string") sessionId = event.session_id;
        } else if (kind === "session.created") {
            emit({ type: "session.started", model: "nur-v1", resumed: false, recorded, disclosure });
        } else if (kind === "eesi.transport.close") {
            const code = typeof event.code === "number" ? event.code : null;
            end(code === 1000 ? "server_closed" : "connection_lost", code, typeof event.reason === "string" ? event.reason : null);
        } else if (kind === "conversation.item.input_audio_transcription.completed") {
            const text = typeof event.transcript === "string" ? event.transcript.trim() : "";
            if (text) emit({ type: "transcript.final", text, itemId: typeof event.item_id === "string" ? event.item_id : null, turns: [] });
        } else if (kind === "response.created") {
            said.set(id, "");
            emit({ type: "response.started", responseId: id });
        } else if (kind === "response.output_audio_transcript.delta" || kind === "response.output_text.delta") {
            if (typeof event.delta === "string" && event.delta) {
                said.set(id, (said.get(id) ?? "") + event.delta);
                emit({ type: "response.text.delta", responseId: id, text: event.delta });
            }
        } else if (kind === "response.done") {
            const text = (said.get(id) ?? "").trim();
            said.delete(id);
            if (text) emit({ type: "response.completed", responseId: id, text, latency: null });
        } else if (kind === "error") {
            emit({ type: "error", ...errorOf(event) });
        } else if (kind === "eesi.hangup") {
            end("hangup", null, typeof event.reason === "string" ? event.reason : null);
        }
    };

    try {
        await peer.setLocalDescription(await peer.createOffer());
        await gathered(peer, 2_000);
        const response = await fetch(join.callsUrl, {
            method: "POST",
            headers: { Authorization: `Bearer ${join.token}`, "Content-Type": "application/sdp" },
            body: peer.localDescription?.sdp ?? "",
        });
        const answer = await response.text();
        if (response.status === 401 || response.status === 403) throw new AuthenticationError(`The interpreter's secret was refused (HTTP ${response.status}); a secret works once, so ask your server for another.`);
        if (!response.ok) throw new RealtimeConnectionError(`The interpreter could not start (HTTP ${response.status}): ${answer.slice(0, 200)}`, { kind: response.status === 429 ? "at-limit" : "unavailable" });
        await peer.setRemoteDescription({ type: "answer", sdp: answer });
    } catch (error) {
        ended = true;
        for (const track of stream.getTracks()) track.stop();
        peer.close();
        throw error;
    }
    return {
        on: bus.on.bind(bus),
        wait: bus.wait.bind(bus),
        peer,
        element,
        stream,
        setLanguages({ language, sourceLanguage }) {
            const audio: Record<string, unknown> = {};
            if (language) audio.output = { language };
            if (sourceLanguage) audio.input = { language: sourceLanguage };
            if (channel.readyState === "open" && Object.keys(audio).length) {
                channel.send(JSON.stringify({ type: "session.update", session: { type: "translation", audio } }));
            }
        },
        setMuted(muted) {
            for (const track of stream.getAudioTracks()) track.enabled = !muted;
        },
        close() {
            if (channel.readyState === "open") channel.send(JSON.stringify({ type: "eesi.transport.close", code: 1000, reason: "" }));
            end("closed", 1000);
        },
    };
}

/** Wait for ICE candidates, so the offer carries them, for at most `ms`. */
function gathered(peer: RTCPeerConnection, ms: number): Promise<void> {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        peer.addEventListener("icegatheringstatechange", () => {
            if (peer.iceGatheringState === "complete") {
                clearTimeout(timer);
                resolve();
            }
        });
    });
}

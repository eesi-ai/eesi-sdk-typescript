import { EESIClient, type EESIFetch } from "../client.js";
import { Character, type CharacterOptions } from "./character.js";
import type { Logger } from "./events.js";
import { Interpreter, type InterpreterOptions } from "./interpreter.js";
import { type Player } from "./multiplayer.js";
import type { Proactive } from "./proactive.js";
import { type Transport, type WebSocketFactory } from "./session.js";
import type { AnyTool } from "./tools.js";
export declare const DEFAULT_BASE_URL = "https://api.eesi.ai";
export declare const DEFAULT_MODEL = "nur-v1";
export interface NurClientOptions {
    /** Defaults to `EESI_API_KEY`. */
    apiKey?: string;
    /** Defaults to `EESI_API_URL`, then https://api.eesi.ai. */
    baseUrl?: string;
    /** The realtime model characters run on. */
    model?: string;
    /** The players' timezone (IANA), so the character knows the time of day. Defaults to this machine's. */
    timezone?: string | null;
    logger?: Logger;
    fetch?: EESIFetch;
    /** How to open a WebSocket, where the platform has none (`(url) => new WebSocket(url)` with the `ws` package). */
    webSocket?: WebSocketFactory;
    /**
     * An API key in a web page is readable by everyone who opens it. Mint
     * client secrets on your server instead; set this only for local tools.
     */
    dangerouslyAllowBrowser?: boolean;
}
export interface Voice {
    id: string;
    name: string;
    isBuiltin: boolean;
    status: string;
    language: string | null;
    gender: string | null;
    category: string | null;
    description: string | null;
}
/**
 * A voice described in words, created once in your organization's library
 * and reused by name. `description` is plain words in any language ("a calm
 * older man with a deep voice"), or the voice-design vocabulary
 * ("male, elderly, low pitch, british accent").
 */
export interface VoiceDesign {
    readonly name: string;
    readonly description: string;
    readonly language?: string;
}
/** What a client secret can stop the client from changing. */
export type LockName = "instructions" | "tools" | "voice" | "turn_detection" | "context" | "conversation";
export interface ClientSecretOptions {
    /** Whose memories the session starts with: your id for the player. */
    playerId?: string;
    playerName?: string;
    /** The people sharing the conversation (several on one microphone). */
    players?: Array<Player | string> | Record<string, string>;
    /** Pin the session to one language: a code ("ar-EG") or a name. */
    language?: string;
    /** The session's starting live state (its `scene` block). */
    context?: Record<string, unknown>;
    /** Extra instructions for this session only. */
    instructions?: string;
    greeting?: boolean | string;
    /** How long the secret can be redeemed, 10 to 600 seconds. Default 60. The session itself lasts as long as any. */
    expiresInSeconds?: number;
    /**
     * What the client may not change. By default the instructions and tools.
     * `"context"` makes the state you pass here final; `"conversation"` makes
     * the replies the client asks for plain and lets it add only the player's
     * own messages and tool results. `"all"` locks everything.
     */
    lock?: LockName[] | "all";
    /**
     * Open a server control channel too, and steer the session from your
     * server with `character.control(secret)`: live state, tools, cues,
     * remarks, memory, while the client only plays and records audio. Tool
     * calls are then your server's (`true` or `"server"`); `"client"` leaves them to the client.
     */
    control?: boolean | "server" | "client";
    /** The longest the call may last, in seconds. It ends with `eesi.hangup` (reason `max_duration`). */
    maxDurationSeconds?: number;
    /** Hang up after this many seconds with nobody speaking, typing or being answered (`eesi.hangup`, reason `silence`). */
    silenceHangupSeconds?: number;
    /** Post each reply and the session's end to your server, signed with `secret` (check it with `verifyWebhook` from `@eesi/sdk/node`). */
    webhook?: {
        url: string;
        secret: string;
    };
    /** Your own tags (up to 16), echoed in every webhook post. */
    metadata?: Record<string, string>;
    /** false: the session is never used to train, evaluate or improve any model. Default true. */
    train?: boolean;
    /** false: no recording or transcript is kept after the session. Default true. */
    record?: boolean;
}
/**
 * Everything a player's client needs to join a session, and nothing it must
 * not have. JSON-safe: send it to the client as it is, and pass it to
 * `joinSession()` there.
 */
export interface JoinInfo {
    /** The WebSocket URL to open, as it is. It works once, until `expiresAt`. */
    url: string;
    /** The same one-use secret, for a WebRTC client: POST the SDP offer to `callsUrl` with `Authorization: Bearer <token>`. */
    token: string;
    /** Where a WebRTC client posts its offer. */
    callsUrl: string;
    /** Seconds since the epoch. */
    expiresAt: number;
    character: string;
    model: string;
    /** What the client does about replies: nothing (`natural`), ask after each turn (`app`), or only when its code says (`director`). */
    turnTaking: "natural" | "app" | "director";
    /** Who answers tool calls. */
    tools: "client" | "server";
    /** Your server steers this session over a control channel. */
    controlled: boolean;
    /** The greeting's instructions, when the client opens the conversation. */
    greeting: string | null;
    /** Idle remarks the client asks for, when it does. */
    proactive: Proactive | null;
    outputSampleRate: 16_000 | 24_000;
    playerId: string | null;
    playerName: string | null;
}
/** A one-use credential that opens a session already configured as a character, for a client that holds no key. */
export interface ClientSecret {
    /** The credential. Spent by the first socket that presents it. */
    value: string;
    /** The WebSocket to open as it is; it carries `value`. */
    url: string;
    /** When `value` stops opening sockets, in seconds since the epoch. */
    expiresAt: number;
    /** The session as bound: instructions, voice, tools, turn detection. */
    session: Record<string, unknown>;
    /** What the client may not change. */
    lock: LockName[];
    /** The control channel, when minted with `control`. Never give it to the client; it is no use to one. */
    controlId: string | null;
    controlTools: "server" | "client" | null;
    playerId: string | null;
    playerName: string | null;
    players: Player[];
    language: string | null;
    /** What to send the player's client. */
    join: JoinInfo;
}
/** A relay server for a WebRTC peer connection, as `RTCPeerConnection` takes it. */
export interface IceServer {
    urls: string | string[];
    username?: string;
    credential?: string;
}
/** What any client secret may carry beside its session. */
type SecretTerms = Pick<ClientSecretOptions, "maxDurationSeconds" | "silenceHangupSeconds" | "webhook" | "metadata" | "train" | "record">;
export interface TranslationSecretOptions extends SecretTerms {
    /** The language to interpret into: a BCP 47 code such as `"es"` or `"ar-EG"`. */
    language: string;
    /** The language spoken. Leave it out (or `"auto"`) to detect it sentence by sentence. */
    sourceLanguage?: string;
    /** A voice id (`ev_…`) or a voice's name in your library. A cloned voice lets listeners hear the speaker. */
    voice?: string;
    /** Refinements such as register or terminology ("Keep product names in English."). */
    instructions?: string;
    /** How long the secret can be redeemed, 10 to 600 seconds. Default 60. */
    expiresInSeconds?: number;
    /** What the device may not change: `["instructions", "voice"]` keeps your setup. */
    lock?: LockName[] | "all";
}
/**
 * What a browser or an app needs to open the interpreter, and nothing it must
 * not have. JSON-safe: send it as it is, and pass it to `interpret()` from
 * `@eesi/sdk/browser` there.
 */
export interface InterpreterJoin {
    /** Where the device posts its WebRTC offer, with `Authorization: Bearer <token>`. */
    callsUrl: string;
    /** The one-use secret. */
    token: string;
    /** Relay servers for the peer connection. */
    iceServers: IceServer[];
    /** The translations WebSocket, for a client that streams PCM instead. It carries `token`. */
    url: string;
    /** Seconds since the epoch. */
    expiresAt: number;
    language: string;
    sourceLanguage: string | null;
}
/** A one-use credential that opens one interpreter, for a device that holds no key. */
export interface TranslationSecret {
    value: string;
    expiresAt: number;
    /** The session as bound. */
    session: Record<string, unknown>;
    lock: LockName[];
    /** What to send the device. */
    join: InterpreterJoin;
}
/** Characters on Nur. */
export declare class NurClient {
    readonly baseUrl: string;
    readonly realtimeUrl: string;
    readonly model: string;
    readonly timezone: string | null;
    readonly logger: Logger;
    /** The full EESI REST API, with this client's key. */
    readonly rest: EESIClient;
    private readonly http;
    private readonly webSocket;
    private voiceCache;
    private voicesLoading;
    constructor(options?: NurClientOptions);
    /** Any character: a persona and options, or a `preset`. */
    character(options: CharacterOptions): Character;
    /** A character who lives in your game's world (preset `npc`). */
    npc(options: CharacterOptions): Character;
    /** An NPC several players talk to, keeping its story straight between them (preset `multiplayer_npc`, with a party log). */
    multiplayerNpc(options: CharacterOptions): Character;
    /** A personal companion with long memory, who checks in after a quiet stretch (preset `companion`). */
    companion(options: CharacterOptions): Character;
    /** An interactive storyteller (preset `storyteller`). */
    storyteller(options: CharacterOptions): Character;
    /** A support agent that answers only from its knowledge and tools (preset `support_agent`). */
    supportAgent(options: CharacterOptions): Character;
    /** A plain voice assistant (preset `assistant`). */
    assistant(options: CharacterOptions): Character;
    /**
     * A character saved with `character.toJSON()` (by either SDK). Functions
     * are not saved: pass its `tools` again.
     */
    loadCharacter(saved: string | Record<string, unknown>, options?: {
        tools?: Array<AnyTool>;
    } & Partial<CharacterOptions>): Character;
    /** Built-in voices and your organization's own. */
    voices(options?: {
        refresh?: boolean;
    }): Promise<Voice[]>;
    /** A voice id (`ev_…`) for a name, an id or a `VoiceDesign`. */
    resolveVoice(voice: string | VoiceDesign | undefined | null): Promise<string | null>;
    /** A described voice, created on first use and reused by name after that. */
    voiceDesign(name: string, description: string, options?: {
        language?: string;
    }): VoiceDesign;
    /**
     * Create a voice from a description (or return the voice already named `name`).
     *
     * The description can be plain words in any language ("a calm older man
     * with a deep voice") or the voice-design vocabulary. EESI makes takes of
     * it (`POST /v1/voices/design`), each a different speaker, and keeps take
     * number `take` (default the first) as a voice in your library
     * (`POST /v1/voices/design/keep`), so it sounds the same in every session.
     * It is a synthetic voice: no person's recording is used, and nothing is
     * attested.
     */
    designVoice(name: string, description: string, options?: {
        language?: string;
        waitMs?: number;
        take?: number;
    }): Promise<Voice>;
    /** One completion from EESI's text model (`/v1/chat/completions`). Memory extraction uses it. */
    chat(messages: Array<{
        role: string;
        content: string;
    }>, options?: {
        model?: string;
        temperature?: number;
        maxTokens?: number;
        json?: boolean;
    }): Promise<string>;
    /** A one-shot WebSocket ticket (`rt_…`), for a client that configures the session itself. */
    ticket(): Promise<string>;
    /**
     * A credential that opens a session already configured as `character`,
     * for one player's browser or game client. Your server keeps the API key;
     * the client gets `secret.join` (or just `secret.url`) and nothing else.
     *
     * The session it opens has the character's instructions, voice and tools,
     * the player's memories and the context you pass, composed now. The
     * client cannot change what `lock` names. With `control`, your server
     * also steers the session: `character.control(secret)`.
     */
    clientSecret(character: Character, options?: ClientSecretOptions): Promise<ClientSecret>;
    /**
     * Live translation over a WebSocket, for a server: someone speaks, and a
     * beat later Nur says the same words in `options.language`. Give it an
     * `input` or send speech with `sendAudio()`; the translation comes as
     * `audio.output.chunk` events, or plays on an `output`. Subscribe, then
     * `await interpreter.start()`.
     */
    interpreter(options: InterpreterOptions): Interpreter;
    /**
     * A credential a browser or an app opens one interpreter with, over
     * WebRTC, without your API key: someone speaks, and a beat later Nur
     * says the same words in `language`. Send the device `secret.join` and
     * open it there with `interpret(join)` from `@eesi/sdk/browser`.
     */
    translationSecret(options: TranslationSecretOptions): Promise<TranslationSecret>;
    /** @internal How a character's sessions reach the gateway. */
    transport(target: {
        kind: "owned";
        model: string;
    } | {
        kind: "control";
        controlId: string;
    }): Transport;
}
export {};
//# sourceMappingURL=client.d.ts.map
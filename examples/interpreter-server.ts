// A server that lets people interpret in their browser: it mints a secret
// for one interpreter per click, and the page opens it over WebRTC. No audio
// passes through this server, and the API key never leaves it.
//
//     EESI_API_KEY=sk-eesi-... node --experimental-strip-types examples/interpreter-server.ts
//
// The page asks POST /interpreter and opens the interpreter itself. This server
// sends no CORS headers, so the page must share its origin, or proxy
// /interpreter here:
//
//     import { interpret } from "@eesi/sdk/browser";
//
//     talkButton.onclick = async () => {   // browsers start audio only after a click
//         const join = await (await fetch("/interpreter?language=ar-EG", { method: "POST" })).json();
//         const interpreter = await interpret(join);
//         interpreter.on("transcript.final", (event) => heard.append(event.text));
//         interpreter.on("response.completed", (event) => said.append(event.text));
//         stopButton.onclick = () => interpreter.close();
//     };

import { createServer } from "node:http";

import { NurClient } from "@eesi/sdk";

const nur = new NurClient();

createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method !== "POST" || url.pathname !== "/interpreter") {
        response.writeHead(404).end();
        return;
    }
    try {
        // Check your own sign-in here: as written, anyone who can reach this
        // server opens interpreters on your key. Each secret opens one call.
        const secret = await nur.translationSecret({
            language: url.searchParams.get("language") ?? "es",
            sourceLanguage: url.searchParams.get("from") ?? undefined,
            lock: ["instructions", "voice"],
            maxDurationSeconds: 30 * 60,
        });
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(secret.join));
    } catch (error) {
        response.writeHead(400, { "Content-Type": "text/plain" }).end(String(error));
    }
}).listen(3000, () => console.log("POST http://localhost:3000/interpreter?language=ar-EG"));

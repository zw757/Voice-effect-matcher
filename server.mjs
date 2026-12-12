import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { speechAssets } from "./speech-assets.mjs";
import { SOUNDS } from "./sounds.mjs";

try {
  if (!process.env.VERCEL) process.loadEnvFile(new URL("./.env", import.meta.url));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const port = Number(process.env.PORT || 8000);
const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : null;
const origins = new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
if (publicOrigin) origins.add(publicOrigin);
const hosts = new Set(Array.from(origins, origin => new URL(origin).host));
const pages = new Map([
  ["/speech-processor.js", [new URL("./speech-processor.js", import.meta.url), "text/javascript"]],
  ["/speech-licenses.txt", [new URL("./speech-licenses.txt", import.meta.url), "text/plain"]],
  ["/", [new URL("./index.html", import.meta.url), "text/html"]],
  ["/index.html", [new URL("./index.html", import.meta.url), "text/html"]],
  ["/match-rules.mjs", [new URL("./match-rules.mjs", import.meta.url), "text/javascript"]],
  ["/sounds.mjs", [new URL("./sounds.mjs", import.meta.url), "text/javascript"]]
]);
const audioSources = new Map(SOUNDS.map(({ file }) => [
  "/audio/" + file, "https://soundbuttonsworld.com/sounds/" + file
]));

async function serveAudio(req, res, source) {
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  const headers = { "Accept-Encoding": "identity" };
  if (req.method === "GET" && /^bytes=(?:\d+-\d*|-\d+)$/.test(req.headers.range)) {
    headers.Range = req.headers.range;
  }
  try {
    const upstream = await fetch(source, {
      method: req.method,
      headers,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    });
    const range = upstream.headers.get("content-range");
    if (upstream.status === 416 || range?.startsWith("bytes */")) {
      res.writeHead(416, range ? { "Content-Range": range } : {}).end();
      return;
    }
    if (!upstream.ok || !upstream.headers.get("content-type")?.startsWith("audio/")) {
      res.writeHead(upstream.status === 404 ? 404 : 502).end();
      return;
    }
    const responseHeaders = { "Content-Type": upstream.headers.get("content-type") };
    for (const name of ["content-length", "content-range", "cache-control", "accept-ranges", "etag"]) {
      if (upstream.headers.has(name)) responseHeaders[name] = upstream.headers.get(name);
    }
    // The source sometimes returns a valid byte range with status 200.
    res.writeHead(range ? 206 : upstream.status, responseHeaders);
    if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
    else res.end();
  } catch {
    if (!res.destroyed && !res.headersSent) res.writeHead(502).end();
    else if (!res.destroyed) res.destroy();
  } finally {
    controller.abort();
  }
}

const catalog = SOUNDS.map((sound, index) => `${index}. ${sound.name} — ${sound.trigger}`).join("\n");
const beats = ["literal", ...new Set(SOUNDS.flatMap(sound => sound.beats || []))];
async function matchSound(transcript, recent, context) {
  const recentNames = SOUNDS.filter(sound => recent.includes(sound.slug)).map(sound => sound.name);
  const instructions = `You're timing a soundboard for a conversation. Pick a specific clip for the current sentence and give a reason under 18 words in the language of the current sentence. Understand English and Mandarin directly, even when the speaker switches languages. Write Mandarin reasons in Chinese characters. Also identify the comic beat so the board can improvise a different punchline. A sad remark about a dropped sandwich is a setback. Finishing one email can be a win. Brushing your teeth like a superstar is bravado. Use mundane for routine speech and choose a light, calm accompaniment. Reserve emphatic refusals, accusations, and other pointed reactions for clear supporting words. Consider timing, understatement and irony. Use literal for an explicit request, genuine distress, or a moment where a comic aside would miss the point. Use the preceding sentences for callbacks and follow the current topic. Favor clips outside recent matches.\n\n${catalog}`;
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      model: "gpt-6-luna",
      store: false,
      reasoning: { effort: "none" },
      instructions,
      input: JSON.stringify({ precedingSentences: context, currentSentence: transcript, recentMatches: recentNames }),
      max_output_tokens: 96,
      text: { format: {
        type: "json_schema", name: "sound_match", strict: true,
        schema: {
          type: "object",
          properties: { index: { type: "integer" }, reason: { type: "string" }, beat: { type: "string", enum: beats } },
          required: ["index", "reason", "beat"],
          additionalProperties: false
        }
      } }
    })
  });
  if (!response.ok) throw new Error(`OpenAI returned HTTP ${response.status}`);
  const data = await response.json();
  const message = data.output.find(item => item.type === "message");
  const content = message?.content.find(part => part.type === "output_text");
  const result = JSON.parse(content?.text);
  if (!Number.isInteger(result.index) || !SOUNDS[result.index] || typeof result.reason !== "string") {
    throw new Error("Invalid sound match");
  }
  return { soundSlug: SOUNDS[result.index].slug, reason: result.reason, beat: result.beat };
}

// The worklet supplies mono signed 16-bit PCM. Wrap it in WAV here so the
// duration and format sent upstream are fixed by the validated sample count.
function waveFile(samples, rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return new Blob([header, samples], { type: "audio/wav" });
}

async function transcribe(req, res, finish) {
  const rate = Number(req.headers["x-sample-rate"]);
  if (!Number.isInteger(rate) || rate < 8000 || rate > 96000) return finish(400);
  const chunks = [];
  let bytes = 0;
  try {
    const input = Buffer.isBuffer(req.body) ? [req.body] : req;
    for await (const chunk of input) {
      bytes += chunk.length;
      if (bytes > rate * 2 * 16) return finish(413);
      chunks.push(chunk);
    }
  } catch {
    return finish(400);
  }
  if (bytes < rate * 0.2 || bytes % 2) return finish(400);
  const form = new FormData();
  form.set("model", "gpt-transcribe");
  form.append("languages[]", "en");
  form.append("languages[]", "zh");
  form.set("file", waveFile(Buffer.concat(chunks), rate), "phrase.wav");
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  try {
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: form,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    });
    if (!response.ok) throw new Error(`OpenAI returned HTTP ${response.status}`);
    const { text, languages } = await response.json();
    if (typeof text !== "string") throw new Error("Missing transcript");
    const language = /\p{Script=Han}/u.test(text) ? "zh" : languages?.[0]?.code;
    return finish(200, JSON.stringify({ text: text.trim(), language }), "application/json");
  } catch (error) {
    if (controller.signal.aborted) return;
    console.warn("Transcription failed:", error.message);
    return finish(502, "Transcription unavailable");
  }
}

export default async function handleRequest(req, res) {
  const finish = (status, body = "", type = "text/plain") => {
    res.writeHead(status, { "Content-Type": type + "; charset=utf-8" });
    res.end(body);
  };
  if (!process.env.VERCEL && !hosts.has(req.headers.host)) return finish(403);
  const path = req.url.split("?")[0];
  if ((req.method === "GET" || req.method === "HEAD") && audioSources.has(path)) {
    return serveAudio(req, res, audioSources.get(path));
  }
  const asset = speechAssets.find(asset => asset.path === path);
  if (req.method === "GET" && asset) return res.writeHead(302, { Location: asset.source }).end();
  if (req.method === "GET" && pages.has(path)) {
    const [file, type] = pages.get(path);
    return finish(200, readFileSync(file), type);
  }
  const speech = path === "/api/transcribe";
  if (speech) res.setHeader("Cache-Control", "no-store");
  if (speech && req.method === "GET") {
    return finish(200, JSON.stringify({ available: Boolean(process.env.OPENAI_API_KEY) }), "application/json");
  }
  if (req.method !== "POST" || (!speech && path !== "/api/match")) return finish(404);
  const sameOrigin = process.env.VERCEL ? req.headers.origin === `https://${req.headers.host}` : origins.has(req.headers.origin);
  if (req.headers.origin && !sameOrigin) return finish(403);
  const type = req.headers["content-type"]?.split(";")[0];
  if (type !== (speech ? "application/octet-stream" : "application/json")) return finish(415);
  if (!process.env.OPENAI_API_KEY) return finish(503, "Set OPENAI_API_KEY in .env and restart the server.");
  if (speech) return transcribe(req, res, finish);

  let transcript;
  let recent;
  let context;
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 16384) return finish(413, "Text is too large.");
      chunks.push(chunk);
    }
    if (!bytes) return finish(400, "The request was empty.");
    const input = JSON.parse(Buffer.concat(chunks).toString());
    transcript = input.transcript;
    recent = Array.isArray(input.recent) ? input.recent.slice(0, 6) : [];
    context = Array.isArray(input.context)
      ? input.context.filter(line => typeof line === "string" && line.trim()).slice(-4).map(line => line.trim().slice(-300))
      : [];
    if (typeof transcript !== "string" || !transcript.trim()) return finish(400);
  } catch {
    return finish(400);
  }
  try {
    return finish(200, JSON.stringify(await matchSound(transcript, recent, context)), "application/json");
  } catch (error) {
    console.warn("Sound matching failed:", error.message);
    return finish(502, "OpenAI match unavailable");
  }
}

if (!process.env.VERCEL) {
  createServer(handleRequest).listen(port, publicOrigin ? "0.0.0.0" : "127.0.0.1", () => {
    console.log("VoiceMatch at " + (publicOrigin || `http://localhost:${port}`));
  });
}

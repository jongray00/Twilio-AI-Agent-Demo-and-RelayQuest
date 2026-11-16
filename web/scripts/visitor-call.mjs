#!/usr/bin/env node
// Automated visitor browser call: headless system Chrome runs the Voice JS SDK with a fake microphone
// that plays a WAV file, places one call into the visitor TwiML App, and always hangs up.
//
//   node web/scripts/visitor-call.mjs --identity visitor_abc --wav a.wav --seconds 60 \
//        [--digits 1001 --digits-after 40] [--token-file t.jwt] [--api http://localhost:8200]
//
// Token: --token-file (a JWT minted elsewhere), else POST <api>/twilio/visitor/start {visitor_id}.
// Make speech with: say -o a.wav --data-format=LEI16@16000 "[[slnc 8000]] Hello there."
// (the leading silence keeps the sentence out of the greeting). The WAV plays once (%noloop).
// Uses the installed Google Chrome (playwright-core, channel "chrome"); no browser download.
// Prints "CallSid=CA..." once the call is answered. The caller still verifies end_time over REST.

import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HARD_CAP_S = 300; // matches the visitor call time limit; never run a call longer than this

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    out[a.slice(2)] = next && !next.startsWith("--") ? (i++, next) : "true";
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.identity || !args.wav) {
  console.error("usage: visitor-call.mjs --identity visitor_xxx --wav file.wav [--seconds 60] [--digits 1001 --digits-after 40] [--token-file f] [--api url]");
  process.exit(2);
}
function fail(msg) {
  console.error(msg);
  process.exit(2);
}
const rawSeconds = Number(args.seconds ?? 60);
if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) fail(`--seconds must be a positive number, got ${args.seconds}`);
const seconds = Math.min(rawSeconds, HARD_CAP_S);
if ("digits" in args && (args.digits === "true" || !/^[0-9*#w]+$/.test(args.digits))) {
  fail("--digits needs a value of digits, * or #, for example --digits 1001");
}
if ("digits-after" in args && !Number.isFinite(Number(args["digits-after"]))) {
  fail(`--digits-after must be a number, got ${args["digits-after"]}`);
}
const wav = path.resolve(args.wav);
if (!fs.existsSync(wav)) {
  console.error(`wav not found: ${wav}`);
  process.exit(2);
}
const api = (args.api || process.env.VISITOR_API || "http://localhost:8200").replace(/\/$/, "");

async function getToken() {
  if (args["token-file"]) return fs.readFileSync(args["token-file"], "utf8").trim();
  const visitorId = args.identity.replace(/^visitor_/, "");
  const r = await fetch(`${api}/twilio/visitor/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ visitor_id: visitorId }),
  });
  if (!r.ok) throw new Error(`token request failed: ${r.status} ${await r.text()}`);
  const body = await r.json();
  if (!body.token) throw new Error("token response has no token");
  return body.token;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const sdkPath = path.join(here, "..", "node_modules", "@twilio", "voice-sdk", "dist", "twilio.min.js");
const PAGE = `<!doctype html><meta charset="utf-8"><title>visitor call</title><script src="/twilio.min.js"></script>`;

// A throwaway static server on localhost (a secure context, so getUserMedia works).
function serve() {
  const server = http.createServer((req, res) => {
    if (req.url === "/twilio.min.js") {
      res.writeHead(200, { "content-type": "application/javascript" });
      fs.createReadStream(sdkPath).pipe(res);
    } else {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE);
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

let browser, server, page;
let exitCode = 0;
async function hangUp() {
  if (!page) return;
  try {
    await page.evaluate(() => {
      try { window.__call && window.__call.disconnect(); } catch {}
      try { window.__device && window.__device.disconnectAll(); } catch {}
      try { window.__device && window.__device.destroy(); } catch {}
    });
    await new Promise((r) => setTimeout(r, 1500)); // let the SDK send the hangup before Chrome closes
  } catch {}
}

async function cleanup() {
  await hangUp();
  try { await browser?.close(); } catch {}
  try { server?.close(); } catch {}
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    console.error(`${sig}: hanging up`);
    await cleanup();
    process.exit(130);
  });
}

try {
  const token = await getToken();
  server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav}%noloop`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  page = await browser.newPage();
  page.on("console", (m) => {
    const t = m.text();
    if (t.startsWith("[visitor]")) console.log(t);
  });
  await page.goto(url);
  await page.waitForFunction(() => typeof window.Twilio !== "undefined" && window.Twilio.Device);

  const callSid = await page.evaluate(async ({ token, identity }) => {
    const device = new window.Twilio.Device(token, { logLevel: "warn", closeProtection: false });
    window.__device = device;
    device.on("error", (e) => console.log(`[visitor] device error ${e.code} ${e.message}`));
    const call = await device.connect({ params: { visitor: identity } });
    window.__call = call;
    window.__ended = false;
    call.on("disconnect", () => { window.__ended = true; console.log("[visitor] call disconnected"); });
    call.on("cancel", () => { window.__ended = true; console.log("[visitor] call cancelled"); });
    call.on("error", (e) => console.log(`[visitor] call error ${e.code} ${e.message}`));
    return await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("call not answered within 30 s")), 30000);
      call.on("accept", () => { clearTimeout(t); resolve(call.parameters.CallSid); });
      call.on("disconnect", () => { clearTimeout(t); reject(new Error("call ended before it was answered")); });
    });
  }, { token, identity: args.identity });
  console.log(`CallSid=${callSid}`);

  const started = Date.now();
  let digitsSent = !args.digits;
  while (Date.now() - started < seconds * 1000) {
    if (await page.evaluate(() => window.__ended)) {
      console.log("[visitor] remote side ended the call");
      break;
    }
    const elapsed = (Date.now() - started) / 1000;
    if (!digitsSent && elapsed >= Number(args["digits-after"] || 0)) {
      await page.evaluate((d) => window.__call.sendDigits(d), String(args.digits));
      console.log(`[visitor] sent digits ${args.digits} at ${Math.round(elapsed)} s`);
      digitsSent = true;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log(`[visitor] hanging up after ${Math.round((Date.now() - started) / 1000)} s`);
} catch (e) {
  console.error(`error: ${e.message}`);
  exitCode = 1;
} finally {
  await cleanup();
}
process.exit(exitCode);

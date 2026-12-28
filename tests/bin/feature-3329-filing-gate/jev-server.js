"use strict";
// Loopback stand-in for the Jev API. Usage: node jev-server.js <port file> <request log>.
// It is its own process because the tests block their event loop with spawnSync.
// The first marker in the request body picks the reply: [p=<n>], [http500], [slow] (no reply),
// [hold] (logs, waits for <log>.go, then replies p=0.97), [yes=<title>] (p=0.97 when the finding asked
// about has the body "<title> (details).", else p=0.02). No marker: p=0.02.
// The log gets one JSON line per POST: {marker, body}.

const fs = require("node:fs");
const http = require("node:http");

const [portFile, logFile] = process.argv.slice(2);
const MARKER = /\[(p=[0-9.]+|http500|slow|hold|yes=[A-Za-z ]+)\]/;
function probability(marker, body) {
  if (marker.startsWith("yes=")) return body.includes(`${marker.slice(4)} (details).`) ? 0.97 : 0.02;
  return marker ? Number(marker.slice(2)) : 0.02;
}
const log = (row) => fs.appendFileSync(logFile, `${JSON.stringify(row)}\n`);

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
function reply(res, body, p) {
  const keys = Object.keys(JSON.parse(body).questions || {});
  const answers = Object.fromEntries(keys.map((k) => [k, { type: "noul", noul: p }]));
  send(res, 200, { model: "jev-1.13.0", answers, usage: { input_tokens: 296, output_tokens: 20 } });
}
function onPost(res, body) {
  const found = MARKER.exec(body);
  const marker = found ? found[1] : "";
  log({ marker, body });
  if (marker === "slow") return;
  if (marker === "http500") { send(res, 500, { error: "stub" }); return; }
  if (marker !== "hold") { reply(res, body, probability(marker, body)); return; }
  const timer = setInterval(() => {
    if (!fs.existsSync(`${logFile}.go`)) return;
    clearInterval(timer);
    reply(res, body, 0.97);
  }, 10);
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    if (req.method === "POST") onPost(res, body);
    else send(res, 200, { object: "list", data: [{ id: "jev-1.13.0" }] });
  });
});
server.listen(0, "127.0.0.1", () => {
  fs.writeFileSync(`${portFile}.tmp`, String(server.address().port));
  fs.renameSync(`${portFile}.tmp`, portFile);
});
setTimeout(() => process.exit(0), 170000).unref();

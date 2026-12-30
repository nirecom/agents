"use strict";
// Part of tests/lib/verbatim-display-fixture.js: a transcript the test places anywhere itself, with a
// registration that lies between its prompt and its reply. Not a test on its own.

const fs = require("node:fs");
const path = require("node:path");

// A kind outside the resume table: once shown it leaves the Stop alone whatever the state holds.
const NOTE = "fixture-note";
const HOUR = 3600 * 1000;
const agoIso = (ms) => new Date(Date.now() - ms).toISOString();

function writeTranscript(dir, sid, text) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(file, [
    { type: "user", uuid: "u1", timestamp: agoIso(2 * HOUR), message: { role: "user", content: "hello" } },
    { type: "assistant", uuid: "a1", timestamp: agoIso(HOUR / 2), message: { id: "m1", role: "assistant", content: [{ type: "text", text }] } },
  ].map((e) => `${JSON.stringify(e)}\n`).join(""));
  return file;
}

module.exports = ({ registryPath, placeEntry }) => ({
  NOTE, HOUR, agoIso, writeTranscript,
  placeNote(sid, body) {
    if (!fs.existsSync(registryPath(sid, NOTE))) placeEntry(sid, NOTE, body, { registeredAt: agoIso(HOUR) });
  },
});

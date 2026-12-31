"use strict";
// The `claude` stub (#3380). Appends one record per call to $SPAWN_STUB_DIR/calls.jsonl and answers as
// $SPAWN_STUB_DIR/control.json says: {mode, id, exit, error, lockFile, lockPid}.
//   ok      print the `backgrounded` line, exit with `exit` (0)      fail    print `error` on stderr, exit 1
//   silent  exit 0 without the line                                  hang    never answer
// lockFile: before answering, take that lock file in the name of lockPid (a live process of the test).

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const dir = process.env.SPAWN_STUB_DIR;
const argv = process.argv.slice(2);
const after = (...names) => { const i = argv.findIndex((a) => names.includes(a)); return i < 0 ? null : argv[i + 1]; };
const attempt = (fn) => { try { return fn(); } catch { return null; } };

const control = attempt(() => JSON.parse(fs.readFileSync(path.join(dir, "control.json"), "utf8"))) || {};
const settingsPath = after("--settings");
const settingsDir = settingsPath && path.dirname(settingsPath);
const modeOf = (p) => attempt(() => fs.statSync(p).mode & 0o777);
const id = control.id || crypto.randomBytes(4).toString("hex");
fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({
  argv, env: process.env, cwd: process.cwd(), id, settingsPath,
  settings: attempt(() => JSON.parse(fs.readFileSync(settingsPath, "utf8"))),
  fileMode: modeOf(settingsPath), dirMode: settingsDir && modeOf(settingsDir),
  beside: attempt(() => fs.readdirSync(settingsDir)),
  dirRecord: attempt(() => fs.readFileSync(settingsPath.replace(/\.settings\.json$/, ".dir"), "utf8")),
}) + "\n");

if (control.lockFile) fs.writeFileSync(control.lockFile, `${control.lockPid}.${crypto.randomBytes(8).toString("hex")}`);
if (control.mode === "hang") setInterval(() => {}, 1000);
else if (control.mode === "fail") { process.stderr.write(`${control.error || "stub: cannot start"}\n`); process.exitCode = 1; }
else if (control.mode !== "silent") {
  process.stdout.write(`backgrounded · ${id} · ${after("-n", "--name")}\n  claude attach ${id}\n`);
  process.exitCode = control.exit || 0;
}

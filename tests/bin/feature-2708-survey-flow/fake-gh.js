"use strict";
// The process behind the `gh` shim that fixture.js puts first on PATH. argv: <world dir> <gh args…>.
// Reads <world dir>/world.json, answers through gh-model.js and appends one line per call to
// <world dir>/calls.jsonl ({args, write, unanswered, status}).

const fs = require("node:fs");
const path = require("node:path");
const { answer } = require("./gh-model");

const [dir, ...args] = process.argv.slice(2);
const world = JSON.parse(fs.readFileSync(path.join(dir, "world.json"), "utf8"));
const readsStdin = args.some((a) => a === "-" || a === "--input=-" || a.endsWith("=@-"));
const r = answer(world, args, readsStdin ? fs.readFileSync(0, "utf8") : "");
const { write, unanswered, status, stderr } = r;
fs.appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify({ args, write, unanswered, status, stderr })}\n`);
if (stderr) process.stderr.write(`${stderr}\n`);
process.stdout.write(r.stdout, () => { process.exitCode = status; });

"use strict";
// The recording stand-in of a repository script: node stub.js <dir> <name> [args...]. No case markers.
// <dir>/calls.jsonl gets {name, args, sid, cwd}; <dir>/answers.json holds {name: [{match, exit, stdout, stderr, files}]}.
// The first rule whose regex hits the space-joined args answers; files {flag: text} writes the file that flag names.
const fs = require("node:fs");
const path = require("node:path");

const [dir, name, ...args] = process.argv.slice(2);
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const rules = JSON.parse(read(path.join(dir, "answers.json")) || "{}")[name] || [];
const answer = rules.find((r) => new RegExp(r.match || "").test(args.join(" "))) || {};
const sid = process.env.CLAUDE_CODE_SESSION_ID || "";
fs.appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify({ name, args, sid, cwd: process.cwd() })}\n`);
for (const [flag, text] of Object.entries(answer.files || {})) fs.writeFileSync(args[args.indexOf(flag) + 1], text);
fs.writeSync(1, answer.stdout || "");
fs.writeSync(2, answer.stderr || "");
process.exit(answer.exit || 0);

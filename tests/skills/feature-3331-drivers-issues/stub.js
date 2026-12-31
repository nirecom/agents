"use strict";
// The recording stand-in of a repository script: node stub.js <dir> <name> [args...]. No case markers.
// <dir>/calls.jsonl gets {name, args, env}; <dir>/answers.json holds {name: [{match, seq: [{exit, stdout, stderr}]}]}.
// The first rule whose regex hits the space-joined args answers; its nth call takes seq[n], then the last one repeats.
const fs = require("node:fs");
const path = require("node:path");

const [dir, name, ...args] = process.argv.slice(2);
const log = path.join(dir, "calls.jsonl");
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const rules = (JSON.parse(read(path.join(dir, "answers.json")) || "{}")[name] || [])
  .map((r) => Object.assign({ re: new RegExp(r.match || "") }, r));
const ruleOf = (a) => rules.find((r) => r.re.test(a.join(" ")));
const rule = ruleOf(args);
const earlier = read(log).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.name === name && ruleOf(c.args) === rule).length;
const answer = rule ? rule.seq[Math.min(earlier, rule.seq.length - 1)] : {};
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(MIGRATE_|CLAUDE_CODE_SESSION_ID$)/.test(k)));
fs.appendFileSync(log, `${JSON.stringify({ name, args, env })}\n`);
const options = JSON.parse(read(path.join(dir, "options.json")) || "{}");
const verb = options[`${name} ${args[0]}`];
const known = verb || options[name];
if (known) {
  const given = (verb ? args.slice(1) : args).filter((_, i) => i % 2 === 0);
  const wrong = known.needs.filter((o) => !given.includes(o)).concat(given.filter((o) => ![...known.needs, ...(known.may || [])].includes(o)));
  if (wrong.length) { fs.writeSync(2, `usage: ${wrong.join(" ")}\n`); process.exit(2); }
}
fs.writeSync(1, answer.stdout || "");
fs.writeSync(2, answer.stderr || "");
process.exit(answer.exit || 0);

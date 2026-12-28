"use strict";
// Plays the user through the real hooks for tests/skills/feature-3329-gate-callers.sh. Usage:
//   node user.js prompt <sid> <text>                    types a prompt
//   node user.js text <sid> <title> <text> [<key>…]     writes text into a filing dialog about the title
//                                                       (with keys: the final list, one merged item)
//   node user.js approve <sid> <payload file>           shows the printed dialog and picks its approving option
//   node user.js answers <sid>                          prints "<answer rows> <distinct tool_use_ids>"

const assert = require("node:assert");
const fs = require("node:fs");
const W = require("../../hooks/feature-3329-filing/world");

process.on("exit", () => W.cleanup());
const [verb, sid, ...rest] = process.argv.slice(2);

function approve(file) {
  const payload = JSON.parse(fs.readFileSync(file, "utf8"));
  const issued = W.rows(sid, null, W.ISSUED).pop();
  assert.ok(issued, "printing the dialog writes its issued record");
  const at = issued.approvals[0].findIndex((o) => o.approve);
  const entry = { questions: payload.questions, dialog_id: payload.metadata.source };
  const id = W.newToolUseId();
  assert.strictEqual(W.pre(sid, id, entry).status, 0, "PreToolUse exit 0");
  const answers = { [W.questionOf(entry)]: payload.questions[0].options[at].label };
  assert.strictEqual(W.post(sid, id, entry, answers).status, 0, "PostToolUse exit 0");
}

if (verb === "prompt") W.prompt(sid, rest[0]);
else if (verb === "text") {
  const [title, text, ...keys] = rest;
  W.ask(sid, keys.length ? W.finalList([W.item(title, undefined, keys)]) : W.confirmGate(title), text);
} else if (verb === "approve") approve(rest[0]);
else if (verb === "answers") {
  const ids = W.rows(sid, "answer").map((r) => r.tool_use_id);
  console.log(`${ids.length} ${new Set(ids).size}`);
} else { console.error(`user.js: unknown verb ${verb}`); process.exitCode = 2; }

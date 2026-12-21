"use strict";
// Private fixture of tests/hooks/feature-2936-stop-budget-kill.js: a ~40 MB transcript prefix built once,
// scenes whose transcript starts with a copy of it, and a Stop run that counts its transcript reads
// (read-count-preload.js). The caller pins the isolation before requiring it.
const fs = require("fs");
const path = require("path");
const X = require("../../lib/approval-scene-fixture");

const PRELOAD = path.join(__dirname, "read-count-preload.js").replace(/\\/g, "/");
const MB = 1024 * 1024;

// bigPrefix(dir, mb) -> path of a JSONL file of past turns (a prompt, a Read call, a 1 MiB result
// and an answer each) of about `mb` MiB; no turn of it presents a plan.
function bigPrefix(dir, mb) {
  const p = path.join(dir, `prefix-${process.pid}.jsonl`);
  const body = "p".repeat(MB);
  const fd = fs.openSync(p, "w");
  try {
    for (let i = 0; i < mb; i++) {
      const turn = [
        { type: "user", uuid: `u-o${i}`, message: { role: "user", content: `old prompt ${i}` } },
        { type: "assistant", uuid: `a-o${i}`, message: { role: "assistant", content: [{ type: "tool_use", id: `t-o${i}`, name: "Read", input: { file_path: "C:/example/big.log" } }] } },
        { type: "user", uuid: `u-or${i}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t-o${i}`, content: body }] } },
        { type: "assistant", uuid: `a-oa${i}`, message: { role: "assistant", content: [{ type: "text", text: `old answer ${i}` }] } },
      ];
      fs.writeSync(fd, turn.map((e) => JSON.stringify(e)).join("\n") + "\n");
    }
  } finally {
    fs.closeSync(fd);
  }
  return p;
}

// deepScene(prefix) -> an outline waiting for its approval, in a new turn after the big history.
function deepScene(prefix) {
  const s = X.planScene("outline");
  fs.copyFileSync(prefix, s.transcript);
  X.newTurn(s, "write the plan");
  return s;
}

// counted(s, text, {offset, flushed}) -> the Stop result plus reads {bytes, fullReads}. flushed false: the
// transcript still ends on a tool call, the last message being only in the hook input.
async function counted(s, text, o) {
  const opt = o || {};
  const log = `${s.transcript}.reads.json`;
  const base = X.envOf(s).NODE_OPTIONS || "";
  const env = { NODE_OPTIONS: `${base} --require "${PRELOAD}"`.trim(), CC_READ_TARGET: s.transcript, CC_READ_LOG: log };
  if (opt.offset !== undefined) env.STOP_CONFIRM_CONTINUE_T0_OFFSET_MS = String(opt.offset);
  X.work(s);
  const r = opt.flushed === false
    ? await X.spawnHook("hooks/stop-confirm-plan-guard.js", X.stopInput(s, text), X.envOf(s, env), s.cwd)
    : await X.stop(s, text, { env });
  let reads = null;
  try { reads = JSON.parse(fs.readFileSync(log, "utf8")); } catch (_) { /* the preload wrote nothing */ }
  return Object.assign(r, { reads });
}

module.exports = { MB, bigPrefix, deepScene, counted };

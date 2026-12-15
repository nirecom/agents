"use strict";
// Hand-written transcript records and a conv-lang-reinject.js runner for
// tests/hooks/feature-3280-english-reply-detect.js. The record shapes follow Claude Code's JSONL
// (type / uuid / isSidechain / message.{id, model, content}); no real transcript text is used.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const prompt = (text) => ({ type: "user", message: { role: "user", content: text } });
const result = () => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_x", content: "ok" }] } });

// text(body, uuid, {isSidechain, model, messageId}) -> an assistant record holding one text block.
function text(body, uuid, opts = {}) {
  const message = { role: "assistant", model: opts.model || "claude-test", content: [{ type: "text", text: body }] };
  if (opts.messageId) message.id = opts.messageId;
  const rec = { type: "assistant", message };
  if (uuid) rec.uuid = uuid;
  if (opts.isSidechain) rec.isSidechain = true;
  return rec;
}

// tool(uuid, pad) -> an assistant record holding only a tool_use block (pad grows the line).
const tool = (uuid, pad = "") => ({ type: "assistant", uuid,
  message: { role: "assistant", model: "claude-test", content: [{ type: "tool_use", id: "toolu_x", name: "Bash", input: { command: "ls", pad } }] } });

function writeJsonl(p, recs) {
  fs.writeFileSync(p, recs.map((r) => JSON.stringify(r)).join("\n") + (recs.length ? "\n" : ""));
  return p;
}

// hookRunner(root, tmp) -> {sid, seed, car, post, directive}: spawns the real reinject hook with the
// isolated state dir, an empty transcript base and a neutral cwd.
function hookRunner(root, tmp) {
  let n = 0;
  const ctl = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`);
  const carPath = (sid) => path.join(ctl(sid), "conv-lang-reinject.json");
  const envFor = (lang, extraEnv = {}) => {
    const env = Object.assign({}, process.env, { CONV_LANG: lang }, extraEnv);
    delete env.CLAUDE_CODE_SESSION_ID;
    return env;
  };
  const inputFor = (sid, toolUseId, transcript, extra) => Object.assign({ session_id: sid, hook_event_name: "PostToolUse",
    tool_name: "Bash", tool_use_id: toolUseId, transcript_path: transcript, cwd: tmp }, extra);
  // A --require preload that moves Date.now() 1 s forward on every call: every deadline the reader
  // checks has passed, whatever the machine speed, so "the read expired" is deterministic.
  const skewPath = path.join(tmp, "clock-skew-preload.js");
  fs.writeFileSync(skewPath, "const real = Date.now; let skew = 0; Date.now = () => { skew += 1000; return real() + skew; };\n");
  const WRAP = "const [, , lib, text, input] = process.argv;"
    + "process.stdout.write(JSON.stringify(require(lib).withConvLangForToolCall(text, JSON.parse(input))));";
  return {
    sid: (tag) => `f3280-det-${tag}-${process.pid}-${++n}`,
    seed: (sid, obj) => { fs.mkdirSync(ctl(sid), { recursive: true }); fs.writeFileSync(carPath(sid), JSON.stringify(obj)); },
    car: (sid) => { try { return JSON.parse(fs.readFileSync(carPath(sid), "utf8")); } catch (_e) { return null; } },
    skewEnv: () => ({ NODE_OPTIONS: `--require "${skewPath.replace(/\\/g, "/")}"` }),
    // wrap(...) -> {code, text, err}: withConvLangForToolCall(text, input) in a child process.
    wrap(sid, toolUseId, transcript, lang, text) {
      const lib = path.join(root, "hooks", "lib", "conv-lang-tool-call.js");
      const r = spawnSync(process.execPath, ["-e", WRAP, "--", "eval", lib, text, JSON.stringify(inputFor(sid, toolUseId, transcript, {}))],
        { encoding: "utf8", env: envFor(lang), cwd: tmp, timeout: 30000 });
      let out = null;
      try { out = JSON.parse(String(r.stdout || "")); } catch (_e) { out = null; }
      return { code: r.status, text: out, err: r.stderr || "" };
    },
    post(sid, toolUseId, transcript, lang, extra = {}, extraEnv = {}) {
      const input = inputFor(sid, toolUseId, transcript, extra);
      const r = spawnSync(process.execPath, [path.join(root, "hooks", "conv-lang-reinject.js")],
        { input: JSON.stringify(input), encoding: "utf8", env: envFor(lang, extraEnv), cwd: tmp, timeout: 30000 });
      let ctx = "";
      try { const j = JSON.parse(String(r.stdout || "").trim() || "{}"); ctx = (j.hookSpecificOutput || {}).additionalContext || ""; } catch (_e) { ctx = ""; }
      return { code: r.status, out: r.stdout || "", err: r.stderr || "", ctx };
    },
    directive() {
      const prev = process.env.CONV_LANG;
      process.env.CONV_LANG = "japanese";
      try { return require(path.join(root, "hooks", "lib", "conv-lang.js")).getConvLangInjection(); }
      finally { if (prev === undefined) delete process.env.CONV_LANG; else process.env.CONV_LANG = prev; }
    },
  };
}

module.exports = { prompt, result, text, tool, writeJsonl, hookRunner };

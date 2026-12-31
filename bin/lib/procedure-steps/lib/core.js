"use strict";
// What every module of bin/procedure-steps shares (#3331): the arguments, the input file, the stored state,
// the read-only CLI calls, and the answer. A module exports {points: {<point>: {results, input, run, ...}}}:
//   results  the tokens --result takes (array or RegExp); absent: --result is refused. optional: it may be left out
//   input    "json" | "text", with a "?" when --input may be left out; absent: --input is refused
//   resultNote / inputNote   what the caller passes, shown in the NEXT_HINT that names the point
//   run(ctx) -> the text to print
// Beside points, inlineInput: true lets a caller without the Write tool pass the input as --input-json <json>;
// a "text" input is then a JSON string.

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { parseFlags, isSession } = require("../../../workflow/lib/directive-args");
const { formatContract, formatAskUser, RUN_LINES_RULE, RUN_CONTINUE_RULE } = require("../../../workflow/lib/directive-output");
const { saveState, loadState } = require("../../../workflow/lib/driver-state");
const { toWindowsPath } = require("../../../../hooks/lib/branch-diff");
const { getWorkflowPlansDir } = require("../../../../hooks/lib/workflow-plans-dir");
const { resolveGitBash } = require("../../../../hooks/lib/git-for-windows-locate");
const { bashPath } = require("../../bash-path");
const R = require("./render");

const FLAGS = { valued: { "--at": "at", "--session": "session", "--result": "result", "--input": "input" } };
const INLINE_FLAGS = { valued: { ...FLAGS.valued, "--input-json": "inputJson" } };
const INLINE_RULE = "Keep the JSON on one line, and write each of ; & | < > $, a backtick and an apostrophe in it as \\uXXXX (an apostrophe is \\u0027).";
const CLI_TIMEOUT_MS = 170000;

class Halt extends Error {
  constructor(action, reason) {
    super(reason);
    this.action = action;
  }
}
const stop = (reason) => { throw new Halt("stop", reason); };
const blocked = (reason) => { throw new Halt("blocked", reason); };
const need = (ok, reason) => { if (!ok) blocked(reason); };
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";

const parseKv = (text) => {
  const kv = Object.create(null);
  for (const l of String(text || "").split(/\r?\n/)) {
    const m = /^([A-Za-z][A-Za-z0-9_]*)=(.*)$/.exec(l);
    if (m && kv[m[1]] === undefined) kv[m[1]] = m[2];
  }
  return kv;
};

const gitBash = () => {
  const named = bashPath();
  return named !== "bash" ? named : resolveGitBash() || "bash";
};

// cli(rel, args) -> {code, out, err}: a read-only CLI of this repository; code is null when it did not finish.
function cli(rel, args) {
  let bin;
  try {
    bin = R.isBash(rel) ? gitBash() : process.execPath;
  } catch (e) {
    return { code: null, out: "", err: e.message };
  }
  const r = spawnSync(bin, [R.ownFile(rel),...R.words(args).map(String)],
    { encoding: "utf8", timeout: CLI_TIMEOUT_MS, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
  return { code: r.error ? null : r.status, out: r.stdout || "", err: r.error ? r.error.message : r.stderr || "" };
}
const whyOf = (rel, r) => R.oneLine(`${rel} exit ${r.code === null ? "none" : r.code}: ${r.err || r.out || "no output"}`);

function parseInput(text, source) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    return blocked(`${source} is not JSON: ${e.message}`);
  }
}

function readInput(spec, { input: file, inputJson }, inline) {
  const isTextSpec = spec.startsWith("text");
  if (inputJson !== undefined) {
    const value = parseInput(inputJson, "the --input-json value");
    need(!isTextSpec || typeof value === "string", "the --input-json value must be a JSON string at this point");
    return value;
  }
  if (file === undefined) {
    need(spec.endsWith("?"), `the ${inline ? "--input-json value" : "--input file"} this point needs was not given`);
    return undefined;
  }
  let text;
  try {
    text = fs.readFileSync(toWindowsPath(file), "utf8");
  } catch (e) {
    return blocked(`the --input file cannot be read: ${e.code || e.message}`);
  }
  return isTextSpec ? text : parseInput(text, "the --input file");
}

function resultError(point, result) {
  if (!point.results) return result === undefined ? null : "this point takes no --result";
  if (result === undefined) return point.optional ? null : "this point needs --result";
  const ok = Array.isArray(point.results) ? point.results.includes(result) : point.results.test(result);
  return ok ? null : `--result ${JSON.stringify(result)} is not one of ${Array.isArray(point.results) ? point.results.join(", ") : point.results}`;
}

// callFor(name, mod, next, sid) -> the command that asks for the next point, with what it takes.
// NEXT_HINT cannot hold a single quote, so the inline form names the quoting in words.
function callFor(name, mod, next, sid) {
  const p = mod.points[next];
  let call = R.tool("bin/procedure-steps", name, { "--at": next, "--session": sid });
  if (p.results) {
    const what = `--result <${p.resultNote || p.results.join("|")}>`;
    call += p.optional ? ` [${what}]` : ` ${what}`;
  }
  if (p.input) {
    const note = p.inputNote || "the output";
    const what = mod.inlineInput
      ? `--input-json <in single quotes: ${p.input.startsWith("text") ? "a JSON string holding the " : ""}${note}>`
      : `--input <file: ${note}>`;
    call += p.input.endsWith("?") ? ` [${what}]` : ` ${what}`;
    if (mod.inlineInput) call += `. ${INLINE_RULE}`;
  }
  return call;
}

function makeContext(name, mod, opts, input) {
  const { session: sid } = opts;
  const driver = `procedure-${name}`;
  const answer = (action, hint, body, reason, skill) => formatContract({ action, skill, hint: R.inHint(hint), reason: R.inHint(reason) }) + R.renderBody(body);
  const how = (body) => {
    const k = R.kinds(body);
    return [k.has("step") || k.has("run") || k.has("cont") ? "Carry out the lines below top-down." : "",
      k.has("run") || k.has("cont") ? RUN_LINES_RULE : "", k.has("cont") ? RUN_CONTINUE_RULE : ""].filter(Boolean).join(" ");
  };
  const hasRun = (body) => { const k = R.kinds(body); return k.has("run") || k.has("cont"); };
  const ctx = {
    sid, name, result: opts.result, input, inputPath: opts.input, cli, whyOf,
    get plansDir() { return getWorkflowPlansDir().replace(/\\/g, "/"); },
    save(state) {
      try {
        saveState(sid, driver, state);
      } catch (e) {
        blocked(`the state of ${name} cannot be stored: ${e.message}`);
      }
    },
    load() {
      const s = loadState(sid, driver);
      return s.ok ? s.data : blocked(`the state of ${name} is missing or broken (${s.error}); begin again at its first point`);
    },
    // ok(rel, ...args) -> the stdout of a CLI that must succeed.
    ok(rel, ...args) {
      const r = cli(rel, args);
      need(r.code === 0, whyOf(rel, r));
      return r.out;
    },
    // skill: the skill to invoke after the lines, before the next point.
    go(next, body = [], hint = "", skill = "") {
      const text = [how(body), hint, `Then run: ${callFor(name, mod, next, sid)}`].filter(Boolean).join(" ");
      return answer(hasRun(body) ? "run" : "judge", text, body, "", skill);
    },
    done(body = [], hint = "") {
      const text = ["done:", how(body), hint, "This procedure ends here; go on with the step that referred to it."].filter(Boolean).join(" ");
      return answer(hasRun(body) ? "run" : "done", text, body);
    },
    halt: (action, reason, body = [], hint = "") => answer(action, [hint, how(body), "Do not go on with this procedure."].filter(Boolean).join(" "), body, reason),
    // An answer whose ACTION another CLI decided.
    as: (action, next, body = [], hint = "", reason = "") => answer(action, [how(body), hint, next ? `Then run: ${callFor(name, mod, next, sid)}` : ""].filter(Boolean).join(" "), body, reason),
    ask(id, next, { question, options }, body = [], hint = "") {
      const text = ["Decode QUESTION and OPTIONS_DISPLAY (percent-encoded) and ask with AskUserQuestion, metadata.source = the ASK_ID value.",
        how(body), hint, `Then run: ${callFor(name, mod, next, sid)}`].filter(Boolean).join(" ");
      return formatAskUser({ checkpoint: `${name}:${opts.at}`, askId: id, question, optionsDisplay: options.map((o, i) => `${i + 1}) ${R.oneLine(o)}`).join(" | ") })
        + `NEXT_HINT='${R.inHint(text)}'\n` + R.renderBody(body);
    },
  };
  return ctx;
}

// runModule(name, mod, argv) -> {code, out, err}
function runModule(name, mod, argv) {
  const usage = (why) => ({ code: 2, out: "", err: `procedure-steps ${name}: ${why}\nusage: procedure-steps ${name} --at <${Object.keys(mod.points).join("|")}> --session <sid> [--result <token>] ${mod.inlineInput ? "[--input-json '<json>' | --input <file>]" : "[--input <file>]"}\n` });
  const opts = parseFlags(argv, mod.inlineInput ? INLINE_FLAGS : FLAGS);
  if (!opts) return usage("bad arguments");
  if (opts.input !== undefined && opts.inputJson !== undefined) return usage("--input and --input-json exclude each other");
  if (!isSession(opts.session)) return usage("--session is missing or invalid");
  if (opts.at === undefined || !Object.prototype.hasOwnProperty.call(mod.points, opts.at)) return usage("--at is missing or unknown");
  const point = mod.points[opts.at];
  const bad = resultError(point, opts.result);
  if (bad) return usage(bad);
  if (!point.input && opts.input !== undefined) return usage("this point takes no --input");
  if (!point.input && opts.inputJson !== undefined) return usage("this point takes no --input-json");
  try {
    const input = point.input ? readInput(point.input, opts, mod.inlineInput) : undefined;
    return { code: 0, out: point.run(makeContext(name, mod, opts, input)), err: "" };
  } catch (e) {
    if (!(e instanceof Halt)) throw e;
    return { code: 0, out: formatContract({ action: e.action, hint: "Do not go on with this procedure; report the reason.", reason: R.inHint(e.message) }), err: "" };
  }
}

module.exports = { ...R, runModule, cli, whyOf, parseKv, parseInput, stop, blocked, need, isObject, isText };

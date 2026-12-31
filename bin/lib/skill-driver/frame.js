"use strict";
// What the skill drivers in skills/<name>/scripts/ share (#3331): the arguments, the stored state, the CLI
// calls and the answer. runDriver({name, file, points, flags, check}, argv) prints and exits.
//   points   {<point>: {results, optional, input, run(ctx)}}; results and input as in procedure-steps/lib/core.js
//   flags    more valued flags {"--x": "x"}; check(opts) -> the reason the arguments are refused, or null
// ROOT is AGENTS_MAIN_ROOT when it is set, the tree the printed commands run in.

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const core = require("../procedure-steps/lib/core");
const { parseFlags, isSession } = require("../../workflow/lib/directive-args");
const { formatContract, formatLines, percentEncode, RUN_LINES_RULE, RUN_CONTINUE_RULE } = require("../../workflow/lib/directive-output");
const { saveState, loadState, countAttempt } = require("../../workflow/lib/driver-state");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { getWorkflowPlansDir } = require("../../../hooks/lib/workflow-plans-dir");
const { resolveGitBash } = require("../../../hooks/lib/git-for-windows-locate");
const { bashPath } = require("../bash-path");

const { oneLine, inHint, step, renderBody, kinds, blocked, stop } = core;
const FLAGS = { "--at": "at", "--session": "session", "--result": "result", "--input": "input" };
const CLI_TIMEOUT_MS = 170000;
const HALT_HINT = "Do not go on with this skill; report the reason.";
const ROOT = process.env.AGENTS_MAIN_ROOT ? toWindowsPath(process.env.AGENTS_MAIN_ROOT) : core.ROOT;

const raw = (text) => ({ kind: "raw", text });
const linesOf = (text) => String(text || "").split(/\r?\n/).filter((l) => l !== "");

function exec(bin, args, { env, cwd, timeout = CLI_TIMEOUT_MS } = {}) {
  const r = spawnSync(bin, args.map(String), {
    encoding: "utf8", timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024, cwd, env: { ...process.env, ...env },
  });
  return { code: r.error ? null : r.status, out: r.stdout || "", err: r.error ? r.error.message : r.stderr || "" };
}

const gitBash = () => (bashPath() !== "bash" ? bashPath() : resolveGitBash() || "bash");
// cli(rel, args, {env, cwd, timeout}) -> {code, out, err}; code is null when the CLI did not finish.
const cli = (rel, args, opts) => exec(core.isBash(rel) ? gitBash() : process.execPath, [`${ROOT.replace(/\\/g, "/")}/${rel}`, ...args], opts);

function readText(file) {
  try {
    return fs.readFileSync(toWindowsPath(file), "utf8");
  } catch (e) {
    return blocked(`the --input file cannot be read: ${e.code || e.message}`);
  }
}

function how(body) {
  const k = kinds(body);
  return [k.has("step") || k.has("run") || k.has("cont") ? "Carry out the lines below top-down." : "", k.has("run") || k.has("cont") ? RUN_LINES_RULE : "",
    k.has("cont") ? RUN_CONTINUE_RULE : ""].filter(Boolean).join(" ");
}

// A header field a relayed line already carries is left out, so that each key is printed once.
function answer(action, body = [], { hint = "", reason = "", skill = "" } = {}) {
  const lines = renderBody(body);
  const header = formatContract({ action, skill, hint: inHint([how(body), hint].filter(Boolean).join(" ")), reason: inHint(reason) });
  return header.split("\n").filter((l) => l && !(/^(?:NEXT_SKILL|REASON)=/.test(l) && new RegExp(`^${l.split("=")[0]}=`, "m").test(lines)))
    .join("\n") + "\n" + lines;
}

function makeContext(def, opts, input) {
  const { session: sid } = opts;
  const stored = (what, fn) => {
    try {
      return fn();
    } catch (e) {
      return blocked(`the ${what} of ${def.name} cannot be stored: ${e.message}`);
    }
  };
  const ctx = {
    opts, sid, result: opts.result, input, cli, answer,
    get plansDir() {
      try {
        return getWorkflowPlansDir().replace(/\\/g, "/");
      } catch (e) {
        return stop(`the plans directory cannot be resolved: ${e.message}`);
      }
    },
    save: (state) => stored("state", () => saveState(sid, def.name, state)),
    count: (item, limit) => stored("attempt count", () => countAttempt(sid, def.name, item, limit)),
    load() {
      const s = loadState(sid, def.name);
      return s.ok ? s.data : blocked(`the state of ${def.name} is missing or broken (${s.error}); begin again at its first point`);
    },
    // json(what) -> the JSON object of a "text?" input; blocked when it is missing or no object.
    json(what) {
      core.need(input !== undefined, `this point needs --input <${what}>`);
      const value = core.parseInput(input, "the --input file");
      core.need(core.isObject(value), `the --input file must hold ${what}`);
      return value;
    },
    // then(point, rest, before) -> the STEP that names the next call of this driver.
    then: (point, rest = "", before = "Then run") => step(
      `${before}: node "$AGENTS_MAIN_ROOT/${def.file}" --at ${point}${sid ? ` --session ${sid}` : ""}${rest ? ` ${rest}` : ""}`),
    // question and options are plain text, or already encoded when encoded is true.
    ask(id, { question, options, encoded }, body = [], hint = "") {
      const shown = encoded ? options : options.map((o, i) => `${i + 1}) ${oneLine(o)}`).join(" | ");
      const enc = encoded ? (v) => v : percentEncode;
      const text = ["Decode QUESTION and OPTIONS_DISPLAY (percent-encoded) and ask with AskUserQuestion, metadata.source = the ASK_ID value.",
        how(body), hint].filter(Boolean).join(" ");
      return formatLines([["ACTION", "ask_user"], ["QUESTION", enc(question)], ["ASK_ID", id], ["OPTIONS_DISPLAY", enc(shown)],
        ["NEXT_HINT", `'${inHint(text)}'`]]) + renderBody(body);
    },
  };
  return ctx;
}

function usageError(def, opts) {
  if (!opts) return "bad arguments";
  if (!Object.prototype.hasOwnProperty.call(def.points, opts.at || "")) return "--at is missing or unknown";
  if (opts.session !== undefined && !isSession(opts.session)) return "--session is invalid";
  const refused = def.check ? def.check(opts) : opts.session === undefined && "--session is missing";
  if (refused) return refused;
  const p = def.points[opts.at];
  if (opts.result === undefined) {
    if (p.results && !p.optional) return "this point needs --result";
  } else if (!p.results || !(Array.isArray(p.results) ? p.results.includes(opts.result) : p.results.test(opts.result))) {
    return `--result ${JSON.stringify(opts.result)} is not accepted at this point`;
  }
  if (opts.input === undefined) return p.input === "text" ? "this point needs --input" : null;
  return p.input ? null : "this point takes no --input";
}

function runDriver(def, argv) {
  const opts = parseFlags(argv, { valued: { ...FLAGS, ...def.flags } });
  const wrong = usageError(def, opts);
  if (wrong) {
    process.stderr.write(`${def.name}: ${wrong}\nusage: --at <${Object.keys(def.points).join("|")}> --session <sid> [--result <token>] [--input <file>]\n`);
    process.exitCode = 2;
    return;
  }
  const point = def.points[opts.at];
  let out;
  try {
    const input = point.input && opts.input !== undefined && !point.inputIsPath ? readText(opts.input) : opts.input;
    out = point.run(makeContext(def, opts, input));
  } catch (e) {
    if (typeof e.action !== "string") throw e;
    out = answer(e.action, e.body || [], { hint: HALT_HINT, reason: e.message });
  }
  process.stdout.write(out);
}

module.exports = { ...core, ROOT, HALT_HINT, raw, linesOf, exec, cli, answer, runDriver };

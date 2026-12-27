"use strict";
// main.js --primary <N> [--exclude <csv>] [--max-candidates <n>] — the bounded part of find-companion-issues.sh
// (output format and exit codes: its header). stdin: the identifiers, one per line. cwd: the target checkout.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const proc = require("../../lib/session-sync/proc");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { toMsys2Posix } = require("../../workflow/lib/workflow-init/spawn-env");
const { loadLimits, WIP_BACKSTOP_MARGIN_SEC } = require("./limits");
const { createGhClient, stopRegistered, killThrough, LAUNCH } = require("./gh-client");
const { createSources } = require("./sources");
const { evaluate } = require("./evaluate");

const BIN = path.join(__dirname, "..", "..");
const WATCHDOG = toMsys2Posix(path.join(BIN, "run-with-timeout.sh"));
const WIP_STATE = toMsys2Posix(path.join(BIN, "github-issues", "wip-state.sh"));

function parseArgs(argv) {
  const out = { primary: 0, exclude: [], max: 5 };
  const positive = (flag, text) => {
    if (!/^[0-9]+$/.test(text || "") || Number(text) < 1) throw new Error(`${flag} needs a positive integer`);
    return Number(text);
  };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === "--primary") out.primary = positive(flag, value);
    else if (flag === "--max-candidates") out.max = positive(flag, value);
    else if (flag === "--exclude" && value !== undefined) out.exclude = value.split(",").map((s) => s.trim()).filter((s) => /^[0-9]+$/.test(s)).map(Number);
    else throw new Error(`unknown or incomplete argument: ${flag}`);
  }
  if (out.primary === 0) throw new Error("--primary <N> is required");
  return out;
}

// The report of one run: every cut and failure goes to stdout as a line and to stderr as a REASON.
function createReport() {
  const lines = [];
  const reason = (code, detail) => process.stderr.write(`[companion] REASON=${code} ${detail}\n`);
  const text = (fields) => Object.entries(fields).map(([k, v]) => `${k}=${String(v).replace(/\s/g, "_")}`).join(" ");
  return {
    note(code, fields) {
      lines.push(`NOTICE\t${code}\t${text(fields)}`);
      reason(code, text(fields));
    },
    // unreadableLines(list, shown) -> stdout lines: the first few by number, the rest as a count.
    unreadableLines(list, shown) {
      for (const code of new Set(list.map((u) => u.reason))) {
        reason(code, text({ unreadable: list.filter((u) => u.reason === code).map((u) => u.number).join(",") }));
      }
      const out = list.slice(0, shown).map((u) => `UNREADABLE\t${u.number}\t${u.reason}`);
      return list.length > shown ? out.concat(`UNREADABLE_REST\t${list.length - shown}`) : out;
    },
    lines,
  };
}

// checkWip(numbers, need, ctx) -> {verdicts: Map(number -> same|other|none|unknown), cause}; cause says why some may
// be missing. The numbers go in rank order: the check stops once `need` of them are free.
async function checkWip(numbers, need, { client, limits, env }) {
  const left = client.remaining("wip");
  if (left <= 0) return { verdicts: new Map(), cause: "deadline" };
  const args = [
    LAUNCH, "wip", "bash", WATCHDOG, String(Math.ceil(left / 1000) + WIP_BACKSTOP_MARGIN_SEC), "bash", WIP_STATE, "check-many",
    "--need", String(need), "--gh-max", String(limits.wipCalls), "--gh-timeout", String(Math.ceil(limits.ghCallMs / 1000)), ...numbers.map(String),
  ];
  const r = await proc.run("bash", args, {
    deadlineMs: left, encoding: "utf8", env: { ...env, COMPANION_NAME_PREFIX: "wip" }, kill: killThrough((name) => stopRegistered(name, env), "wip"),
  });
  const verdicts = new Map([...r.stdout.matchAll(/^([0-9]+)\t(same|other|none|unknown)\r?$/gm)].map((m) => [Number(m[1]), m[2]]));
  const calls = /^GH_CALLS=([0-9]+)\r?$/m.exec(r.stderr);
  client.addExternal(calls ? Number(calls[1]) : limits.wipCalls);
  const stopped = /^STOP_REASON=([a-z-]+)\r?$/m.exec(r.stderr);
  const cause = r.timedOut ? "deadline" : stopped ? stopped[1] : r.code === 0 ? "unknown-holder" : "gh-failed";
  return { verdicts, cause };
}

async function extract(opts, identifiers, ctx) {
  const { client, limits, report } = ctx;
  const sources = createSources({ client, limits, note: report.note });
  const { issue: primary, reason, step } = await sources.readPrimary(opts.primary);
  if (!primary) {
    report.note(reason, { phase: "fixed", step });
    return { code: 4, lines: report.lines };
  }
  const numbers = await sources.candidateNumbers(primary, identifiers, opts.exclude);
  const { issues, unreadable } = numbers.length > 0
    ? await sources.readCandidates(numbers, primary, identifiers, opts.exclude) : { issues: [], unreadable: [] };
  const ranked = evaluate({ primary, candidates: issues, identifiers, exclude: opts.exclude });

  let rows = [];
  if (ranked.length > 0) {
    const { verdicts, cause } = await checkWip(ranked.map((r) => r.number), opts.max, ctx);
    const wipOf = (r) => (["same", "none"].includes(verdicts.get(r.number)) ? "checked" : "unverified");
    rows = ranked.filter((r) => verdicts.get(r.number) !== "other").slice(0, opts.max).map((r) => ({ ...r, wip: wipOf(r) }));
    const open = rows.filter((r) => r.wip === "unverified").length;
    if (open > 0) report.note("wip-unverified", { count: open, cause });
  }
  const lines = [
    ...rows.map((r) => [r.number, r.title, r.reasons.join(","), r.state, r.sibling, r.wip].join("\t")),
    ...report.unreadableLines(unreadable, limits.unreadableShown), ...report.lines,
  ];
  return { code: unreadable.length > 0 || report.lines.length > 0 ? 3 : 0, lines };
}

// The message of an error can quote what was being read, so only its name and place are told.
function describeError(e) {
  const at = /\(?([^\s(]+:\d+):\d+\)?$/m.exec(String(e && e.stack).split("\n").find((l) => /^\s+at /.test(l)) || "");
  return { phase: "internal", error: (e && e.name) || "Error", at: at ? path.basename(at[1]) : "unknown" };
}

async function main() {
  const startedAt = Date.now();
  let opts;
  let limits;
  try {
    opts = parseArgs(process.argv.slice(2));
    limits = loadLimits();
  } catch (e) {
    process.stderr.write(`[companion] ${e.message}\n`);
    return 2;
  }

  const given = process.env.COMPANION_PID_DIR;
  let ownDir = null;
  let client = null;
  let result;
  const report = createReport();
  try {
    if (!given) ownDir = fs.mkdtempSync(path.join(os.tmpdir(), "companion-pids-"));
    const env = { ...process.env, COMPANION_PID_DIR: given ? toWindowsPath(given) : ownDir.replace(/\\/g, "/") };
    client = createGhClient({ limits, startedAt, env });
    const identifiers = process.stdin.isTTY ? [] : fs.readFileSync(0, "utf8").split(/\r?\n/).filter(Boolean);
    result = await extract(opts, identifiers, { client, limits, env, report });
  } catch (e) {
    report.note("gh-failed", describeError(e));
    result = { code: 4, lines: report.lines };
  } finally {
    if (ownDir) {
      // Windows may hold the files of a process that was just stopped.
      try { fs.rmSync(ownDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* only a temporary directory */ }
    }
  }
  process.stdout.write(result.lines.map((l) => `${l}\n`).join(""));
  process.stderr.write(`[companion] GH_CALLS=${client ? client.counts().total : 0}\n`);
  return result.code;
}

main().then((code) => { process.exitCode = code; });

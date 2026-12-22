"use strict";
// Fixture of tests/hooks/feature-3019-pm-instructions.js (#3019). No case markers.
// A world is its own pinned state/plans pair: the PM owner lookup scans every state file, so worlds never
// share one. Every child (probe, CLI, hook) runs from one fixture repo (origin github.com/o/r) with the
// #2941 fake gh first on PATH, no session id, an empty transcript base and a temp HOME. The PM owner of an
// issue is the active PM whose state lists it, else the one listing its nearest ancestor in the fake gh map
// (W.setMap parent chains), read by `bin/pm-state owner` (#2942, #3205).
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");
const { contextOf } = require("../../lib/hook-context");
const P = require("../../lib/pm-state-fixture");

const ROOT = P.ROOT;
const FAKE_GH = path.join(ROOT, "tests", "bin", "feature-2941-pm-state-cli", "fake-gh.js");
const SSOT_MD = path.join(ROOT, "skills", "_shared", "pm-supervisor-duties.md");
const CLI = path.join(ROOT, "bin", "pm-instructions");
const PROBE = path.join(__dirname, "probe.js");
// The test seam the library must honor: an absolute path that replaces the SSOT md (assumption, see report).
const MD_ENV = "PM_INSTRUCTIONS_MD_PATH";
const MAX_BYTES = 8192;
// The heading contract from the detail plan's SSOT md section-structure table, written here independently of sections.js.
const CONTRACT = [
  { h2: "PM session", h3: "Session start", recipient: "pm", timing: "session-start" },
  { h2: "PML2 delta", h3: "Session start", recipient: "pml2", timing: "session-start" },
  { h2: "Workflow session", h3: "Issue start", recipient: "workflow", timing: "issue-start" },
  { h2: "Workflow session", h3: "Before companion presentation", recipient: "workflow", timing: "before-companions" },
  { h2: "Workflow session", h3: "Before plan confirmation sentinel", recipient: "workflow", timing: "before-plan-confirm" },
  { h2: "Workflow session", h3: "Before user verification", recipient: "workflow", timing: "before-user-verification" },
  { h2: "Workflow session", h3: "After Final Report", recipient: "workflow", timing: "after-final-report" },
];
const TIMING_KEYS = ["session-start", "issue-start", "before-companions", "before-plan-confirm", "before-user-verification", "after-final-report"];
// #3144 replaced the [interim: #2991] lines with the Review request mechanism; #3056 rewrote its lines per repo.
const INTERIM_ISSUES = [2943, 2944, 3057, 3118];
const mark = (c) => `BODY-${c.recipient}-${c.timing}`;
const byKey = (recipient, timing) => CONTRACT.find((c) => c.recipient === recipient && c.timing === timing);
// The session-start bundles: pm -> its one section; workflow -> issue-start only (#3144: the two review
// timings are fetched through --timing at their checkpoint).
// #3056: a PML2 PM gets the pm bundle followed by the pml2 one.
const BUNDLE = {
  pm: [byKey("pm", "session-start")],
  pml2: [byKey("pm", "session-start"), byKey("pml2", "session-start")],
  workflow: [byKey("workflow", "issue-start")],
};

// fixtureMd({drop, body}) -> an SSOT-shaped md whose every section carries its own BODY marker line;
// drop {h2, h3?} leaves that heading out; body {h2, h3, text} replaces one section's text.
function fixtureMd(o = {}) {
  const out = ["# PM supervisor duties (fixture)", "", "<!-- BODY-in-a-comment must never be injected -->", ""];
  let h2 = null;
  for (const c of CONTRACT) {
    const dropH2 = o.drop && o.drop.h2 === c.h2 && !o.drop.h3;
    if (c.h2 !== h2) { h2 = c.h2; if (!dropH2) out.push(`## ${c.h2}`, ""); }
    if (dropH2 || (o.drop && o.drop.h2 === c.h2 && o.drop.h3 === c.h3)) continue;
    const text = o.body && o.body.h2 === c.h2 && o.body.h3 === c.h3 ? o.body.text : `- ${mark(c)} directive line.`;
    out.push(`### ${c.h3}`, "", text, "");
  }
  return out.join("\n");
}

// #3328 S6: a contract entry with `md` lives in that part file, relative to the duties md's directory. The
// locations come from sections.js CONTRACT, so these helpers serve the md both before and after the split.
const codeContract = () => require(path.join(ROOT, "hooks", "lib", "pm-instructions", "sections.js")).CONTRACT;
const partFiles = (mainFile) => [...new Set(codeContract().filter((c) => c.md).map((c) => path.join(path.dirname(mainFile), c.md)))];

// contractText() -> the text of the real duties md followed by each part file the contract names.
function contractText() {
  return [SSOT_MD, ...partFiles(SSOT_MD)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
}

// h2Block(lines, h2) -> [start, end) of that H2 up to the next H1/H2, or null.
function h2Block(lines, h2) {
  const a = lines.indexOf(`## ${h2}`);
  if (a < 0) return null;
  let b = a + 1;
  while (b < lines.length && !/^#{1,2} /.test(lines[b])) b++;
  return [a, b];
}

// writeDuties(file, text) — the md at file; each contract H2 that the contract places in a part file moves
// there (the part is written even when text lacks that H2, so a dropped heading stays heading_missing).
function writeDuties(file, text) {
  let lines = text.split(/\r?\n/);
  const parts = new Map();
  for (const c of codeContract().filter((x) => x.md)) {
    const at = h2Block(lines, c.h2);
    const part = parts.get(c.md) || ["# PM supervisor duties part (fixture)", ""];
    if (at) { part.push(...lines.slice(at[0], at[1])); lines = lines.slice(0, at[0]).concat(lines.slice(at[1])); }
    parts.set(c.md, part);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join("\n"));
  for (const [rel, part] of parts) {
    const f = path.join(path.dirname(file), rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, part.join("\n"));
  }
}

// headingPairs(text) -> {h2: Map<name, count>, pairs: Map<"h2/h3", count>} of the comment-free text.
function headingPairs(text) {
  const clean = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<!--[\s\S]*$/, "");
  const h2 = new Map();
  const pairs = new Map();
  let cur = null;
  for (const line of clean.split(/\r?\n/)) {
    let m = /^## (.+?)\s*$/.exec(line);
    if (m) { cur = m[1]; h2.set(cur, (h2.get(cur) || 0) + 1); continue; }
    m = /^### (.+?)\s*$/.exec(line);
    if (m && cur) pairs.set(`${cur}/${m[1]}`, (pairs.get(`${cur}/${m[1]}`) || 0) + 1);
  }
  return { h2, pairs };
}

function makeShared(tmp) {
  const S = { tmp, repo: path.join(tmp, "repo"), ghBin: path.join(tmp, "gh-bin"), home: path.join(tmp, "home"), cfg: path.join(tmp, "cfg"), transcripts: path.join(tmp, "transcripts"), mdDir: path.join(tmp, "md") };
  for (const d of [S.repo, S.ghBin, S.home, S.cfg, S.transcripts, S.mdDir]) fs.mkdirSync(d, { recursive: true });
  gitInit(S.repo);
  const g = cp.spawnSync("git", ["-C", S.repo, "remote", "add", "origin", "https://github.com/o/r.git"], { encoding: "utf8", timeout: 30000 });
  if (g.status !== 0) throw new Error(`git remote add: ${g.stderr}`);
  fs.writeFileSync(path.join(S.ghBin, "gh"), `#!/bin/bash\nexec node '${P.fwd(FAKE_GH)}' "$@"\n`, { mode: 0o755 });
  // md(name, text) -> the absolute path of a fixture md (text null -> a path that does not exist), in a directory
  // of its own so its part files (writeDuties) never meet another fixture's.
  S.md = (name, text) => {
    const f = path.join(S.mdDir, name, path.basename(SSOT_MD));
    if (text !== null) writeDuties(f, text);
    return f;
  };
  return S;
}

// HOME / USERPROFILE / CLAUDE_CONFIG_DIR: an in-process census (#3228) reads the sessions dir and
// <os.homedir()>/.agents/session-reservations; never the developer's real ones.
const PINS = ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR", "HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR"];

function makeWorld(S, name) {
  const dir = path.join(S.tmp, `world-${name}`);
  const W = { dir, state: path.join(dir, "state"), plans: path.join(dir, "plans"), log: path.join(dir, "gh.log"), map: path.join(dir, "gh-map.json") };
  for (const d of [W.state, W.plans]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(W.log, "");
  fs.writeFileSync(W.map, "{}");
  // within(fn) — runs fn with this world's pins in process.env (the seeders resolve their paths from it).
  W.within = (fn) => {
    const saved = PINS.map((k) => process.env[k]);
    process.env.WORKFLOW_STATE_DIR = W.state;
    process.env.WORKFLOW_PLANS_DIR = W.plans;
    process.env.HOME = S.home;
    process.env.USERPROFILE = S.home;
    process.env.CLAUDE_CONFIG_DIR = path.join(S.home, ".claude");
    try { return fn(); } finally { PINS.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; }); }
  };
  W.pm = (sid, value) => W.within(() => P.seedPm(sid, value));
  W.plain = (sid) => W.within(() => P.seedState(sid, { wfInit: "complete" }));
  W.intent = (sid, refs) => W.within(() => {
    const f = require(path.join(ROOT, "hooks", "lib", "plans-artifact-registry.js")).getPlansArtifactPath(sid, "intent");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `# Intent\n\n## Issues\n\n${refs.map((r) => `- ${r}: fixture issue`).join("\n")}\n\n## Background\n\nfixture\n`);
  });
  W.progress = (sid, factLine) => W.within(() => {
    const f = require(path.join(ROOT, "hooks", "lib", "progress-file.js")).progressPathFor(sid);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `# Session progress\n\n## Current state\n\nfixture\n\n## Facts to carry over\n\n### User decisions\n\n- ${factLine}\n`);
  });
  W.setMap = (m) => fs.writeFileSync(W.map, JSON.stringify(m));
  W.ghCalls = () => fs.readFileSync(W.log, "utf8").split("\n").filter(Boolean).length;
  W.ghLog = () => fs.readFileSync(W.log, "utf8");
  // env(extra) -> the child env; an extra value of null removes that key.
  W.env = (extra = {}) => {
    const e = Object.assign({}, process.env, {
      WORKFLOW_STATE_DIR: W.state, WORKFLOW_PLANS_DIR: W.plans, CLAUDE_TRANSCRIPT_BASE_DIR: S.transcripts,
      HOME: S.home, USERPROFILE: S.home, AGENTS_MAIN_ROOT: S.cfg, CLAUDE_PROJECT_DIR: S.repo,
      CLAUDE_CONFIG_DIR: path.join(S.home, ".claude"),
      PM_FAKE_GH_LOG: W.log, PM_FAKE_GH_MAP: W.map,
    });
    for (const k of ["CLAUDE_CODE_SESSION_ID", MD_ENV, "PM_FAKE_GH_SLEEP_MS", "PM_FAKE_GH_MODE", "PM_FAKE_GH_SIDE", "PM_FAKE_GH_PM_STORE"]) delete e[k];
    for (const [k, v] of Object.entries(extra)) { if (v === null) delete e[k]; else e[k] = String(v); }
    const pathKey = Object.keys(e).find((k) => k.toUpperCase() === "PATH") || "PATH";
    e[pathKey] = `${S.ghBin}${path.delimiter}${e[pathKey] || ""}`;
    return e;
  };
  const spawn = (argv, extra, input) => {
    const before = W.ghCalls();
    const t0 = Date.now();
    const r = cp.spawnSync(process.execPath, argv, { cwd: S.repo, env: W.env(extra), input: input || "", encoding: "utf8", timeout: 90000 });
    return { code: r.status, out: r.stdout || "", err: `${r.stderr || ""}${r.error ? String(r.error) : ""}`, ms: Date.now() - t0, calls: W.ghCalls() - before };
  };
  // probe(req, extra) -> {code, out, err, ms, calls, value}: one getPmInstructionsInjection call in a child
  // (./probe.js); a non-zero exit (the module missing, an uncaught throw) is thrown with its stderr.
  W.probe = (req, extra) => {
    const r = spawn([PROBE, JSON.stringify(req)], extra);
    if (r.code !== 0) {
      const lines = r.err.split("\n");
      const why = lines.find((l) => /^\w*Error\b|Cannot find module/.test(l.trim())) || lines.slice(0, 4).join(" | ");
      throw new Error(`probe exit=${r.code}: ${why.trim()}`);
    }
    const j = JSON.parse(r.out);
    return Object.assign(r, { value: j.out, innerMs: j.ms });
  };
  // cli(args, extra) -> bin/pm-instructions; throws while the CLI does not exist (an exit 1 must not pass by accident).
  W.cli = (args, extra) => {
    if (!fs.existsSync(CLI)) throw new Error("bin/pm-instructions does not exist");
    return spawn([CLI, ...args], extra);
  };
  W.pmState = (args) => {
    const r = spawn([path.join(ROOT, "bin", "pm-state"), ...args]);
    if (r.code !== 0) throw new Error(`pm-state ${args.join(" ")} exit=${r.code}: ${r.err}`);
    return JSON.parse(r.out.trim());
  };
  // hook(file, sid, event, extra, over) -> {code, err, ctx}: the hook's additionalContext ("" when absent);
  // over (optional) replaces hook input fields, e.g. {source: "startup"}.
  // args (optional) are the hook's argv after its path, e.g. ["1"] for hooks/pm-duties-slot.js part 1 (#3056 p3 S1).
  W.hook = (file, sid, event, extra, over, args) => {
    const base = { session_id: sid, hook_event_name: event, source: event === "SessionStart" ? "resume" : undefined, cwd: S.repo, transcript_path: path.join(S.transcripts, `${sid}.jsonl`) };
    const input = JSON.stringify(Object.assign(base, over));
    const r = spawn([path.join(ROOT, "hooks", file), ...(args || [])], extra, input);
    return Object.assign(r, { ctx: contextOf(file, event, r.out) });
  };
  // eventCtx(file, sid, event, extra, over) -> W.hook's result whose ctx also carries, for session-start.js, the
  // pm-duties-slot.js parts 1..n its part 0 announces (`parts 1..n (set=…)`): the body of the duties now comes in the
  // slot outputs of the same event (#3056 p3 S1), so a test of what a SessionStart delivers reads part 0 + slots.
  W.eventCtx = (file, sid, event, extra, over) => {
    const r = W.hook(file, sid, event, extra, over);
    const m = file === "session-start.js" ? /parts 1\.\.(\d+) \(set=[0-9a-f]{12}\)/.exec(r.ctx) : null;
    if (!m) return r;
    const parts = Array.from({ length: Number(m[1]) }, (_, i) => W.hook("pm-duties-slot.js", sid, event, extra, over, [String(i + 1)]).ctx);
    return Object.assign(r, { ctx: [r.ctx].concat(parts).join("\n") });
  };
  return W;
}

const brief = (r) => `code=${r.code} value=${JSON.stringify(r.value === undefined ? r.out : r.value).slice(0, 600)} err=${String(r.err).slice(0, 300)}`;
const firstLine = (s) => String(s).split("\n")[0];

module.exports = {
  ROOT, SSOT_MD, CLI, MD_ENV, MAX_BYTES, CONTRACT, TIMING_KEYS, INTERIM_ISSUES, BUNDLE, mark, byKey,
  fixtureMd, headingPairs, contractText, writeDuties, makeShared, makeWorld, brief, firstLine, P,
};

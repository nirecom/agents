"use strict";
// bin/lib/review-baseline/commands.js — the subcommands of bin/review-baseline (#2929). Each returns
// the stdout text; a BaselineError is exit 11 (BASELINE_FAILED) at the CLI.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const store = require("./store");
const { BaselineError, openRepo, toWindowsPath } = require("./git");
const { decideLoopScope } = require("./scope");
const { renderPlanDelta, blobDiff } = require("./diff");

const PLAN_ENTRY = "draft.md";
const cwdOf = (o) => toWindowsPath(o.repo || process.cwd());

// roundRows(sid, format) — the round rows, then the parked rows the next preflight appends: --fallback-brief
// reads the scope before that preflight.
function roundRows(sid, format) {
  const { readRows, parkedRows } = require("../codex-review-loop/review-rounds-store");
  try {
    return readRows(sid, format, { strict: true }).parsed.concat(parkedRows(sid, format));
  } catch (e) {
    throw new BaselineError("read", `review-baseline: the round record of ${format} cannot be read (${e.message}); ${store.READ_HINT}`);
  }
}

function hashDraft(repo, draft, write) {
  const abs = path.resolve(toWindowsPath(draft));
  const r = repo.git(["hash-object"].concat(write ? ["-w"] : [], ["--", abs]));
  if (r.status !== 0) throw new BaselineError("write", `review-baseline: cannot hash ${abs} (${r.err.trim()}); ${store.WRITE_HINT}`);
  return { abs, oid: r.out.trim() };
}

// worktreeEntries(mode, o, record) — worktree-entries.sh over the working tree against the record.
function worktreeEntries(mode, o, record) {
  const script = path.join(__dirname, "worktree-entries.sh").replace(/\\/g, "/");
  const args = [script, mode, cwdOf(o).replace(/\\/g, "/"), record.tree, record.head || "", o["base-state"] || "auto"];
  const r = spawnSync("bash", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) {
    const why = String(r.stderr || (r.error && r.error.message) || "").trim();
    throw new BaselineError("read", `review-baseline: the change since ${record.tree || "the merge base"} cannot be listed (${why}); ${store.READ_HINT}`);
  }
  return r.stdout || "";
}

// changedPaths(o, record) — the paths whose current version differs from the record (#2929 Step 4):
// a plan's one draft, the index blobs for test-review, the working tree for every other format.
function changedPaths(o, record) {
  if (o.draft) return record.entries[PLAN_ENTRY] === hashDraft(openRepo(cwdOf(o)), o.draft, false).oid ? [] : [PLAN_ENTRY];
  if (o.format === "test-review") return require("../test-review-input/index-record").indexChanges(cwdOf(o), record).changed;
  return worktreeEntries("changed", o, record).split("\0").filter(Boolean);
}

// droppedStillDiffers(o, record, dropped) — whether a pending Dropped path still has a change to send.
// A plan's one path is the draft itself. Code lists untracked files whatever the base state, so that a
// withheld listing never reads as "nothing left".
function droppedStillDiffers(o, record, dropped) {
  if (dropped.state !== "pending" || o.draft) return false;
  const { paths } = dropped.record;
  if (o.format === "test-review") return require("../test-review-input/index-record").droppedToSend(cwdOf(o), record, paths).length > 0;
  const changed = new Set(changedPaths(Object.assign({}, o, { "base-state": "RECORDED" }), record));
  return paths.some((p) => changed.has(p));
}

function readSentOrFail(sid, format) {
  try {
    return store.readSent(sid, format);
  } catch (e) {
    throw new BaselineError("read", `review-baseline: the sent record of ${format} cannot be read (${e.message}); ${store.READ_HINT}`);
  }
}

// scope — scope=<full|delta|unchanged|extra-delta|extra-exhausted>, recorded=<0|1>, last_exit=<n|>,
// tree=/head= of the record (empty without one).
function scope(o) {
  const record = store.readBaseline({ sid: o.session, format: o.format, cwd: cwdOf(o) });
  const rows = roundRows(o.session, o.format);
  const dropped = store.readDroppedOrFail(o.session, o.format);
  const changed = !record || changedPaths(o, record).length > 0 || droppedStillDiffers(o, record, dropped);
  const { readReentry } = require("../../../hooks/workflow-state/reentry");
  const rr = readReentry(o.session, o.format);
  if (rr.state === "unreadable") throw new BaselineError("read", `review-baseline: the workflow state of ${o.session} cannot be read; ${store.READ_HINT}`);
  const d = decideLoopScope({ recorded: Boolean(record), versionRun: record && record.run, changed, rows, reentry: rr.reentry, openAt: rr.openAt });
  if (d.error) throw new BaselineError("read", `review-baseline: ${d.error}; ${store.READ_HINT}`);
  const last = rows.filter((r) => r && Number.isInteger(r.exit)).pop();
  return `scope=${d.scope}\nrecorded=${record ? 1 : 0}\nlast_exit=${last ? last.exit : ""}\ntree=${record ? record.tree : ""}\nhead=${record && record.head ? record.head : ""}`;
}

// render-plan-delta — writes the sent record of a plan round; with --out and a record, the delta input.
function renderPlan(o) {
  const cwd = cwdOf(o);
  const repo = openRepo(cwd);
  const { abs, oid } = hashDraft(repo, o.draft, true);
  const head = repo.git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  store.writeSent(o.session, o.format, { entries: { [PLAN_ENTRY]: oid }, head: head.status === 0 ? head.out.trim() : null });
  if (!o.out) return "";
  const record = store.readBaseline({ sid: o.session, format: o.format, cwd });
  if (!record || !record.entries[PLAN_ENTRY]) throw new BaselineError("read", `review-baseline: no recorded ${PLAN_ENTRY} to diff against; ${store.READ_HINT}`);
  const hunksOnly = Boolean(o["hunks-only"]);
  const draftPath = hunksOnly ? path.basename(abs) : abs.replace(/\\/g, "/");
  const text = renderPlanDelta({ repo, format: o.format, draftPath, oldOid: record.entries[PLAN_ENTRY], newOid: oid, hunksOnly });
  fs.writeFileSync(path.resolve(toWindowsPath(o.out)), text);
  return `delta_input=${o.out}`;
}

// sent-from-scope-out — the sent record of a code round from review-code-codex --scope-out
// ("<kind>\t<path>[\t<oid>[\t<mode>]]" lines, kind ADOPTED|INCOMING|DROPPED|WITHHELD, optionally
// CP_-prefixed; its BASE_TREE / HEAD lines win over --base-tree / --head). --partial marks a cut-off input.
function sentFromScopeOut(o) {
  if (!o["scope-out"]) throw Object.assign(new Error("--scope-out is required"), { usage: true });
  let text;
  try { text = fs.readFileSync(path.resolve(toWindowsPath(o["scope-out"])), "utf8"); } catch (e) {
    throw new BaselineError("write", `review-baseline: the scope-out cannot be read (${e.message}); ${store.WRITE_HINT}`);
  }
  const sent = { entries: {}, modes: {}, dropped: [], withheld: [], base_tree: o["base-tree"] || null, head: o.head || null };
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const f = line.split("\t");
    const kind = f[0].replace(/^CP_/i, "").toLowerCase();
    if (kind === "base_tree" || kind === "head") {
      if (/^[0-9a-f]{40,64}$/.test(f[1] || "")) sent[kind] = f[1];
      continue;
    }
    const oid = f.find((x, i) => i > 0 && /^([0-9a-f]{40,64}|-)$/.test(x));
    const p = f.find((x, i) => i > 0 && x !== oid);
    if (!p) continue;
    if (kind === "adopted" || kind === "incoming") {
      if (!oid) throw new BaselineError("write", `review-baseline: ${kind.toUpperCase()} without an oid in the scope-out: ${p}; ${store.WRITE_HINT}`);
      sent.entries[p] = oid;
      const mode = f.find((x, i) => i > 1 && /^(100644|100755|120000|160000)$/.test(x));
      if (mode) sent.modes[p] = mode;
    } else if (kind === "dropped") sent.dropped.push(p);
    else if (kind === "withheld") sent.withheld.push(p);
  }
  if (o.partial) sent.partial = true;
  store.writeSent(o.session, o.format, sent);
  return `entries=${Object.keys(sent.entries).length}\ndropped=${sent.dropped.length}`;
}

// sent-show — sent=<0|1>, partial=<0|1>: whether a round has a version to record, and whether its input was cut off.
function sentShow(o) {
  const sent = readSentOrFail(o.session, o.format);
  return `sent=${sent ? 1 : 0}\npartial=${sent && sent.partial ? 1 : 0}`;
}

function clearSent(o) {
  fs.rmSync(require("./records").sentPath(o.session, o.format, { forWrite: true }), { force: true });
  return "cleared=1";
}

function readInputFile(o, flag) {
  if (o[flag] === undefined) return null;
  const file = path.resolve(toWindowsPath(o[flag]));
  try { return { file, text: fs.readFileSync(file, "utf8") }; } catch (e) {
    throw new BaselineError("write", `review-baseline: --${flag} ${file} cannot be read (${e.message}); ${store.WRITE_HINT}`);
  }
}

// readSettled(o) — the settled.json of a grouped fallback review (--settled), or null (#3373).
function readSettled(o) {
  const file = readInputFile(o, "settled");
  return file && JSON.parse(file.text);
}

const unreviewedLines = (paths, unsendable = []) => paths.map((p) => `${unsendable.includes(p) ? "unsendable" : "unreviewed"}=${p}`);

// record --from-sent [--read-log <file>] [--answer <file>] | --settled <file> — the read record of the MCP server and
// the reviewer's final answer. With either, a test-review target not read is Dropped and printed as
// unreviewed=<path>; --settled brings the unreviewed files already decided; without them the round is recorded as sent.
function recordFromSent(o) {
  const log = readInputFile(o, "read-log");
  const answer = readInputFile(o, "answer");
  const settled = readSettled(o);
  const built = readSentOrFail(o.session, o.format);
  if (!built) return "recorded=0";
  const settles = Boolean(settled) || (o.format === "test-review" && Boolean(log || answer));
  let sent = built;
  if (settled) sent = require("./served").withDropped(cwdOf(o), built, settled.dropped);
  else if (settles) sent = require("./served").reconcileServed({ cwd: cwdOf(o), sent: built, readLog: log ? log.file : null, answer: answer ? answer.text : "" });
  const unsendable = settled ? settled.unsendable : [];
  const meta = { round: o.round ? Number(o.round) : null, scope: o.scope || null, run: o["run-id"] || null, unsendable };
  const commit = store.recordBaseline({ sid: o.session, format: o.format, cwd: cwdOf(o), sent, meta });
  try { clearSent(o); } catch (e) { throw store.afterRecordFail("the sent record could not be removed", e); }
  return ["recorded=1", `commit=${commit}`, ...(settles ? unreviewedLines(sent.dropped, unsendable) : [])].join("\n");
}

// must-read-show [--targets-out <file>] — must_read=<path> for each target this round's input lists for the reviewer
// to read itself; the file gets [{path, base, blob}], what review-plan-codex --targets takes.
function mustReadShow(o) {
  const sent = readSentOrFail(o.session, o.format);
  const paths = (sent && sent.must_read) || [];
  if (o["targets-out"]) {
    const targets = paths.map((p) => ({ path: p, base: (sent.bases && sent.bases[p]) || "-", blob: sent.entries[p] }));
    fs.writeFileSync(path.resolve(toWindowsPath(o["targets-out"])), `${JSON.stringify(targets, null, 2)}\n`);
  }
  return paths.map((p) => `must_read=${p}`).join("\n");
}

function show(o) {
  const record = store.readBaseline({ sid: o.session, format: o.format, cwd: cwdOf(o) });
  if (!record) return "";
  return Object.keys(record.entries).sort().map((p) => `${p}\t${record.entries[p]}`).join("\n");
}

// confirm-target — recorded=0 without a record (or a repository); else recorded=1 and the diff since it.
function confirmTarget(o) {
  let repo;
  try { repo = openRepo(cwdOf(o)); } catch (e) {
    if (e instanceof BaselineError && e.kind === "repo") return "recorded=0";
    throw e;
  }
  const record = store.readBaseline({ sid: o.session, format: o.format, cwd: cwdOf(o) });
  if (!record) return "recorded=0";
  if (o.draft) {
    const old = record.entries[PLAN_ENTRY];
    if (!old) throw new BaselineError("read", `review-baseline: the record holds no ${PLAN_ENTRY}; ${store.READ_HINT}`);
    return `recorded=1\n${blobDiff(repo, old, hashDraft(repo, o.draft, true).oid, PLAN_ENTRY)}`;
  }
  return `recorded=1\n${worktreeEntries("diff", o, record)}`;
}

function droppedShow(o) {
  const d = store.readDropped(o.session, o.format);
  const lines = [`state=${d.state}`];
  if (d.record && Array.isArray(d.record.paths)) lines.push(...d.record.paths.map((p) => `path=${p}`));
  return lines.join("\n");
}

// dropped-write --paths <a,b> | --settled <file> | --changed — add the named paths, or every path that differs from the
// recorded version, to the pending Dropped record. Code without a recorded version counts from the merge base, the
// range of a full review (worktree-entries.sh resolves an empty tree to it).
function droppedWrite(o) {
  const settled = readSettled(o);
  let paths;
  if (settled) paths = settled.dropped;
  else if (o.changed) {
    const fromBase = !o.draft && o.format !== "test-review" ? { tree: "", head: "" } : null;
    const record = store.readBaseline({ sid: o.session, format: o.format, cwd: cwdOf(o) }) || fromBase;
    if (!record) throw new BaselineError("read", `review-baseline: no recorded version to compare with; ${store.READ_HINT}`);
    paths = changedPaths(o, record);
  } else {
    paths = String(o.paths || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!paths.length) throw new Error("--paths needs at least one path");
  }
  const prior = store.readDropped(o.session, o.format);
  const carried = prior.state === "pending" ? prior.record.paths : [];
  if (paths.length) {
    store.writeDropped(o.session, o.format, {
      paths: carried.concat(paths), round: o.round ? Number(o.round) : null, scope: o.scope || null,
      over_limit: settled
        ? carried.concat(paths).every((p) => settled.unsendable.includes(p))
        : o["over-limit"] === true || Boolean(carried.length && prior.record.over_limit),
    });
  }
  return [`dropped=${paths.length}`, ...(settled ? unreviewedLines(paths, settled.unsendable) : [])].join("\n");
}

// dropped-clear [--keep-changed] — with the flag a record whose path still differs from the version stays (kept=1).
function droppedClear(o) {
  if (o["keep-changed"]) {
    const record = store.readBaseline({ sid: o.session, format: o.format, cwd: cwdOf(o) });
    const dropped = store.readDroppedOrFail(o.session, o.format);
    if (record && droppedStillDiffers(o, record, dropped)) return "cleared=0\nkept=1";
  }
  return `cleared=${store.clearPendingDropped(o.session, o.format) ? 1 : 0}`;
}

module.exports = {
  probe: (o) => { store.probe({ sid: o.session, format: o.format, cwd: cwdOf(o) }); return ""; },
  record: recordFromSent,
  "must-read-show": mustReadShow,
  show,
  scope,
  "render-plan-delta": renderPlan,
  "sent-from-scope-out": sentFromScopeOut,
  "sent-show": sentShow,
  "sent-clear": clearSent,
  "confirm-target": confirmTarget,
  "dropped-show": droppedShow,
  "dropped-write": droppedWrite,
  "dropped-clear": droppedClear,
  "dropped-accept": (o) => `accepted=${store.acceptDropped(o.session, o.format, o.reason) ? 1 : 0}`,
  clear: (o) => `cleared=${store.clearBaseline({ sid: o.session, cwd: cwdOf(o) })}`,
};

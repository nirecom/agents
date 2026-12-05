#!/usr/bin/env node
"use strict";
// bin/worker-dispatch.js — single entry point for every plain-script worker (#1643).
//   node bin/worker-dispatch.js <worker-name> <target-main-root> <payload-json-path>
// One entry point gives the main-worktree guard ONE sanctioned identifier. argv carries
// no free text: the payload is a JSON file published by bin/worker-dispatch-payload into
// <workflowDir>/<sid>.control/ (docs/architecture/claude-code/state-dirs.md).
// Exit codes:
//   0  normal path, including validation failures — REPORTED on stdout in the worker's
//      own output contract so the calling skill parses one shape either way.
//   1  the payload was already dispatched (a `.dispatched` marker exists), also reported.
//   2  the invocation itself is unusable: wrong arity, unknown worker, underivable anchor.

const fs = require("fs");
const path = require("path");

const registry = require("./worker-dispatch/registry");
const { resolveAnchors, realAbs } = require("./worker-dispatch/anchor");
const { locatePayload, loadPayload, validateStructure } = require("./worker-dispatch/payload");
const { validate } = require("./worker-dispatch/capability");
const fsguard = require("./worker-dispatch/fsguard");
const emit = require("./worker-dispatch/emit");
const { recordOutcome } = require("./worker-dispatch/outcome-record");
const { recordsOutcome } = require("../hooks/lib/worker-dispatch-registry");
const { ownerRecord } = require("../hooks/lib/owner-liveness");
const { probeDeadStems, writeAbandoned } = require("../hooks/workflow-state/dispatch-abandon");
const {
  controlPath,
  getSessionControlDir,
  getWorkerLogsDir,
  assertRealControlDir,
} = require("../hooks/workflow-state/state-io/control-dir");

const USAGE = "usage: worker-dispatch.js <worker-name> <target-main-root> <payload-json-path>";

function fatal(message) {
  process.stderr.write(`worker-dispatch: ${message}\n${USAGE}\n`);
  process.exit(2);
}

function errText(e, fallback) {
  return e && e.message ? e.message : fallback;
}

// Write scopes are anchor-derived. The backup dir needs the payload's branch and the
// control dir the validated session id; both values are already proven derivations,
// so lifting them into the fsguard context only makes the declared scope resolvable.
// The log dir is decided here too, once per run; a symlinked or non-directory one is not used.
function writeContext(entry, anchors, value, payloadSid) {
  const extra = {};
  const spec = entry.payloadSpec || {};
  for (const key of Object.keys(spec)) {
    if (spec[key].type === "derived-backup-dir") extra.backupDir = value[key] || null;
  }
  const sid = typeof value.session_id === "string" && value.session_id !== "" ? value.session_id : payloadSid;
  try {
    extra.controlDir = sid ? realAbs(getSessionControlDir(sid)) : null;
  } catch (_e) {
    extra.controlDir = null;
  }
  extra.logDir = resolveLogDir(sid);
  return Object.assign({}, anchors, extra);
}

function realLogDir(dir) {
  assertRealControlDir(dir);
  return realAbs(dir);
}

// An invalid sid still logs, to worker-logs/; a symlinked or non-directory candidate never falls back.
function resolveLogDir(sid) {
  let dir = null;
  try {
    dir = sid ? getSessionControlDir(sid) : getWorkerLogsDir();
  } catch (_e) {
    try { dir = getWorkerLogsDir(); } catch (_e2) { return null; }
  }
  try {
    return realLogDir(dir);
  } catch (_e) {
    return null;
  }
}

// One-shot marker: `wx` makes the second dispatch of the same payload lose the race.
// Its body is the owner record; its mtime stays the dispatch order.
function markDispatched(sid, stem, timeoutSeconds) {
  const marker = controlPath(sid, `${stem}.dispatched`, { forWrite: true });
  fs.writeFileSync(marker, `${JSON.stringify(ownerRecord({ timeoutSeconds }))}\n`, { flag: "wx" });
}

// Earlier dispatches whose owner is dead are settled before this marker, so this run is newer than
// every settlement. A failure here never blocks the dispatch: the stems just stay unsettled.
function settleDeadDispatches(sid) {
  try {
    const dir = getSessionControlDir(sid);
    for (const stem of probeDeadStems(dir)) writeAbandoned(dir, stem, "worker-dispatch");
  } catch (_e) { /* left for the hook or the user's approval */ }
}

const REPEAT = "this payload was already dispatched; publish a new one with a new --seq";

// Returns true when this process now owns the dispatch; otherwise reports and returns false.
function claimDispatch(entry, located, payload) {
  try {
    if (fs.existsSync(controlPath(located.sid, `${located.stem}.dispatched`))) {
      emit.failure(entry, `payload: ${REPEAT}`);
      process.exitCode = 1;
      return false;
    }
    settleDeadDispatches(located.sid);
    markDispatched(located.sid, located.stem, payload.timeout_seconds);
    return true;
  } catch (e) {
    if (e && e.code === "EEXIST") {
      emit.failure(entry, `payload: ${REPEAT}`);
      process.exitCode = 1;
    } else {
      emit.failure(entry, `payload: dispatch marker could not be written: ${errText(e, "unknown error")}`);
    }
    return false;
  }
}

function main() {
  const argv = process.argv.slice(2);

  // Step 1 — argv arity. Fixed at three; a worker never gets a variadic tail.
  if (argv.length !== 3) fatal(`expected 3 arguments, got ${argv.length}`);
  const [workerName, targetMainRootArg, payloadPathArg] = argv;

  // Step 2 — worker-name enum, own-property lookup only (`__proto__` is not a worker).
  const entry = registry.get(workerName);
  if (entry === null) fatal(`unknown worker (expected one of: ${registry.names.join(", ")})`);

  // Step 3 — trust anchors, from this module's location and git, never the environment.
  const anchors = resolveAnchors(targetMainRootArg);
  if (anchors.error !== null) fatal(anchors.error);

  // Step 4 — payload location, then load. Residency is checked before the file is read.
  let located = null;
  let payload = null;
  try {
    located = locatePayload(payloadPathArg, { stateRoots: anchors.stateRoots, plansDir: anchors.plansDir });
    payload = loadPayload(located.abs);
  } catch (e) {
    emit.failure(entry, `payload: ${errText(e, "could not be loaded")}`);
    return;
  }

  const structure = validateStructure(payload, entry);
  if (!structure.ok) {
    emit.failure(entry, `payload: ${structure.errors.join("; ")}`);
    return;
  }
  if (located.sid !== null && payload.session_id !== undefined && payload.session_id !== located.sid) {
    emit.failure(entry, "payload: session_id does not match the session of the payload path");
    return;
  }

  // Step 5 — one-shot dispatch marker, written before any worker code runs. A legacy
  // PLANS_DIR payload without a <sid>-worker- name has no session to mark (temporary shim).
  if (located.sid !== null && !claimDispatch(entry, located, payload)) return;

  // Every exit after the claim goes through finish(): a recording worker's outcome is
  // written first, and a result no outcome backs is never printed as one (#2544).
  const records = located.sid !== null && recordsOutcome(workerName);
  let payloadBytes = null;
  try {
    if (records) payloadBytes = fs.readFileSync(located.abs);
  } catch (_e) {
    payloadBytes = null;
  }
  const finish = (result) => {
    let shown = result;
    if (records) {
      const rec = payloadBytes === null
        ? { ok: false, reason: "payload bytes could not be re-read" }
        : recordOutcome({ workerName, entry, located, payloadBytes, rawCwd: payload.cwd, result });
      if (!rec.ok) shown = emit.failureResult(entry, `outcome record could not be written: ${rec.reason}`);
    }
    emit.write(entry, shown);
  };

  // Step 6 — capability validation: what the payload is allowed to cause.
  const payloadAnchors = Object.assign({}, anchors, { payloadSid: located.sid });
  const capability = validate(payload, entry, payloadAnchors);
  if (!capability.ok) {
    finish(emit.failureResult(entry, `capability: ${capability.errors.join("; ")}`));
    return;
  }

  // Step 7 — dispatch.
  const mod = registry.loadModule(workerName);
  if (mod === null) {
    finish(emit.failureResult(entry, `worker '${workerName}' is not implemented yet in this dispatcher`));
    return;
  }

  const writeCtx = writeContext(entry, anchors, capability.value, located.sid);

  let result = null;
  try {
    result = mod.run(capability.value, {
      anchors,
      entry,
      workerName,
      logDir: writeCtx.logDir,
      fsguard: {
        assertWritable: (target) => fsguard.assertWritable(workerName, target, writeCtx),
        writeFile: (target, data) => fsguard.writeFile(workerName, target, data, writeCtx),
        mkdir: (target) => fsguard.mkdir(workerName, target, writeCtx),
        renameWithin: (tmp, dst) => fsguard.renameWithin(workerName, tmp, dst, writeCtx),
      },
      path,
    });
  } catch (e) {
    finish(emit.failureResult(entry, `worker error: ${errText(e, "unknown error")}`));
    return;
  }

  finish(result);
}

main();

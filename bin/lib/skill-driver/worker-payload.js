"use strict";
// publishPayload(c, worker, build, sid) -> the command that dispatches the worker (#3331). build({plansDir})
// gives the payload; printedDispatch() leaves the publication to the reader as well. Each call publishes a new file, so a payload already dispatched is never used again.

const fs = require("node:fs");
const path = require("node:path");
const F = require("./frame");
const { controlPath } = require("../../../hooks/workflow-state/state-io/control-dir");

const { q, quotedPath, parseKv, stop, whyOf } = F;
const PATHS = "bin/worker-dispatch-paths";
const PUBLISH = "bin/worker-dispatch-payload";

function nextSeq(sid, worker) {
  const dir = path.dirname(controlPath(sid, "worker-x.json"));
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const used = names.map((n) => new RegExp(`^worker-${worker}-(\\d+)\\.`).exec(n)).filter(Boolean).map((m) => Number(m[1]));
  return Math.max(0, ...used) + 1;
}

// draftPayload(c, worker, build, {sid, dir, seq}) -> {publish: arguments of PUBLISH, dispatch(file)}; the draft is written.
function draftPayload(c, worker, build, { sid, dir, seq }) {
  const paths = c.cli(PATHS, dir ? [dir] : []);
  const { DISPATCH, TARGET_MAIN_ROOT, PLANS_DIR } = parseKv(paths.out);
  if (paths.code !== 0 || !DISPATCH || !TARGET_MAIN_ROOT || !PLANS_DIR) stop(`the dispatch paths cannot be resolved: ${whyOf(PATHS, paths)}`);
  const draft = `${PLANS_DIR}/${sid}-worker-${worker}-${seq}.draft.json`;
  try {
    fs.mkdirSync(PLANS_DIR, { recursive: true });
    fs.writeFileSync(draft, JSON.stringify(build({ plansDir: PLANS_DIR, targetMainRoot: TARGET_MAIN_ROOT })));
  } catch (e) {
    stop(`the worker payload cannot be written: ${e.message}`);
  }
  return {
    publish: ["--session", sid, "--worker", worker, "--seq", seq, "--draft", draft],
    dispatch: (file) => `node ${quotedPath(DISPATCH)} ${worker} ${q(TARGET_MAIN_ROOT)} ${q(file)}`,
  };
}

function publishPayload(c, worker, build, sid = c.sid) {
  const { publish, dispatch } = draftPayload(c, worker, build, { sid, seq: nextSeq(sid, worker) });
  const r = c.cli(PUBLISH, publish);
  const file = parseKv(r.out).PAYLOAD;
  if (r.code !== 0 || !file) stop(`the worker payload cannot be published: ${whyOf(PUBLISH, r)}`);
  return dispatch(file);
}

// printedDispatch(c, worker, build, {dir, offset, soft}) -> the two lines that publish the draft and dispatch it.
// offset: how many dispatches of this worker the same answer already holds. soft: a failed dispatch does not end the list.
function printedDispatch(c, worker, build, { dir, offset = 0, soft = false } = {}) {
  const seq = nextSeq(c.sid, worker) + offset;
  const { publish, dispatch } = draftPayload(c, worker, build, { sid: c.sid, dir, seq });
  const file = controlPath(c.sid, `worker-${worker}-${seq}.json`).replace(/\\/g, "/");
  return [F.run(F.tool(PUBLISH, ...publish)), (soft ? F.cont : F.run)(dispatch(file))];
}

module.exports = { publishPayload, printedDispatch };

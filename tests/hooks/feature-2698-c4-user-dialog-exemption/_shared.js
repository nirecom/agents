"use strict";
// Private helper of tests/hooks/feature-2698-c4-user-dialog-exemption.js: the scenes and turns its cases share.
const X = require("../feature-2698-supervisor/fixture");

const ROOT = X.tmpRoot("c4");
const C4 = "hooks/stop-premature-stop-guard.js";
const C2 = "hooks/supervisor-guard.js";
let n = 0;
function started(tag) {
  const dir = X.sceneDir(ROOT, `${tag}-${++n}`);
  const sid = `c4${tag}${n}`;
  X.seedStarted(dir, sid);
  return { dir, sid };
}
function armed(tag) {
  const s = started(tag);
  X.seedSup(s.dir, s.sid, { alert: { alert_armed_at: new Date().toISOString(), alert_phase: "pending" } });
  return s;
}
const findingsOf = (dir, sid) => {
  const st = X.readSup(dir, sid);
  return st && st.layer1 ? st.layer1.findings : [];
};
const AUQ_END = () => [X.U("Look into it."), X.A(X.T("Which option?"), X.TU("AskUserQuestion", { questions: [] }))];

module.exports = { X, ROOT, C4, C2, started, armed, findingsOf, AUQ_END };

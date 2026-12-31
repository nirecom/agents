"use strict";
// Shared by the driver tests whose printed command needs environment variables of the caller (#3331).
// How a driver hands them over stays free: what counts is the value that reaches the script. No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./harness");

const VARS = ["SESSION_ID", "PLANS_DIR"];

// envStub(W, name) -> W.script(name) that also records VARS; envs() -> [{NAME: value}], an unset name left out.
function envStub(W, name) {
  const base = W.script(name);
  const file = H.fwd(path.join(W.tmp, "scripts", name, "envs"));
  const quoted = `'${file.replace(/'/g, "'\\''")}'`;
  const record = [...VARS.map((v) => `[ -z "\${${v}+x}" ] || printf '%s\\0' "${v}=$${v}" >> ${quoted}`), `printf '\\001\\0' >> ${quoted}`];
  const [shebang, ...rest] = base.text.split("\n");
  const set = (a) => { fs.rmSync(file, { force: true }); base.set(a); };
  const envs = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "").split("\x01\0").slice(0, -1)
    .map((c) => Object.fromEntries(c.split("\0").slice(0, -1).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])));
  return { text: [shebang, ...record, ...rest].join("\n"), set, calls: base.calls, envs };
}

// assertReaches(W, root, command, stub, {sid, args}): the driver has not run the script itself; the printed command,
// run in a shell without VARS, runs it once with those arguments, this session and the plans dir of the world.
function assertReaches(W, root, command, stub, { sid, args = [] }) {
  assert.deepStrictEqual(stub.calls(), [], "the driver ran the script itself");
  W.argvOf([command], root);
  const r = W.runPrinted(command, { root, env: Object.fromEntries(VARS.map((v) => [v, null])) });
  const [calls, envs] = [stub.calls(), stub.envs()];
  stub.set({});
  const shown = `${command}\n${JSON.stringify(envs)}\n${r.show}`;
  assert.deepStrictEqual(calls.map((c) => c.map(H.norm)), [args.map(H.norm)], shown);
  assert.deepStrictEqual(Object.keys(envs[0]).sort(), [...VARS].sort(), `not every variable reached the script: ${shown}`);
  assert.strictEqual(envs[0].SESSION_ID, sid, shown);
  assert.strictEqual(H.norm(envs[0].PLANS_DIR), H.norm(W.plansDir), shown);
}

module.exports = { envStub, assertReaches };

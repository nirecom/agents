"use strict";
// Parts of the upkeep driver tests (#3331): several drivers in one world, recording stubs, printed commands really run. No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { makeRecorder } = require("../feature-3331-drivers/recorder");

const STUB = H.fwd(path.join(__dirname, "stub.js"));
const GH_WRITE = /^(issue|pr) (create|close|comment|edit|reopen|delete|merge|ready|review)|^api .*((-X|--method)[ =]?(POST|PATCH|PUT|DELETE)|mutation)/;
const relOf = (skill) => `skills/${skill}/scripts/${skill}-driver.js`;
const IDENTITY = { GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.com", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.com" };

// makeParts(W, skills, scripts): scripts is {name: {rel, writes(args) -> bool}}; with none the drivers run from the checkout.
function makeParts(W, skills, scripts = {}) {
  const dir = path.join(W.tmp, "upkeep stubs");
  fs.mkdirSync(dir, { recursive: true });
  const stubs = {};
  for (const [name, s] of Object.entries(scripts)) {
    const isNode = /^#!.*\bnode\b/.test(fs.readFileSync(path.join(H.ROOT, s.rel), "utf8"));
    stubs[s.rel] = isNode
      ? `#!/usr/bin/env node\nprocess.argv.splice(2, 0, ${JSON.stringify(dir)}, ${JSON.stringify(name)});\nrequire(${JSON.stringify(STUB)});\n`
      : `#!/usr/bin/env bash\nexec node '${STUB}' '${H.fwd(dir)}' '${name}' "$@"\n`;
  }
  if (Object.keys(stubs).length) for (const s of skills) stubs[`skills/${s}/.fixture`] = "";
  const root = W.driver(relOf(skills[0]), Object.keys(stubs).length ? { stubs } : {}).root;
  const rec = makeRecorder(W, { dir, root, scripts, ghWrite: GH_WRITE });

  // runner(skill) -> run(args, {cwd, env, gitFail}), the shape H.assertUsage takes.
  const runner = (skill) => (args, o = {}) => {
    const file = path.join(root, relOf(skill));
    assert.ok(fs.existsSync(file), `driver not implemented: ${relOf(skill)}`);
    return W.spawn(process.execPath, [file, ...args], Object.assign({ root }, o));
  };
  const drive = (skill, args, o) => rec.drive(() => runner(skill)(args, o));
  // play(r, o): the recorder's play, with a git identity for the printed commits.
  const play = (r, o = {}) => rec.play(r, Object.assign({}, o, { env: Object.assign({}, IDENTITY, o.env) }));
  // answers({name: {exit, stdout, stderr, files} | [rule]}): what the stubs answer from now on.
  function answers(a) {
    const rules = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, [].concat(v)]));
    fs.writeFileSync(path.join(dir, "answers.json"), JSON.stringify(rules));
  }
  answers({});
  return { root, runner, drive, play, answers, input: rec.input, argv: (r) => W.argvOf(r.runs, root) };
}

const unquote = (s) => s.replace(/^'(.*)'$/, "$1").replace(/'\\''/g, "'");
// all(r, key): the value of every KEY= line, shell single quotes taken off. val(r, key): the first one.
const all = (r, key) => r.lines.filter((l) => l.startsWith(`${key}=`)).map((l) => unquote(l.slice(key.length + 1)));
const val = (r, key) => all(r, key)[0];
const flag = (args, name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
// assertBadInput(call): call(file) with an unreadable, a broken and a wrongly shaped input is blocked.
function assertBadInput(P, call, shapes) {
  const files = [path.join(path.dirname(P.input("x")), "absent"), P.input("{broken"), ...shapes.map((s) => P.input(JSON.stringify(s)))];
  for (const f of files) H.assertHalt(call(f), "blocked");
}

module.exports = { makeParts, assertNoGo: H.assertNoGo,assertBadInput, all, val, flag, relOf };

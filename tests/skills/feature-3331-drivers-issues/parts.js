"use strict";
// Parts of the issue-family driver tests (#3331): recording stubs, and the printed commands really run. No case markers.
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { makeRecorder } = require("../feature-3331-drivers/recorder");

const STUB = H.fwd(path.join(__dirname, "stub.js"));
const GH_WRITE = /^(issue (create|close|comment|edit|reopen|delete)|label (create|edit|delete|clone)|project (create|edit|link|delete|field-(create|delete)|item-(add|edit|delete|archive))|api .*(-X|--method)[ =]?(POST|PATCH|PUT|DELETE)|api .*mutation)/;
const GH_OK = [
  { match: "^auth status", stdout: "github.com\n  Logged in to github.com account fixture\n  Token scopes: 'gist', 'project', 'repo'\n" },
  { match: "^repo view.*(--jq|-q)", stdout: "fixture-org/fixture-repo\n" },
  { match: "^repo view", stdout: { nameWithOwner: "fixture-org/fixture-repo", owner: { login: "fixture-org" }, name: "fixture-repo" } },
  { match: "^issue comment", stdout: "https://github.com/fixture-org/fixture-repo/issues/1#issuecomment-1\n" },
];
const GH_FAIL = { rules: [], fallback: { stderr: "fixture gh failure", exit: 1 } };

// makeParts(W, rel, scripts, plain): scripts is {name: {rel, writes(args) -> bool}}, plain more {path: text} stubs.
// options is {name or "name verb": {needs, may}}: such a stub exits 2 without an option it needs, or with an unknown one.
function makeParts(W, rel, scripts = {}, plain = {}, options = {}) {
  const dir = path.join(W.tmp, "issue stubs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "options.json"), JSON.stringify(options));
  const stubs = Object.assign({}, plain);
  for (const [name, s] of Object.entries(scripts)) {
    stubs[s.rel] = s.rel.endsWith(".js")
      ? `process.argv.splice(2, 0, ${JSON.stringify(dir)}, ${JSON.stringify(name)});\nrequire(${JSON.stringify(STUB)});\n`
      : `#!/usr/bin/env bash\nexec node '${STUB}' '${H.fwd(dir)}' '${name}' "$@"\n`;
  }
  const run = W.driver(rel, Object.keys(stubs).length ? { stubs } : {});
  const { drive, play, input } = makeRecorder(W, { dir, root: run.root, scripts, ghWrite: GH_WRITE });

  // answers({name: exit | {exit, stdout, stderr} | [{match, seq}]}): what the stubs answer from now on.
  function answers(a) {
    const out = {};
    for (const [k, v] of Object.entries(a)) {
      out[k] = Array.isArray(v) ? v : [{ seq: [typeof v === "number" ? { exit: v } : v] }];
    }
    fs.writeFileSync(path.join(dir, "answers.json"), JSON.stringify(out));
  }
  const gh = (rules = []) => W.gh.setSpec({ rules: rules.concat(GH_OK), fallback: GH_FAIL.fallback });
  const ghFails = () => W.gh.setSpec(GH_FAIL);

  answers({});
  gh();
  return { run, drive: (args, o) => drive(() => run(args, o)), play, answers, gh, ghFails, input };
}

const flag = (args, name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
// val(r, key): the value of a KEY= line with shell single quotes taken off.
const val = (r, key) => (r.kv[key] === undefined ? undefined : r.kv[key].replace(/'\\''/g, "'"));
// tells(r, token): a REASON= or STEP= line, what the skill acts on, names the token.
const tells = (r, token) => r.lines.some((l) => /^(REASON|STEP)=/.test(l) && l.includes(token));

module.exports = { makeParts, assertNoGo: H.assertNoGo, flag, val, tells };

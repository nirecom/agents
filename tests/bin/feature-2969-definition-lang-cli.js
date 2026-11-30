"use strict";
// Tests: bin/glossary-definition-lang
// Tags: TL2, bin, glossary, lang-config, translation, scope:issue-specific
// #2969: bin/glossary-definition-lang --repo <root> prints one line, `TRANSLATE_TO=<lang>` or
// `TRANSLATE_TO=none REASON=<reason>`, and exits 0; an argument error exits 2. Every lang key is
// pinned to a non-empty value in the child env; fixture repos have no origin or an .invalid one.
// # TL3 gap
// The update-docs UD-4 flow where the main conversation really translates the definitions is not
// run; the CLI contract it reads is fixed here at TL2.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restoreIsolation = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2969-lang-cli-"));
after(() => {
  restoreIsolation();
  fs.rmSync(TMP, { recursive: true, force: true });
});
const CLI = path.resolve(__dirname, "..", "..", "bin/glossary-definition-lang");

function repo(origin) {
  const dir = fs.mkdtempSync(path.join(TMP, "repo-")).replace(/\\/g, "/");
  gitInit(dir);
  if (origin) spawnSync("git", ["-C", dir, "remote", "add", "origin", origin], { encoding: "utf8" });
  return dir;
}
// run(args, langs) -> { code, out, err } with PLAN_LANG / DOCS_LANG_PUBLIC / DOCS_LANG_PRIVATE pinned.
function run(args, langs) {
  const [plan, pub, priv] = langs || ["japanese", "english", "english"];
  const env = Object.assign({}, process.env, { PLAN_LANG: plan, DOCS_LANG_PUBLIC: pub, DOCS_LANG_PRIVATE: priv });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [CLI].concat(args), { cwd: TMP, encoding: "utf8", timeout: 60000, env });
  return { code: r.status, out: String(r.stdout || "").replace(/\r/g, ""), err: String(r.stderr || "") + (r.error ? String(r.error) : "") };
}
const oneLine = (r, want, what) => {
  assert.strictEqual(r.code, 0, `${what}: exit (${r.out}${r.err})`);
  assert.strictEqual(r.out, want + "\n", `${what}: stdout`);
};

caseBegin("glossary-definition-lang prints TRANSLATE_TO=<lang> when the Definition is translated", "bin/glossary-definition-lang");
test("glossary-definition-lang prints TRANSLATE_TO=<lang> when the Definition is translated", () => {
  const dir = repo();
  oneLine(run(["--repo", dir], ["japanese", "english", "english"]), "TRANSLATE_TO=english", "japanese -> english");
  oneLine(run(["--repo", dir], ["english", "japanese", "japanese"]), "TRANSLATE_TO=japanese", "english -> japanese");
});
caseEnd();

caseBegin("glossary-definition-lang prints TRANSLATE_TO=none REASON=<reason> otherwise", "bin/glossary-definition-lang");
test("glossary-definition-lang prints TRANSLATE_TO=none REASON=<reason> otherwise", () => {
  const dir = repo();
  oneLine(run(["--repo", dir], ["japanese", "japanese", "japanese"]), "TRANSLATE_TO=none REASON=same", "same");
  oneLine(run(["--repo", dir], ["any", "english", "english"]), "TRANSLATE_TO=none REASON=plan-not-strict", "plan any");
  oneLine(run(["--repo", dir], ["japanese", "any", "any"]), "TRANSLATE_TO=none REASON=docs-not-strict", "docs any");
  oneLine(run(["--repo", dir], ["japanese", "english", "japanese"]), "TRANSLATE_TO=none REASON=visibility-unknown",
    "unequal DOCS values, no origin");
  oneLine(run(["--repo", repo("https://forge.example.invalid/fixture/r.git")], ["japanese", "english", "japanese"]),
    "TRANSLATE_TO=none REASON=visibility-unknown", "unequal DOCS values, an origin no codehost answers for");
});
caseEnd();

caseBegin("glossary-definition-lang argument errors exit 2 with no TRANSLATE_TO line", "bin/glossary-definition-lang");
test("glossary-definition-lang argument errors exit 2 with no TRANSLATE_TO line", () => {
  const dir = repo();
  for (const args of [[], ["--repo"], ["--repo", ""], ["--bogus", dir], ["--repo", dir, "extra"], [dir]]) {
    const r = run(args);
    assert.strictEqual(r.code, 2, `${JSON.stringify(args)}: exit (${r.out}${r.err})`);
    assert.ok(!/TRANSLATE_TO=/.test(r.out), `${JSON.stringify(args)}: no answer line (${r.out})`);
    assert.ok(/glossary-definition-lang|usage/i.test(r.err), `${JSON.stringify(args)}: a usage message on stderr (${r.err})`);
  }
});
caseEnd();

caseBegin("glossary-definition-lang reads a Windows-style or a forward-slash repo path alike", "bin/glossary-definition-lang");
test("glossary-definition-lang reads a Windows-style or a forward-slash repo path alike", () => {
  const dir = repo();
  const native = path.resolve(dir);
  oneLine(run(["--repo", native], ["japanese", "english", "japanese"]), "TRANSLATE_TO=none REASON=visibility-unknown", "native path");
  oneLine(run(["--repo", dir], ["japanese", "english", "english"]), "TRANSLATE_TO=english", "forward-slash path");
});
caseEnd();

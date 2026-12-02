"use strict";
// Tests: hooks/lib/lang-config.js, hooks/lib/is-private-repo.js
// Tags: TL1, TL2, hooks, lang-config, is-private-repo, glossary, provenance, translation, scope:issue-specific
// #2969: definitionTranslation({ repoDir, visibilityOf }) decides whether a promoted Definition is
// translated from PLAN_LANG into DOCS_LANG_<visibility>; equal DOCS values, or unequal ones that both
// mean "no translation", never ask the visibility. repoVisibilityOf(repoDir) -> public | private | null
// ("internal" is private, no origin or a throwing codehost is null); isPrivateRepo stays fail-open.
// The codehost descriptor is replaced in the require cache and origins use .invalid hosts.
// # TL3 gap
// Not run: the update-docs UD-4 flow that really translates, and a real gh / glab visibility lookup.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const IPR = path.join(ROOT, "hooks/lib/is-private-repo.js");
const LC = path.join(ROOT, "hooks/lib/lang-config.js");
const FR = path.join(ROOT, "hooks/lib/forge-router.js");
const KEYS = ["PLAN_LANG", "DOCS_LANG_PUBLIC", "DOCS_LANG_PRIVATE"];

const restoreIsolation = isolate();
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2969-vis-"));
after(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  restoreIsolation();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// The descriptor stub: forge-router's export is swapped before is-private-repo loads (it
// destructures resolveCodehostDescriptor at load time). `answer` drives repoVisibility.
let answer = { kind: "value", value: null };
const seen = [];
const realRouter = require(FR);
require.cache[FR].exports = Object.assign({}, realRouter, {
  resolveCodehostDescriptor: (url) => {
    seen.push(url);
    return {
      type: "stub-2969",
      isPrivateRepo: () => false,
      repoVisibility: () => {
        if (answer.kind === "throw") throw new Error("stub visibility failure");
        return answer.value;
      },
    };
  },
});
delete require.cache[IPR];
const ipr = () => require(IPR);
const visibilityOf = (dir) => {
  const fn = ipr().repoVisibilityOf;
  assert.strictEqual(typeof fn, "function", "is-private-repo exports repoVisibilityOf");
  return fn(dir);
};

let n = 0;
function repo(origin) {
  n += 1;
  const dir = path.join(TMP, `repo-${n}`).replace(/\\/g, "/");
  fs.mkdirSync(dir, { recursive: true });
  gitInit(dir);
  if (origin !== undefined) {
    const r = spawnSync("git", ["-C", dir, "remote", "add", "origin", origin], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, `git remote add: ${r.stderr}`);
  }
  return dir;
}
const ORIGIN = "https://forge.example.invalid/fixture/repo-2969.git";
const REPO = "C:/fixture/repo-2969";

// decide(plan, pub, priv, visibility) -> { result, calls } with every lang key pinned to a non-empty
// value (a non-empty process.env value wins over any .env file, so no ambient setting leaks in).
function decide(plan, pub, priv, visibility) {
  process.env.PLAN_LANG = plan;
  process.env.DOCS_LANG_PUBLIC = pub;
  process.env.DOCS_LANG_PRIVATE = priv;
  const calls = [];
  const spy = (dir) => {
    calls.push(dir);
    if (visibility instanceof Error) throw visibility;
    return visibility;
  };
  const fn = require(LC).definitionTranslation;
  assert.strictEqual(typeof fn, "function", "lang-config exports definitionTranslation");
  return { result: fn({ repoDir: REPO, visibilityOf: spy }), calls };
}
const noTranslate = (d, reason, calls) => {
  assert.strictEqual(d.result.translate, false, `translate false (${JSON.stringify(d.result)})`);
  if (reason !== undefined) assert.strictEqual(d.result.reason, reason, `reason (${JSON.stringify(d.result)})`);
  if (calls !== undefined) assert.strictEqual(d.calls.length, calls, `visibilityOf calls (${JSON.stringify(d.calls)})`);
};
const translates = (d, target, plan, calls) => {
  assert.strictEqual(d.result.translate, true, `translate true (${JSON.stringify(d.result)})`);
  assert.strictEqual(d.result.target, target, "target");
  assert.strictEqual(d.result.plan, plan, "plan");
  assert.strictEqual(d.calls.length, calls, `visibilityOf calls (${JSON.stringify(d.calls)})`);
};

caseBegin("definitionTranslation: a non-strict PLAN_LANG never translates and never asks the visibility", "hooks/lib/lang-config.js");
test("definitionTranslation: a non-strict PLAN_LANG never translates and never asks the visibility", () => {
  noTranslate(decide("any", "english", "english", "public"), "plan-not-strict", 0);
  noTranslate(decide("french", "english", "english", "public"), "plan-not-strict", 0);
  noTranslate(decide("any", "english", "japanese", "public"), "plan-not-strict", 0);
});
caseEnd();

caseBegin("definitionTranslation: equal DOCS values decide without the visibility", "hooks/lib/lang-config.js");
test("definitionTranslation: equal DOCS values decide without the visibility", () => {
  translates(decide("japanese", "english", "english", null), "english", "japanese", 0);
  noTranslate(decide("japanese", "japanese", "japanese", "public"), "same", 0);
  noTranslate(decide("english", "english", "english", "private"), "same", 0);
  noTranslate(decide("japanese", "any", "any", "public"), "docs-not-strict", 0);
  noTranslate(decide("japanese", "french", "french", "public"), "docs-not-strict", 0);
});
caseEnd();

caseBegin("definitionTranslation: unequal DOCS values that both mean no translation skip the visibility", "hooks/lib/lang-config.js");
test("definitionTranslation: unequal DOCS values that both mean no translation skip the visibility", () => {
  noTranslate(decide("japanese", "any", "japanese", "public"), undefined, 0);
  noTranslate(decide("japanese", "japanese", "french", "private"), undefined, 0);
  noTranslate(decide("english", "any", "english", "private"), undefined, 0);
});
caseEnd();

caseBegin("definitionTranslation: unequal DOCS values follow the repo visibility", "hooks/lib/lang-config.js");
test("definitionTranslation: unequal DOCS values follow the repo visibility", () => {
  const pub = decide("japanese", "english", "japanese", "public");
  translates(pub, "english", "japanese", 1);
  assert.strictEqual(pub.result.visibility, "public", "visibility carried in the result");
  assert.deepStrictEqual(pub.calls, [REPO], "visibilityOf gets the repoDir");
  noTranslate(decide("japanese", "english", "japanese", "private"), "same", 1);
  const priv = decide("english", "english", "japanese", "private");
  translates(priv, "japanese", "english", 1);
  assert.strictEqual(priv.result.visibility, "private", "visibility carried in the result");
  noTranslate(decide("japanese", "english", "french", "private"), "docs-not-strict", 1);
  translates(decide("japanese", "english", "french", "public"), "english", "japanese", 1);
});
caseEnd();

caseBegin("definitionTranslation: an unknown visibility does not translate", "hooks/lib/lang-config.js");
test("definitionTranslation: an unknown visibility does not translate", () => {
  noTranslate(decide("japanese", "english", "japanese", null), "visibility-unknown", 1);
  noTranslate(decide("english", "english", "japanese", null), "visibility-unknown", 1);
});
caseEnd();

caseBegin("definitionTranslation: lang values are read case- and space-insensitively", "hooks/lib/lang-config.js");
test("definitionTranslation: lang values are read case- and space-insensitively", () => {
  translates(decide(" Japanese ", "ENGLISH", "english", null), "english", "japanese", 0);
  noTranslate(decide("JAPANESE", "japanese ", " Japanese", "public"), "same", 0);
});
caseEnd();

caseBegin("lang-config loads without is-private-repo (the visibility lookup is a lazy require)", "hooks/lib/lang-config.js");
test("lang-config loads without is-private-repo (the visibility lookup is a lazy require)", () => {
  delete require.cache[LC];
  delete require.cache[IPR];
  require(LC);
  assert.strictEqual(require.cache[IPR], undefined, "requiring lang-config pulled in is-private-repo");
});
caseEnd();

caseBegin("repoVisibilityOf: no origin or no repo gives null without asking the codehost", "hooks/lib/is-private-repo.js");
test("repoVisibilityOf: no origin or no repo gives null without asking the codehost", () => {
  answer = { kind: "value", value: "public" };
  seen.length = 0;
  assert.strictEqual(visibilityOf(repo()), null, "a repo without origin");
  assert.strictEqual(visibilityOf(path.join(TMP, "not-a-repo")), null, "a missing directory");
  assert.strictEqual(visibilityOf(""), null, "an empty repoDir");
  assert.deepStrictEqual(seen, [], "the codehost was asked without an origin");
});
caseEnd();

caseBegin("repoVisibilityOf: the codehost answer maps to public / private / null", "hooks/lib/is-private-repo.js");
test("repoVisibilityOf: the codehost answer maps to public / private / null", () => {
  const dir = repo(ORIGIN);
  const table = [["public", "public"], ["private", "private"], ["internal", "private"], [null, null],
    [undefined, null], ["secret", null], [true, null]];
  for (const [value, want] of table) {
    answer = { kind: "value", value };
    seen.length = 0;
    assert.strictEqual(visibilityOf(dir), want, `codehost answer ${JSON.stringify(value)}`);
    assert.ok(seen.length > 0 && seen.every((u) => u === ORIGIN), `the descriptor is resolved from the origin URL (${JSON.stringify(seen)})`);
  }
  answer = { kind: "throw" };
  assert.strictEqual(visibilityOf(dir), null, "a throwing codehost gives null");
});
caseEnd();

caseBegin("repoVisibilityOf: a hostile repoDir is never run through a shell", "hooks/lib/is-private-repo.js");
test("repoVisibilityOf: a hostile repoDir is never run through a shell", () => {
  const marker = path.join(TMP, "pwned-2969").replace(/\\/g, "/");
  answer = { kind: "value", value: "public" };
  assert.strictEqual(visibilityOf(`${TMP}/x$(touch ${marker})`), null, "a $(...) repoDir");
  assert.strictEqual(visibilityOf(`${TMP}/x\`touch ${marker}\``), null, "a backtick repoDir");
  assert.strictEqual(fs.existsSync(marker), false, "the payload ran");
});
caseEnd();

caseBegin("isPrivateRepo keeps its fail-open false next to repoVisibilityOf", "hooks/lib/is-private-repo.js");
test("isPrivateRepo keeps its fail-open false next to repoVisibilityOf", () => {
  answer = { kind: "value", value: "private" };
  assert.strictEqual(ipr().isPrivateRepo(repo()), false, "no origin: false");
  assert.strictEqual(ipr().isPrivateRepo(path.join(TMP, "not-a-repo")), false, "no repo: false");
});
caseEnd();

caseBegin("definitionTranslation without visibilityOf asks repoVisibilityOf for the repo", "hooks/lib/lang-config.js");
test("definitionTranslation without visibilityOf asks repoVisibilityOf for the repo", () => {
  process.env.PLAN_LANG = "japanese";
  process.env.DOCS_LANG_PUBLIC = "english";
  process.env.DOCS_LANG_PRIVATE = "japanese";
  const fn = require(LC).definitionTranslation;
  assert.strictEqual(typeof fn, "function", "lang-config exports definitionTranslation");
  assert.deepStrictEqual(fn({ repoDir: repo() }), { translate: false, reason: "visibility-unknown" }, "no origin");
  const dir = repo(ORIGIN);
  answer = { kind: "value", value: "public" };
  const pub = fn({ repoDir: dir });
  assert.strictEqual(pub.translate, true, `public origin translates (${JSON.stringify(pub)})`);
  assert.strictEqual(pub.target, "english", "target");
  answer = { kind: "value", value: "internal" };
  assert.deepStrictEqual(fn({ repoDir: dir }), { translate: false, reason: "same" }, "internal reads as private");
});
caseEnd();

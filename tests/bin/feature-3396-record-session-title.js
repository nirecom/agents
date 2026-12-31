// Tests: bin/record-session-title, hooks/user-prompt-submit-issue-title/pending-name.js, hooks/user-prompt-submit-issue-title/title-check.js, hooks/user-prompt-submit-issue-title/rename-means.js
// Tags: TL2, scope:issue-specific, issue-3396, session-title, session-name, secret-refusal
// #3396: bin/record-session-title writes the pending name the title hook gives, and says which tool call is left.
// How a title reaches the user in each host (rename-means.js) is in feature-3396-record-session-title/means-cases.js.
"use strict";
// TL3 gap (what this test does NOT catch):
// - whether the permission dialog opens for the command in a real session
// - an LLM that changes the printed tool call, or runs the tool after a refusal
// - what the real set_session_title tool does with the input
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "record-title-3396-"));
const F = require("../hooks/feat-user-prompt-submit-issue-title/fixtures.js").makeFixtures(tmp);
const W = require("../hooks/feature-3326-session-title/world.js").makeWorld(F, tmp);
const { HOSTS, DESKTOP_TOOL, at } = require("../hooks/feature-3326-session-title/hosts.js");
const { KEY, SHAPED, WORDED, REFUSED, ORDINARY, BAD } = require("../hooks/feature-3326-session-title/secret-texts.js");
after(() => { W.restore(); F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const CLI = path.join(F.ROOT, "bin", "record-session-title");
const envOf = (h, host) => Object.assign({}, process.env, HOSTS[host].env, { CLAUDE_CODE_SESSION_ID: h.s.sid });
// session(host) -> a session of that host, with run(...args) running the command in it.
function session(host = "cli", o) {
  const h = at(W, host, o);
  h.run = (...args) => h.runWith({}, ...args);
  h.runWith = ({ env, cwd = F.neutral }, ...args) => {
    const r = cp.spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 30000, cwd, env: Object.assign(envOf(h, host), env) });
    return { code: r.status, out: r.stdout || "", err: r.stderr || "", all: `${r.stdout}${r.stderr}` };
  };
  return h;
}
// The command must exist: a missing script also exits 1 and prints no tool, so a refusal would pass without it.
const refused = (h, r) => {
  assert.ok(fs.existsSync(CLI), "bin/record-session-title does not exist");
  assert.ok(Number.isInteger(r.code) && r.code !== 0, `exit ${r.code}: ${r.all}`);
  assert.doesNotMatch(r.err, /\n\s+at .+:\d+:\d+\)?\n/, "it crashed instead of refusing");
  assert.ok(!r.all.includes("mcp__"), `a tool call after a refusal: ${r.all}`);
};
const recorded = (h, r, name, kind) => {
  assert.strictEqual(r.code, 0, r.all);
  const p = h.pending();
  assert.ok(p, "no record");
  assert.ok(typeof p.id === "string" && p.id, JSON.stringify(p));
  assert.ok(Number.isFinite(p.at), JSON.stringify(p));
  assert.deepStrictEqual({ name: p.name, asked: p.asked, kind: p.kind }, { name, asked: false, kind });
  return p;
};
// told(host, r, name) — a terminal is told the name only; Desktop is given the call that carries it.
const told = (host, r, name) => {
  if (host !== "desktop") return assert.strictEqual(r.out.trim(), name);
  assert.ok(r.out.includes(DESKTOP_TOOL), r.out);
  assert.ok(r.out.includes(JSON.stringify(name)), r.out);
  return assert.match(r.out, /"?session_id"?\s*[:=]\s*"self"/);
};
const RECORDING = ["desktop", "cli", "background"];
const NOTED = '#12 Say "hi" $(id) `id` \\';

const means = require("./feature-3396-record-session-title/means-cases.js").makeCases(tmp);

caseBegin("means-of-each-host", "hooks/user-prompt-submit-issue-title/rename-means.js");
means.eachHost();
caseEnd();

caseBegin("means-need-a-person", "hooks/user-prompt-submit-issue-title/rename-means.js");
means.person();
caseEnd();

caseBegin("means-need-the-newest-entry-to-agree", "hooks/user-prompt-submit-issue-title/rename-means.js");
means.agreement();
caseEnd();

caseBegin("record-summary-and-noted", "bin/record-session-title");
for (const host of RECORDING) {
  test(`${host}: --summary records the title with this session's sid`, () => {
    const h = session(host);
    const r = h.run("--summary", "Fix login");
    recorded(h, r, `Fix login${h.s.sfx}`, "summary");
    told(host, r, `Fix login${h.s.sfx}`);
  });
  test(`${host}: --noted records the name the hook noted last, as it is`, () => {
    const h = session(host);
    const name = NOTED + h.s.sfx;
    W.putOwn(h.s.sid, { last_emitted: name, noted_name: name });
    const r = h.run("--noted");
    recorded(h, r, name, "noted");
    told(host, r, name);
  });
  for (const [label, own] of [["no own record", null], ["no noted name", {}], ["a noted name of a number", { noted_name: 5 }], ["an empty noted name", { noted_name: "" }]]) {
    test(`${host}: --noted with ${label} writes nothing and exits 0`, () => {
      const h = session(host);
      if (own) W.putOwn(h.s.sid, own);
      const r = h.run("--noted");
      assert.strictEqual(r.code, 0, r.all);
      assert.strictEqual(h.pending(), null);
      assert.ok(!r.all.includes("mcp__"), r.all);
    });
  }
}
test("claude -p: no tool call is printed", () => {
  const h = session("print");
  assert.ok(!h.run("--summary", "Fix login").all.includes("mcp__"));
  assert.ok(fs.existsSync(CLI), "bin/record-session-title does not exist");
});
test("run in another repository: the record still goes to this session", () => {
  const repo = path.join(tmp, "other-repo");
  gitInit(repo);
  const h = session("cli");
  recorded(h, h.runWith({ cwd: repo }, "--summary", "Fix login"), `Fix login${h.s.sfx}`, "summary");
  assert.deepStrictEqual(fs.readdirSync(repo), [".git"]);
});
caseEnd();

caseBegin("record-shapes-the-title", "bin/record-session-title");
for (const [label, given, want] of [
  ["the sid is there already", (h) => `Fix login${h.s.sfx}`, "Fix login"],
  ["a level head", () => "[PM] Fix login", "Fix login"],
  ["line breaks and control characters", () => "Fix\n  the\tlogin\u0007", "Fix the login"],
  ["quotes, backslash, $ and backtick", () => 'Say "hi" \\ $x `y`', 'Say "hi" \\ $x `y`'],
  ["a title that starts with a dash", () => "- Fix login", "- Fix login"],
]) {
  test(`${label}: the name is one line with one sid`, () => {
    const h = session("desktop");
    const r = h.run("--summary", given(h));
    recorded(h, r, want + h.s.sfx, "summary");
    told("desktop", r, want + h.s.sfx);
  });
}
test("a long title is cut within 200 and keeps the sid", () => {
  for (const unit of ["m", "\u{1F510}"]) {
    const h = session("cli");
    const r = h.run("--summary", unit.repeat(300));
    assert.strictEqual(r.code, 0, r.all);
    const { name } = h.pending();
    assert.ok(name.length <= 200 && name.length > 190, String(name.length));
    assert.ok(name.endsWith(`…${h.s.sfx}`), name);
    assert.ok(name.isWellFormed(), "a character was cut in two");
  }
});
caseEnd();

caseBegin("record-refuses-secrets", "hooks/user-prompt-submit-issue-title/title-check.js");
const VALUES = Object.assign(Object.fromEntries(Object.keys(SHAPED).map((k) => [k, SHAPED[k]])), Object.fromEntries(Object.entries(WORDED).map(([k, [, v]]) => [k, v])));
for (const host of ["desktop", "cli"]) {
  for (const [label, title] of Object.entries(REFUSED)) {
    test(`${host}: ${label} is not recorded, and is not in the output`, () => {
      const h = session(host);
      const r = h.run("--summary", title);
      refused(h, r);
      assert.strictEqual(h.pending(), null);
      for (const v of [title, VALUES[label], KEY]) assert.ok(!r.all.includes(v), "the value is in the output");
      assert.match(r.err, /\/rename/);
    });
  }
}
test("a line break or this session's sid does not hide a secret", () => {
  const h = session("cli");
  for (const title of [`Rotate\n${KEY}`, `[PM] ${BAD}`, BAD + h.s.sfx]) {
    refused(h, h.run("--summary", title));
    assert.strictEqual(h.pending(), null);
  }
});
test("a refusal leaves an earlier record as it was", () => {
  const h = session("cli");
  const before = h.record(`Earlier${h.s.sfx}`);
  refused(h, h.run("--summary", BAD));
  assert.deepStrictEqual(h.pending(), before);
});
test("an ordinary title that only shares a word with a secret is recorded", () => {
  for (const title of ORDINARY) {
    const h = session("cli");
    recorded(h, h.run("--summary", title), title + h.s.sfx, "summary");
  }
});
caseEnd();

caseBegin("record-over-an-earlier-record", "hooks/user-prompt-submit-issue-title/pending-name.js");
for (const host of ["desktop", "cli"]) {
  test(`${host}: an inherited name the hook has not taken stays, and no tool call is printed`, () => {
    const h = session(host);
    W.putOwn(h.s.sid, { noted_name: h.s.none });
    const before = h.record("My own name", { kind: "resume", asked: true });
    for (const args of [["--summary", "Fix login"], ["--noted"]]) {
      const r = h.run(...args);
      assert.ok(fs.existsSync(CLI), "bin/record-session-title does not exist");
      assert.deepStrictEqual(h.pending(), before);
      assert.ok(!r.all.includes("mcp__"), r.all);
    }
  });
}
test("an inherited name the hook has finished with is replaced", () => {
  const h = session("cli");
  const { id } = h.record("My own name", { kind: "resume", asked: true });
  W.putOwn(h.s.sid, { pending_done: id });
  recorded(h, h.run("--summary", "Fix login"), `Fix login${h.s.sfx}`, "summary");
});
test("each record has its own id, though the title is the same", () => {
  const h = session("cli");
  const ids = [0, 1].map(() => recorded(h, h.run("--summary", "Fix login"), `Fix login${h.s.sfx}`, "summary").id);
  assert.notStrictEqual(ids[0], ids[1]);
});
test("a broken earlier record is replaced", () => {
  const h = session("cli");
  h.putRaw("{ cut");
  recorded(h, h.run("--summary", "Fix login"), `Fix login${h.s.sfx}`, "summary");
});
test("a record that cannot be written is a failure without a tool call", () => {
  const h = session("desktop");
  fs.mkdirSync(h.pendingFile, { recursive: true });
  refused(h, h.run("--summary", "Fix login"));
});
test("commands at the same time leave one whole record, and never replace an inherited name", async () => {
  const run = (h, title) => new Promise((resolve, reject) => {
    const p = cp.spawn(process.execPath, [CLI, "--summary", title], { cwd: F.neutral, env: envOf(h, "cli"), stdio: "ignore" });
    p.on("error", reject);
    p.on("exit", resolve);
  });
  const titles = ["one", "two", "three", "four"];
  const free = session("cli");
  assert.deepStrictEqual(await Promise.all(titles.map((t) => run(free, t))), [0, 0, 0, 0]);
  const p = free.pending();
  assert.ok(p && titles.some((t) => p.name === t + free.s.sfx), JSON.stringify(p));
  const held = session("cli");
  const before = held.record("My own name", { kind: "resume", asked: true });
  await Promise.all(titles.map((t) => run(held, t)));
  assert.deepStrictEqual(held.pending(), before);
});
caseEnd();

caseBegin("record-bad-requests", "bin/record-session-title");
for (const [label, sid] of [["no session id", ""], ["a session id that is a path", "../other"]]) {
  test(`${label}: refused, and nothing is written`, () => {
    const h = session("desktop");
    refused(h, h.runWith({ env: { CLAUDE_CODE_SESSION_ID: sid } }, "--summary", "Fix login"));
    refused(h, h.runWith({ env: { CLAUDE_CODE_SESSION_ID: sid } }, "--noted"));
    assert.strictEqual(h.pending(), null);
  });
}
for (const args of [[], ["--summary"], ["--summary", ""], ["--summary", " \n "], ["--summary", "[PM]"], ["--summary", "a", "b"], ["--summary", "a", "--noted"], ["--noted", "--summary", "a"], ["--noted", "x"], ["--bogus"], ["Fix login"]]) {
  test(`arguments ${JSON.stringify(args)}: refused, and nothing is written`, () => {
    const h = session("desktop");
    W.putOwn(h.s.sid, { noted_name: h.s.none });
    refused(h, h.run(...args));
    assert.strictEqual(h.pending(), null);
  });
}
caseEnd();

caseBegin("record-then-the-next-prompt", "hooks/user-prompt-submit-issue-title/pending-name.js");
test("a terminal: the hook gives the recorded title on the next prompt", () => {
  const h = session("cli");
  h.shown("hello");
  assert.strictEqual(h.run("--summary", "Fix login").code, 0);
  assert.strictEqual(h.shown("hello").title, `Fix login${h.s.sfx}`);
  assert.strictEqual(h.ask("/wf-init #12").title, h.s.name(12));
});
test("Desktop: the tool run after the command is the hook's own, so the issue's name replaces it", () => {
  const h = session("desktop");
  h.shown("hello");
  assert.strictEqual(h.run("--summary", "Fix login").code, 0);
  // The command used the real clock, and every other time here is the fixture's.
  h.desktopRename(`Fix login${h.s.sfx}`, { at: Math.max(Date.now(), W.tick()) + 1000 });
  assert.strictEqual(h.ask("hello").title, null);
  assert.strictEqual(h.ask("/wf-init #12").title, h.s.name(12));
});
caseEnd();

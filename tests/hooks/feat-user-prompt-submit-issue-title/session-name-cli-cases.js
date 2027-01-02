"use strict";
// bin/session-name cases of tests/hooks/feat-user-prompt-submit-issue-title.js (#2668, #2941 Steps 4).
// pm: `--kind pm [--session <sid>]` (CLAUDE_CODE_SESSION_ID by default; args after `--` exit 2) names
// the session from its state and its issue-title record the way the hook does, and never writes the
// record. work keeps its tag-less refs after `--`. The fake gh answers "Fake title <N>". No case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const PS = require("../../lib/pm-state-fixture");
const { sfx } = require("./name-cases");

function nameOf(r) {
  if (typeof r === "string" || !r || typeof r !== "object") return r;
  if (typeof r.sessionTitle === "string") return r.sessionTitle;
  return r.hookSpecificOutput && r.hookSpecificOutput.sessionTitle;
}

function cli(F, P) {
  const issueViews = () => P.cliCalls("gh").filter((c) => c.args[0] === "issue" && c.args[1] === "view");
  const run = (args, env) => {
    const repo = P.gitRepo("https://github.com/o/r.git");
    const before = issueViews().length;
    const r = P.runBin("bin/session-name", args, { cwd: repo, env });
    return Object.assign(r, { views: issueViews().slice(before).map((c) => c.args[2]) });
  };
  // seedPmState(pmValue, rec, o) -> sid: a PM state (o.transcript as F.seed) and, when rec is given, its record.
  const seedPmState = (pmValue, rec, o = {}) => {
    const sid = crypto.randomUUID();
    F.seed(sid, o);
    const p = F.WS.getStatePath(sid);
    const st = JSON.parse(fs.readFileSync(p, "utf8"));
    st.pm = pmValue;
    fs.writeFileSync(p, JSON.stringify(st));
    if (rec) {
      fs.mkdirSync(path.dirname(F.recordPath(sid)), { recursive: true });
      fs.writeFileSync(F.recordPath(sid), JSON.stringify(Object.assign({ v: 1, last_emitted: null, titles: {}, failures: {} }, rec)));
    }
    return sid;
  };
  const bytes = (sid) => { try { return fs.readFileSync(F.recordPath(sid), "utf8"); } catch (_) { return null; } };

  test("N5 --kind pm --session uses the recorded title, asks no forge, and agrees with the hook", () => {
    const sid = seedPmState(PS.pm({ issues: [123, 456] }), { titles: { "#123": { title: "Rec title" } } });
    const before = bytes(sid);
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: #123 #456 Rec title${sfx(sid)}`, r.err);
    assert.deepStrictEqual(r.views, []);
    assert.strictEqual(bytes(sid), before, "the CLI wrote the record");
    assert.strictEqual(nameOf(F.call(sid, "hello", F.deps())), r.out.trim(), "the hook names it differently");
  });
  test("N5 --kind pm without a recorded title asks the forge for #A only and leaves the record absent", () => {
    const sid = seedPmState(PS.pm({ issues: [123, 456] }));
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: #123 #456 Fake title 123${sfx(sid)}`, r.err);
    assert.deepStrictEqual(r.views, ["123"]);
    assert.strictEqual(bytes(sid), null, "the CLI wrote the record");
  });
  // #3203: a failed title keeps the refs and uses the objective as the title.
  test("N5 --kind pm after MAX_ATTEMPTS failures keeps the refs and takes the objective without a forge call", () => {
    const sid = seedPmState(PS.pm({ issues: [123], objective: "objective" }), { failures: { "#123": { attempts: 3, last_failed_at: Date.now() } } });
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: #123 objective${sfx(sid)}`, r.err);
    assert.deepStrictEqual(r.views, []);
  });
  test("N5 --kind pm with no fetchable title and no objective still prints the PM name with its refs", () => {
    const sid = seedPmState(PS.pm({ issues: [123], objective: null }), { failures: { "#123": { attempts: 3, last_failed_at: Date.now() } } });
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 0, `out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: #123${sfx(sid)}`);
    assert.deepStrictEqual(r.views, []);
  });
  test("N5 --kind pm with neither --session nor CLAUDE_CODE_SESSION_ID exits 2", () => {
    const r = run(["--kind", "pm"], { CLAUDE_CODE_SESSION_ID: null });
    assert.strictEqual(r.code, 2, `out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out, "");
  });
  test("N5 --kind pm without --session takes CLAUDE_CODE_SESSION_ID", () => {
    const sid = seedPmState(PS.pm({ issues: [], objective: "default session" }));
    const r = run(["--kind", "pm"], { CLAUDE_CODE_SESSION_ID: sid });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: default session${sfx(sid)}`, r.err);
    assert.deepStrictEqual(composedOf(sid), { names: [r.out.trim()] });
  });
  for (const [label, make] of [
    ["a session without the PM mark", () => { const s = crypto.randomUUID(); F.seed(s); return s; }],
    ["an unconfirmed root (recordSid null: no transcript)", () => seedPmState(PS.pm({ issues: [], objective: "x" }), null, { transcript: null })],
  ]) {
    test(`N5 --kind pm for ${label} exits 1 and prints no name`, () => {
      const r = run(["--kind", "pm", "--session", make()]);
      assert.strictEqual(r.code, 1, `out=${r.out} err=${r.err}`);
      assert.strictEqual(r.out.trim(), "");
    });
  }
  test("N5 --kind pm with arguments after -- exits 2", () => {
    const sid = seedPmState(PS.pm({ issues: [] }));
    const r = run(["--kind", "pm", "--session", sid, "--", "PM-infra", "#123"]);
    assert.strictEqual(r.code, 2, `out=${r.out} err=${r.err}`);
  });
  test("N5 --kind work -- #123 #456 is unchanged (no tag consumed)", () => {
    const r = run(["--kind", "work", "--", "#123", "#456"]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), "#123 #456 Fake title 123", r.err);
    assert.deepStrictEqual(r.views, ["123"]);
  });
  // #3203: the cwd's origin is o/r, so its owner/repo#N ref is shown as #N; another repo stays full.
  test("N5 --kind work shows a home-repo owner/repo#N ref as #N", () => {
    const r = run(["--kind", "work", "--", "o/r#123", "#456"]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), "#123 #456 Fake title 123", r.err);
  });
  test("N5 --kind work keeps another repo's ref in the full form", () => {
    const r = run(["--kind", "work", "--", "#123", "a/b#7"]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), "#123 a/b#7 Fake title 123", r.err);
  });
  test("N5 --kind work with zero refs still exits 1", () => {
    const r = run(["--kind", "work", "--", "PM-infra", "words"]);
    assert.strictEqual(r.code, 1, `out=${r.out} err=${r.err}`);
  });
  // #3258: work refs follow the /wf-init reading — bare N counts only when every word is an issue word.
  test("N5 --kind work -- 123 456 takes bare N as refs", () => {
    const r = run(["--kind", "work", "--", "123", "456"]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), "#123 #456 Fake title 123", r.err);
    assert.deepStrictEqual(r.views, ["123"]);
  });
  test("N5 --kind work -- 123 words has no ref and exits 1", () => {
    const r = run(["--kind", "work", "--", "123", "words"]);
    assert.strictEqual(r.code, 1, `out=${r.out} err=${r.err}`);
  });
  test("N5 bin/session-name --kind bogus exits 2", () => {
    assert.ok(fs.existsSync(path.join(F.ROOT, "bin", "session-name")), "bin/session-name is missing");
    const r = P.runBin("bin/session-name", ["--kind", "bogus", "--", "x"]);
    assert.strictEqual(r.code, 2, `code=${r.code} out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out, "");
  });
  // #3326: a name printed for a session is kept in its own file, never in the hook's record.
  const composedPath = (sid) => path.join(path.dirname(F.recordPath(sid)), "issue-title-composed.json");
  const composedOf = (sid) => { try { return JSON.parse(fs.readFileSync(composedPath(sid), "utf8")); } catch { return null; } };
  const seeded = () => { const sid = crypto.randomUUID(); F.seed(sid); return sid; };
  const printed = (r, name) => { assert.strictEqual(r.code, 0, r.err); assert.strictEqual(r.out.trim(), name, r.err); };
  for (const [kind, make, refs, nameFor] of [
    ["pm", () => seedPmState(PS.pm({ issues: [], objective: "x" })), [], (sid) => `[PM] PM-infra: x${sfx(sid)}`],
    ["work", seeded, ["--", "#123"], (sid) => `#123 Fake title 123${sfx(sid)}`],
    ["none", seeded, [], (sid) => `r${sfx(sid)}`],
  ]) {
    test(`N5 --kind ${kind} --session records the name it prints`, () => {
      const sid = make();
      printed(run(["--kind", kind, "--session", sid, ...refs]), nameFor(sid));
      assert.deepStrictEqual(composedOf(sid), { names: [nameFor(sid)] });
      assert.strictEqual(bytes(sid), null, "the CLI wrote the hook's record");
    });
  }
  test("N5 --session keeps every printed name once, the latest last", () => {
    const sid = seeded();
    const nameFor = (n) => `#${n} Fake title ${n}${sfx(sid)}`;
    for (const [n, names] of [[123, [123]], [456, [123, 456]], [123, [456, 123]]]) {
      printed(run(["--kind", "work", "--session", sid, "--", `#${n}`]), nameFor(n));
      assert.deepStrictEqual(composedOf(sid), { names: names.map(nameFor) });
    }
  });
  for (const [kind, refs, name] of [["work", ["--", "#123"], "#123 Fake title 123"], ["none", [], "r"]]) {
    test(`N5 --kind ${kind} without --session prints the name and records nothing`, () => {
      const sid = seeded();
      printed(run(["--kind", kind, ...refs], { CLAUDE_CODE_SESSION_ID: sid }), name);
      assert.ok(!fs.existsSync(composedPath(sid)), "a name without a session was recorded");
    });
  }
  test("N5 --session whose record cannot be written still prints the name and exits 0", () => {
    const sid = seeded();
    fs.mkdirSync(composedPath(sid), { recursive: true });
    printed(run(["--kind", "none", "--session", sid]), `r${sfx(sid)}`);
  });
}

module.exports = { cli };

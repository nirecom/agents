"use strict";
// Length and display cases of tests/hooks/feat-user-prompt-submit-issue-title.js (#3203). No case markers.
// Assumed API of hooks/lib/session-name.js: NAME_MAX (200, counted in .length code units);
// composeSessionName({kind, name, refs, title, repo, sessionId, home}) cuts in this order: the title
// with a trailing "…" (code point cut), then the title dropped, then the refs that fit from the head
// with the rest as " +N" (all "+N" when the first ref does not fit). "[PM]", the PM name and the
// sid- suffix always stay. home makes a home-repo ref "#N" and any other ref the full form.
// The PM branch of candidateFor never returns null; bin/session-name --kind pm exits 1 only for
// "no PM mark" / "no confirmed root" (with the way out on stderr) and agrees with the hook.
const assert = require("node:assert");
const { test } = require("node:test");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const PS = require("../../lib/pm-state-fixture");
const { sfx } = require("./name-cases");

const U = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const SFX = " sid-1a2b3c4d";
const lib = (F) => require(path.join(F.ROOT, "hooks", "lib", "session-name.js"));
const compose = (F, o) => lib(F).composeSessionName(Object.assign({ sessionId: U }, o));
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const nums = (from, n) => Array.from({ length: n }, (_, i) => ({ number: from + i }));

// packed(head, labels) -> the longest "<head> <k refs> +<n-k><SFX>" within 200 (head "" for work).
function packed(head, labels) {
  const n = labels.length;
  for (let k = n - 1; k >= 0; k--) {
    const s = [head, ...labels.slice(0, k), `+${n - k}`].filter(Boolean).join(" ") + SFX;
    if (s.length <= 200) return s;
  }
  return null;
}

// lengths(F) — NAME_MAX, the cut order, the boundaries and the code point cut.
function lengths(F) {
  test("L1 NAME_MAX is exported as 200", () => assert.strictEqual(lib(F).NAME_MAX, 200));
  const rows = [
    ["exactly 200 is kept whole", { kind: "work", refs: [{ number: 12 }], title: "x".repeat(183) }, `#12 ${"x".repeat(183)}${SFX}`],
    ["201 cuts the title with a trailing ellipsis to exactly 200", { kind: "work", refs: [{ number: 12 }], title: "x".repeat(184) }, `#12 ${"x".repeat(182)}…${SFX}`],
    ["a 500-char title is cut to fill 200", { kind: "work", refs: [{ number: 12 }], title: "x".repeat(500) }, `#12 ${"x".repeat(182)}…${SFX}`],
    ["an empty title gives the refs and the suffix", { kind: "work", refs: [{ number: 12 }], title: "" }, `#12${SFX}`],
    ["pm with zero refs and a long objective cuts the title", { kind: "pm", name: "PM-infra", refs: [], title: "y".repeat(300) }, `[PM] PM-infra: ${"y".repeat(171)}…${SFX}`],
    ["a title budget of 2 keeps one code point and the ellipsis", { kind: "work", refs: [...nums(1000, 30), { number: 123 }], title: "abc" }, `${nums(1000, 30).map((r) => `#${r.number}`).join(" ")} #123 a…${SFX}`],
    ["a title budget of 1 drops the title (no bare ellipsis)", { kind: "work", refs: nums(1000, 31), title: "abc" }, `${nums(1000, 31).map((r) => `#${r.number}`).join(" ")}${SFX}`],
  ];
  for (const [label, input, want] of rows) {
    test(`L2 composeSessionName ${label}`, () => {
      const got = compose(F, input);
      assert.strictEqual(got, want);
      assert.ok(got.length <= 200, `length ${got.length}`);
    });
  }
  test("L3 too many refs: the title goes, the head refs that fit stay whole, the rest is +N (work)", () => {
    const refs = nums(10000, 60);
    const got = compose(F, { kind: "work", refs, title: "Some title" });
    assert.strictEqual(got, packed("", refs.map((r) => `#${r.number}`)));
    assert.ok(!got.includes("Some"), got);
  });
  test("L3 too many refs keeps [PM] and the PM name (pm)", () => {
    const refs = nums(10000, 60);
    const got = compose(F, { kind: "pm", name: "PM-infra", refs, title: "Objective" });
    assert.strictEqual(got, packed("[PM] PM-infra:", refs.map((r) => `#${r.number}`)));
  });
  const huge = [1, 2, 3].map((n) => ({ number: n, repo: `o/${"r".repeat(195)}` }));
  test("L4 a first ref that does not fit turns every ref into +N (work)", () => {
    assert.strictEqual(compose(F, { kind: "work", refs: huge, title: "T", home: "o/r" }), `+3${SFX}`);
  });
  test("L4 a first ref that does not fit turns every ref into +N (pm keeps its prefix)", () => {
    const got = compose(F, { kind: "pm", name: "PM-infra", refs: huge, title: "T", home: "o/r" });
    assert.match(got, /^\[PM\] PM-infra:? \+3 sid-1a2b3c4d$/);
  });
  test("L5 a cut across emoji never leaves a lone surrogate (both parities)", () => {
    for (const refs of [[{ number: 12 }], [{ number: 123 }]]) {
      const got = compose(F, { kind: "work", refs, title: "😀".repeat(150) });
      assert.ok(got.length <= 200, `length ${got.length}`);
      assert.ok(!LONE_SURROGATE_RE.test(got), JSON.stringify(got));
      assert.ok(got.endsWith(`…${SFX}`) && got.startsWith(`#${refs[0].number} 😀`), got);
    }
  });
  test("L5 cleanTitle cuts at TITLE_MAX on a code point boundary", () => {
    const t = lib(F).cleanTitle(`a${"😀".repeat(150)}`);
    assert.ok(!LONE_SURROGATE_RE.test(t), JSON.stringify(t.slice(-4)));
    assert.ok(t.startsWith("a😀") && [...t].length <= lib(F).TITLE_MAX, `${[...t].length}`);
  });
  test("L6 a none name with a 300-char repo stays within 200 and keeps the suffix", () => {
    const got = compose(F, { kind: "none", repo: "r".repeat(300) });
    assert.ok(got.length <= 200 && got.endsWith(SFX) && got.startsWith("rrr"), `${got.length} ${got.slice(-20)}`);
  });
  test("L7 every kind x title length x ref count stays within 200 with the prefix and the suffix", () => {
    const name40 = `PM-${"a".repeat(37)}`;
    for (const kind of ["work", "pm"]) {
      for (const tl of [0, 1, 50, 183, 184, 500]) {
        for (const n of [0, 1, 5, 40]) {
          if (kind === "work" && n === 0) continue;
          const got = compose(F, { kind, name: name40, refs: nums(100000, n), title: "t".repeat(tl) });
          const at = `${kind} title=${tl} refs=${n}: ${got}`;
          assert.ok(got.length <= 200 && got.endsWith(SFX), at);
          if (kind === "pm") assert.ok(got.startsWith(`[PM] ${name40}`), at);
          if (n > 0) assert.ok(got.includes("#100000") || /(^|\s)\+\d+ sid-/.test(got), at);
        }
      }
    }
  });
}

// homeDisplay(F) — a ref of the home repo is "#N", any other the full form (nested home too).
function homeDisplay(F) {
  const rows = [
    ["home ref, other repo, bare", "o/r", [{ number: 1, repo: "o/r" }, { number: 2, repo: "a/b" }, { number: 3 }], "#1 a/b#2 #3 T"],
    ["home letter case is ignored", "o/r", [{ number: 1, repo: "O/R" }], "#1 T"],
    ["r#N shorthand of the home owner", "o/r", [{ number: 4, repo: "x" }], "o/x#4 T"],
    ["nested home", "g/sub/r", [{ number: 5, repo: "g/sub/r" }, { number: 6, repo: "x" }, { number: 7, repo: "g/r" }], "#5 g/sub/x#6 g/r#7 T"],
    ["no home keeps the written form", undefined, [{ number: 1, repo: "o/r" }, { number: 2 }], "o/r#1 #2 T"],
  ];
  for (const [label, home, refs, want] of rows) {
    test(`L8 composeSessionName display: ${label}`, () => assert.strictEqual(compose(F, { kind: "work", refs, title: "T", home }), `${want}${SFX}`));
  }
}

// seedPm(F, pmValue, rec) -> sid of a PM session (and its record when rec is given).
function seedPm(F, pmValue, rec) {
  const sid = crypto.randomUUID();
  F.seed(sid);
  const p = F.WS.getStatePath(sid);
  const st = JSON.parse(fs.readFileSync(p, "utf8"));
  st.pm = pmValue;
  fs.writeFileSync(p, JSON.stringify(st));
  if (rec) {
    fs.mkdirSync(path.dirname(F.recordPath(sid)), { recursive: true });
    fs.writeFileSync(F.recordPath(sid), JSON.stringify(Object.assign({ v: 1, last_emitted: null, titles: {}, failures: {} }, rec)));
  }
  return sid;
}

// pmNoNull(F) — list empty / not x objective empty / not x title fetched / not: always a name.
function pmNoNull(F) {
  for (const refs of [[], [1]]) {
    for (const objective of [null, "objective"]) {
      for (const fetched of [true, false]) {
        const label = `refs=${refs.length} objective=${objective ? "set" : "empty"} title=${fetched ? "ok" : "fails"}`;
        test(`L9 a PM session is never left without a name: ${label}`, () => {
          const sid = seedPm(F, PS.pm({ issues: refs, objective }));
          const d = F.deps(fetched ? {} : { "#1": null });
          const got = F.call(sid, "hello", d);
          const body = refs.length === 0 ? (objective || "") : ["#1", fetched ? "Title1" : objective].filter(Boolean).join(" ");
          if (body) assert.strictEqual(got, `[PM] PM-infra: ${body}${sfx(sid)}`);
          else assert.match(String(got), new RegExp(`^\\[PM\\] PM-infra:? ${sfx(sid).trim()}$`));
          if (refs.length === 0) assert.deepStrictEqual(d.fetchCalls, []);
        });
      }
    }
  }
  test("L9 a PM home ref is #N and another repo's ref the full form in the hook", () => {
    const sid = seedPm(F, PS.pm({ issues: [{ number: 123, repo: "o/r" }, { number: 7, repo: "a/b" }] }));
    const input = Object.assign(F.input(sid, "hello"), { __origin: "https://github.com/o/r.git" });
    assert.strictEqual(require(F.ENTRY).run(input, F.deps()), `[PM] PM-infra: #123 a/b#7 Title123${sfx(sid)}`);
  });
}

// cliAgrees(F, P) — bin/session-name --kind pm: exit codes and the same name as the hook.
function cliAgrees(F, P) {
  const run = (args, cwd) => P.runBin("bin/session-name", args, { cwd: cwd || P.gitRepo("https://github.com/o/r.git") });
  test("L10 --kind pm with no title and no objective prints [PM] <name> and the suffix, exit 0, as the hook", () => {
    const failures = { "#123": { attempts: 3, last_failed_at: Date.now() } };
    const sid = seedPm(F, PS.pm({ issues: [123], objective: null }), { failures });
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 0, `out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: #123${sfx(sid)}`);
    assert.strictEqual(F.call(sid, "hello", F.deps({ "#123": null })), r.out.trim(), "the hook names it differently");
  });
  test("L10 --kind pm shows a home-repo ref as #N and agrees with the hook", () => {
    const rec = { titles: { "o/r#123": { title: "Rec" } } };
    const sid = seedPm(F, PS.pm({ issues: [{ number: 123, repo: "o/r" }, { number: 7, repo: "a/b" }] }), rec);
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out.trim(), `[PM] PM-infra: #123 a/b#7 Rec${sfx(sid)}`);
    const input = Object.assign(F.input(sid, "hello"), { __origin: "https://github.com/o/r.git" });
    assert.strictEqual(require(F.ENTRY).run(input, F.deps()), r.out.trim());
  });
  test("L10 --kind pm without the PM mark exits 1 and names /pm-init on stderr", () => {
    const sid = crypto.randomUUID();
    F.seed(sid);
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 1, `out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out.trim(), "");
    assert.match(r.err, /\/pm-init/);
  });
  test("L10 --kind pm for an unconfirmed root exits 1 and tells to run it in that session", () => {
    const sid = crypto.randomUUID();
    F.seed(sid, { transcript: null });
    const p = F.WS.getStatePath(sid);
    const st = JSON.parse(fs.readFileSync(p, "utf8"));
    st.pm = PS.pm({ issues: [], objective: "x" });
    fs.writeFileSync(p, JSON.stringify(st));
    const r = run(["--kind", "pm", "--session", sid]);
    assert.strictEqual(r.code, 1, `out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out.trim(), "");
    assert.match(r.err, /session/i);
  });
  test("L10 --kind work whose title cannot be fetched still exits 1", () => {
    const r = run(["--kind", "work", "--", "#123"], P.neutral);
    assert.strictEqual(r.code, 1, `out=${r.out} err=${r.err}`);
    assert.strictEqual(r.out, "");
  });
}

module.exports = { lengths, homeDisplay, pmNoNull, cliAgrees, seedPm };

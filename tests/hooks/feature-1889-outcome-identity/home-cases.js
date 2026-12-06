"use strict";
// Nested home-repo cases of tests/hooks/feature-1889-outcome-identity.js (#3026). No case markers.
// Assumed API: OWNER_REPO_RE of hooks/lib/issue-identity.js is `^seg(/seg)+$` (2+ segments; no empty,
// "." or ".." segment; no leading or trailing slash; no whitespace), seen through normalizeHome;
// resolveRepo's `r#N` shorthand joins r to the home's namespace (the home minus its last segment).
// A GitHub 2-segment home keeps every result it gave before.
const assert = require("node:assert");
const { test } = require("node:test");

function homeCases(id) {
  test("home-normalize-accepts-nested-and-rejects-malformed-segments", () => {
    const normalizeHome = id("normalizeHome");
    const cases = [
      { name: "github owner/repo", input: "o/r", want: "o/r" },
      { name: "nested group", input: "g/sub/r", want: "g/sub/r" },
      { name: "deep nested group", input: "a/b/c/d", want: "a/b/c/d" },
      { name: "dot, dash, underscore inside a segment", input: "O.r_-/x.y", want: "O.r_-/x.y" },
      { name: "single segment", input: "r", want: "" },
      { name: "dot segment", input: "o/./r", want: "" },
      { name: "dot-dot segment", input: "o/../r", want: "" },
      { name: "dot-dot last segment", input: "o/..", want: "" },
      { name: "dot first segment", input: "./r", want: "" },
      { name: "only dots", input: "../..", want: "" },
      { name: "empty middle segment", input: "o//r", want: "" },
      { name: "leading slash", input: "/own/repo", want: "" },
      { name: "trailing slash", input: "o/r/", want: "" },
      { name: "space inside", input: "o /r", want: "" },
      { name: "leading space", input: " o/r", want: "" },
      { name: "trailing newline", input: "o/r\n", want: "" },
      { name: "tab in a nested segment", input: "g/s\tb/r", want: "" },
      { name: "backslash separator", input: "g\\sub\\r", want: "" },
    ];
    for (const { name, input, want } of cases) {
      assert.strictEqual(normalizeHome(input), want, `${name}: normalizeHome(${JSON.stringify(input)})`);
    }
  });

  test("home-resolve-repo-shorthand-uses-the-home-namespace", () => {
    const resolveRepo = id("resolveRepo");
    const rows = [
      [{ number: 1, repo: "r" }, "a/b", "a/r", "github home: the owner"],
      [{ number: 1, repo: "r" }, "g/sub/b", "g/sub/r", "nested home: the whole namespace, not the first segment"],
      [{ number: 1, repo: "r" }, "a/b/c/d", "a/b/c/r", "deep nested home"],
      [{ number: 1 }, "g/sub/b", "g/sub/b", "bare #N is the home"],
      [{ number: 1, repo: "x/y" }, "g/sub/b", "x/y", "a full repo stays as written"],
      [{ number: 1, repo: "g/other/z" }, "g/sub/b", "g/other/z", "a full nested repo stays as written"],
      [{ number: 1, repo: "r" }, "", "r", "no home: as written"],
    ];
    for (const [ref, home, want, why] of rows) assert.strictEqual(resolveRepo(ref, home), want, why);
  });

  test("home-github-two-segment-keys-unchanged", () => {
    const refKey = id("refKey");
    const sameIssue = id("sameIssue");
    const rows = [
      [{ number: 1 }, "o/r", "o/r#1"],
      [{ number: 1, repo: "O/R" }, "o/r", "o/r#1"],
      [{ number: 1, repo: "x" }, "o/r", "o/x#1"],
      [{ number: 1, repo: "a/b" }, "o/r", "a/b#1"],
      [{ number: 1 }, "", "#1"],
    ];
    for (const [ref, home, want] of rows) assert.strictEqual(refKey(ref, home), want, `${JSON.stringify(ref)} home=${home}`);
    assert.strictEqual(sameIssue({ number: 1 }, { number: 1, repo: "o/r" }, "o/r"), true);
  });

  test("home-nested-keys-agree-across-forms", () => {
    const refKey = id("refKey");
    const sameIssue = id("sameIssue");
    const H = "g/sub/r";
    const forms = [{ number: 5 }, { number: 5, repo: "g/sub/r" }, { number: 5, repo: "G/Sub/R" }, { number: 5, repo: "r" }];
    for (const f of forms) assert.strictEqual(refKey(f, H), "g/sub/r#5", `refKey(${JSON.stringify(f)}, ${H})`);
    for (const f of forms) assert.strictEqual(sameIssue(forms[0], f, H), true, `sameIssue(#5, ${JSON.stringify(f)})`);
    assert.strictEqual(refKey({ number: 5, repo: "x" }, H), "g/sub/x#5");
    assert.strictEqual(sameIssue({ number: 5 }, { number: 5, repo: "g/r" }, H), false, "g/r is another repo");
    assert.strictEqual(sameIssue({ number: 5 }, { number: 6 }, H), false);
  });

  test("home-ref-display-short-for-home-full-otherwise", () => {
    const refDisplay = id("refDisplay");
    const rows = [
      [{ number: 1 }, "o/r", "#1"],
      [{ number: 1, repo: "o/r" }, "o/r", "#1"],
      [{ number: 1, repo: "O/R" }, "o/r", "#1"],
      [{ number: 1, repo: "a/b" }, "o/r", "a/b#1"],
      [{ number: 1, repo: "x" }, "o/r", "o/x#1"],
      [{ number: 5, repo: "g/sub/r" }, "g/sub/r", "#5"],
      [{ number: 5 }, "g/sub/r", "#5"],
      [{ number: 6, repo: "g/sub/x" }, "g/sub/r", "g/sub/x#6"],
      [{ number: 7, repo: "x" }, "g/sub/r", "g/sub/x#7"],
      [{ number: 8, repo: "g/r" }, "g/sub/r", "g/r#8"],
      [{ number: 9, repo: "a/b" }, "", "a/b#9"],
    ];
    for (const [ref, home, want] of rows) assert.strictEqual(refDisplay(ref, home), want, `${JSON.stringify(ref)} home=${home}`);
  });
}

module.exports = { homeCases };

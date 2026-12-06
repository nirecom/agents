"use strict";
// Tests: hooks/lib/home-repo.js
// Tags: TL1, scope:issue-specific, issue-3026, session-title, home-repo, parse-remote-url
// #3026: homeRepoFromOrigin(url) gives the home repo of an origin URL: a GitHub https / ssh / scp URL
// gives owner/repo, a nested GitLab group path gives the whole project path, and anything unusable gives
// an unresolvable (falsy) value. The display of #N vs owner/repo#N rests on this one function.
// TL2/TL3 gap: the hook's use of it (and its cache) is covered by
// tests/hooks/feat-user-prompt-submit-issue-title.js; a live forge origin is not exercised.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const homeRepoFromOrigin = (url) => require(path.join(ROOT, "hooks", "lib", "home-repo.js")).homeRepoFromOrigin(url);

caseBegin("home-repo-from-origin-resolves-github-and-nested-forms", "hooks/lib/home-repo.js");
test("home-repo-from-origin-resolves-github-and-nested-forms", () => {
  const rows = [
    ["github https with .git", "https://github.com/o/r.git", "o/r"],
    ["github https without .git", "https://github.com/o/r", "o/r"],
    ["github https with a trailing newline", "https://github.com/o/r.git\n", "o/r"],
    ["github ssh://", "ssh://git@github.com/o/r.git", "o/r"],
    ["github scp form", "git@github.com:o/r.git", "o/r"],
    ["github letter case kept", "https://github.com/Owner/Repo.git", "Owner/Repo"],
    ["gitlab two segments", "https://gitlab.example/g/repo.git", "g/repo"],
    ["gitlab nested https", "https://gitlab.example/g/sub/repo.git", "g/sub/repo"],
    ["gitlab nested scp", "git@gitlab.example:g/sub/repo.git", "g/sub/repo"],
    ["gitlab nested ssh://", "ssh://git@gitlab.example/g/sub/repo.git", "g/sub/repo"],
  ];
  for (const [why, url, want] of rows) assert.strictEqual(homeRepoFromOrigin(url), want, `${why}: ${JSON.stringify(url)}`);
});
caseEnd();

caseBegin("home-repo-from-origin-gives-unresolvable-for-unusable-input", "hooks/lib/home-repo.js");
test("home-repo-from-origin-gives-unresolvable-for-unusable-input", () => {
  const rows = [
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["whitespace", "   "],
    ["number", 42],
    ["not a URL", "not a url"],
    ["host only", "https://github.com/"],
    ["one segment", "https://github.com/o"],
    ["dot-dot segment", "https://gitlab.example/g/../repo.git"],
  ];
  for (const [why, url] of rows) {
    let got;
    assert.doesNotThrow(() => { got = homeRepoFromOrigin(url); }, `${why} must not throw`);
    assert.ok(!got, `${why}: homeRepoFromOrigin(${JSON.stringify(url)}) = ${JSON.stringify(got)}`);
  }
});
caseEnd();

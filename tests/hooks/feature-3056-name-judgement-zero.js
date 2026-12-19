"use strict";
// Tests: hooks/lib/session-name.js, bin/peer-msg.d/remarks.js, hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/target.js, skills/_shared/pm-pre-pr-contact.md
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-session, session-name, static-scan
// #3056 p3 S3: no code or prompt judges a session by its name. Over hooks/ bin/ skills/ rules/ agents/, PM_NAME_PREFIX_RE
// appears nowhere, and LEVEL_HEAD, PM_HEAD_SOURCE / HEAD_DISPLAY_SOURCE and a quoted or escaped head ("[PM]", "[PML2]")
// appear only in the files of ALLOW, each of which only builds or shows a name. The role comes from bin/pm-state role.
// TL3 gap: none beyond TL2; a static scan of the tree is the whole check (a judgement built at run time from a
// computed string is not caught).
// Split: ./feature-3056-name-judgement-zero/scan.js is the scanner.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const S = require("./feature-3056-name-judgement-zero/scan");

const ROOT = path.resolve(__dirname, "..", "..");
// The allow list: file -> the patterns it may hold and why. docs/glossary/* (the terms) lies outside SCAN_DIRS.
const ALLOW = {
  "hooks/lib/session-name.js": { ids: ["P2", "P3", "P4"], reason: "defines LEVEL_HEAD / RETIRED_POSTFIX / HEAD_DISPLAY_SOURCE and composes the name (display)" },
  "bin/peer-msg.d/remarks.js": { ids: ["P3"], reason: "strips a PM signature (a shown name) from a reply body; no presence or role decision" },
  "hooks/user-prompt-submit-issue-title/title.js": { ids: ["P2", "P3", "P4"], reason: "re-heads the session's own name from roleOf (the rename itself)" },
  "hooks/user-prompt-submit-issue-title/target.js": { ids: ["P2", "P3", "P4"], reason: "chooses the kind of name to show (pm / retired / work)" },
};

caseBegin("name-judgement-zero-tree", "hooks/lib/session-name.js");
test("S3 PM_NAME_PREFIX_RE appears nowhere in hooks/ bin/ skills/ rules/ agents/", () => {
  const hits = S.scan(ROOT).filter((h) => h.id === "P1");
  assert.deepStrictEqual(hits, [], S.brief(hits));
});
for (const [id, what] of [["P2", "LEVEL_HEAD"], ["P3", "PM_HEAD_SOURCE / HEAD_DISPLAY_SOURCE"], ["P4", "a quoted or escaped [PM] / [PML2] head"]]) {
  test(`S3 ${what} is used only in the allow list`, () => {
    const hits = S.outside(S.scan(ROOT).filter((h) => h.id === id), ALLOW);
    assert.deepStrictEqual(hits, [], S.brief(hits));
  });
}
test("S3 every allow-list entry names an existing file and gives its reason", () => {
  for (const [file, a] of Object.entries(ALLOW)) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `allow-list entry is gone: ${file}`);
    assert.ok(typeof a.reason === "string" && a.reason.length > 10, `no reason: ${file}`);
    assert.ok(!a.ids.includes("P1"), `P1 is never allowed: ${file}`);
  }
});
caseEnd();

caseBegin("name-judgement-zero-scanner", "hooks/lib/session-name.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "name-judgement-zero-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (rel, text) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
put("hooks/a.js", [
  "const re = PM_NAME_PREFIX_RE;", "// LEVEL_HEAD in a comment is no use", "if (name.startsWith(\"[PML2]\")) x();",
  "const r = /^\\[PM/;", "const h = LEVEL_HEAD.pml1; // a trailing comment", "const ok = \"[PM-retired]\";",
].join("\n"));
put("bin/tool", "#!/usr/bin/env node\nconst s = PM_HEAD_SOURCE;\n");
put("bin/tool.sh", "# '[PM]' in a comment\ncase \"$n\" in '[PM]'*) ;; esac\n");
// The prompt lines mimic a skill document that judges the role by the name's head; a bare [PM] with no quote is not P4.
put("skills/x/SKILL.md", "- Match the name by `PM_NAME_PREFIX_RE`.\n- A session whose name starts with \"[PM]\" is a PM; ask it before the PR.\n- A bare [PM] mention is not P4.\n");
put("rules/r.md", "Use HEAD_DISPLAY_SOURCE.\nIf the name begins with `[PML2]`, treat the session as the PML2.\n");
put("docs/glossary/user.md", "PM_NAME_PREFIX_RE outside the scanned dirs\n");
put("agents/bin.dat", "PM_NAME_PREFIX_RE\0binary");
test("scanner: finds each pattern in code and prompts, skips comments, other dirs and binaries", () => {
  const got = S.scan(tmp).map((h) => `${h.id} ${h.file}:${h.line}`).sort();
  assert.deepStrictEqual(got, [
    "P1 hooks/a.js:1", "P1 skills/x/SKILL.md:1", "P2 hooks/a.js:5", "P3 bin/tool:2", "P3 rules/r.md:1",
    "P4 bin/tool.sh:2", "P4 hooks/a.js:3", "P4 hooks/a.js:4", "P4 hooks/a.js:6", "P4 rules/r.md:2", "P4 skills/x/SKILL.md:2",
  ].sort());
});
test("scanner: a skill document that judges the role by a quoted head is caught by P4 and fails the tree check", () => {
  const hits = S.outside(S.scan(tmp).filter((h) => h.id === "P4" && h.file.endsWith(".md")), {});
  assert.deepStrictEqual(hits.map((h) => `${h.file}:${h.line}`).sort(), ["rules/r.md:2", "skills/x/SKILL.md:2"], S.brief(hits));
});
test("scanner: the allow list drops only the patterns it names for its file", () => {
  const hits = S.scan(tmp);
  const left = S.outside(hits, { "hooks/a.js": { ids: ["P4"], reason: "fixture" } }).map((h) => `${h.id} ${h.file}:${h.line}`);
  assert.ok(left.includes("P1 hooks/a.js:1") && left.includes("P2 hooks/a.js:5"), left.join("\n"));
  assert.ok(!left.some((l) => l.startsWith("P4 hooks/a.js")), left.join("\n"));
});
caseEnd();

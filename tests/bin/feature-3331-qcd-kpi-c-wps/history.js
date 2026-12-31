"use strict";
// Commits of tests/bin/feature-3331-qcd-kpi-c-wps.js, written into a bare repo by one `git fast-import`. No case markers.
// Weights: always 100, high 10, low 1. With skills/hot high and agents/calm low, START weighs 90000 + 9000 + 1000 = 100000,
// so 10 more characters in CLAUDE.md are 1% and one more in agents/calm.md is 0.001%.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const HOT = "skills/hot/SKILL.md";
const CALM = "agents/calm.md";
const SETS = "bin/lib/qcd-kpi/sets";
const LONG_AGO = "2026-01-05T00:00:00Z";
const FIRST_DAY = Date.parse("2026-04-10T12:00:00.000Z");
const day = (n) => new Date(FIRST_DAY + n * 86400000).toISOString();

// n characters that no other file shares, so rename detection pairs only the files a commit renames.
const text = (seed, n) => Array.from({ length: n }, (_, i) => `${seed} ${i}\n`).join("").slice(0, n - 1) + "\n";
const SCOPE = "---\npaths:\n  - \"**/*.js\"\n---\n";
const scoped = (seed, n) => SCOPE + text(seed, n - SCOPE.length);
const setFile = (version, ...ids) => JSON.stringify({ version, kpis: ids.map((id) => ({ id })) });

const main = (claude, calm, more = {}) => ({
  "CLAUDE.md": text("claude", claude), [HOT]: text("hot", 900), [CALM]: text("calm", calm),
  "docs/notes.md": "C-WPS\n", [`${SETS}/v8.json`]: setFile(8, "C-OLD"), ...more,
});
const WITH_KPI = { [`${SETS}/v9.json`]: setFile(9, "C-OLD", "C-WPS") };
const LATER_SET = { ...WITH_KPI, [`${SETS}/v10.json`]: setFile(10, "C-OLD", "C-WPS", "C-NEW") };
const { [HOT]: _hot, ...WITHOUT_HOT } = main(880, 1000, LATER_SET);

const KEPT = { "CLAUDE.md": text("claude", 100), ...WITH_KPI };
const FILES_OLD = {
  ...KEPT, "rules/opens.md": scoped("opens", 60), "rules/closes.md": text("closes", 40),
  "rules/gone.md": text("gone rule", 30), "skills/gone/SKILL.md": text("gone skill", 50), "agents/gone.md": text("gone agent", 20),
  "skills/old/SKILL.md": text("moved skill", 70), "agents/before.md": text("moved agent", 80),
};
const FILES_STAY = {
  ...KEPT, "rules/opens.md": text("opens", 50), "rules/closes.md": scoped("closes", 45), "skills/fresh/SKILL.md": text("fresh", 35),
};
const FILES_NEW = { ...FILES_STAY, "skills/new/SKILL.md": text("moved skill", 70), "agents/after.md": text("moved agent", 80) };

// Rules whose size stays the same while they gain or lose `paths:`, or move out of rules/.
const RULES_OLD = {
  ...KEPT, "rules/same.md": scoped("same", 60), "rules/moves.md": scoped("moves", 400),
  "rules/adds.md": text("adds", 50), "rules/out.md": text("out", 80),
};
const RULES_CUT = { ...KEPT, "rules/adds.md": scoped("adds", 50), "skills/_shared/out.md": text("out", 80) };
const RULES_NEW = { ...RULES_CUT, "rules/same.md": text("same", 60), "rules/moved.md": text("moves", 400) };

// Two renamed files, one of them always loaded only since its rename; CLAUDE.md grows, so the base stays at the old paths.
const MOVED_OLD = { ...KEPT, "skills/was/SKILL.md": text("moved hot", 70), "rules/was.md": scoped("moved rule", 400) };
const MOVED_CUT = { ...KEPT, "CLAUDE.md": text("claude", 160) };
const MOVED_NEW = { ...MOVED_CUT, "skills/now/SKILL.md": text("moved hot", 70), "rules/now.md": text("moved rule", 400) };

// commits(warnPercent) ->[name, parents, date, tree], oldest first. EDGE grows by exactly warnPercent.
const commits = (warnPercent) => {
  const edge = 900 + 10 * warnPercent;
  return [
    ["OLD", [], LONG_AGO, main(900, 1000)],
    ["FEATURE", ["OLD"], LONG_AGO, main(950, 1000, WITH_KPI)],
    ["BEFORE_START", ["OLD"], LONG_AGO, main(900, 1000, { "docs/other.md": "x\n" })],
    ["START", ["BEFORE_START", "FEATURE"], LONG_AGO, main(900, 1000, WITH_KPI)],
    ["EDGE", ["START"], LONG_AGO, main(edge, 1000, LATER_SET)],
    ["OVER", ["EDGE"], LONG_AGO, main(edge, 1001, LATER_SET)],
    ["SHRUNK", ["OVER"], LONG_AGO, main(880, 1000, LATER_SET)],
    ["REGROWN", ["SHRUNK"], LONG_AGO, main(881, 1000, LATER_SET)],
    ["EQUAL", ["REGROWN"], LONG_AGO, main(880, 1000, { ...LATER_SET, "docs/other.md": "y\n" })],
    ["HOT_DELETED", ["SHRUNK"], LONG_AGO, WITHOUT_HOT],
    ["FILES_ROOT", [], LONG_AGO, { "docs/notes.md": "x\n" }],
    ["FILES_OLD", ["FILES_ROOT"], LONG_AGO, FILES_OLD],
    ["FILES_NEW", ["FILES_OLD"], day(-1), FILES_NEW],
    ["FILES_CUT", ["FILES_NEW"], day(2), FILES_STAY],
    ["RULES_OLD", ["FILES_ROOT"], LONG_AGO, RULES_OLD],
    ["RULES_NEW", ["RULES_OLD"], day(-1), RULES_NEW],
    ["RULES_CUT", ["RULES_NEW"], day(0), RULES_CUT],
    ["MOVED_OLD", ["FILES_ROOT"], LONG_AGO, MOVED_OLD],
    ["MOVED_NEW", ["MOVED_OLD"], day(-1), MOVED_NEW],
    ["MOVED_CUT", ["MOVED_NEW"], day(0), MOVED_CUT],
  ];
};

// importHistory(bare, warnPercent) -> { <commit name>: sha }
function importHistory(bare, warnPercent) {
  const list = commits(warnPercent);
  const mark = Object.fromEntries(list.map(([name], i) => [name, i + 1]));
  const data = (s) => `data ${Buffer.byteLength(s)}\n${s}\n`;
  const stream = list.map(([name, parents, date, tree]) => {
    const who = `t <t@example.com> ${Date.parse(date) / 1000} +0000`;
    return [
      `commit refs/heads/c/${name}\nmark :${mark[name]}\nauthor ${who}\ncommitter ${who}\n${data(name)}`,
      ...parents.map((p, i) => `${i === 0 ? "from" : "merge"} :${mark[p]}\n`), "deleteall\n",
      ...Object.entries(tree).map(([file, content]) => `M 100644 inline ${file}\n${data(content)}`), "\n",
    ].join("");
  }).join("");
  const marks = path.join(path.dirname(bare), "marks");
  const done = spawnSync("git", ["-C", bare, "fast-import", "--quiet", `--export-marks=${marks}`], { input: stream, encoding: "utf8", timeout: 30000 });
  assert.equal(done.status, 0, `git fast-import: ${done.stderr || done.error}`);
  const shaOf = Object.fromEntries(fs.readFileSync(marks, "utf8").trim().split("\n").map((l) => l.slice(1).split(" ")));
  return Object.fromEntries(list.map(([name]) => [name, shaOf[mark[name]]]));
}

module.exports = { HOT, CALM, day, importHistory };

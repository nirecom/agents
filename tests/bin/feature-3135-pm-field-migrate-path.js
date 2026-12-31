"use strict";
// Tests: bin/migrate-needs, bin/lib/migrate-needs.js, bin/lib/tracker-fields/expected.js, bin/pm-state
// Tags: TL2, scope:issue-specific, pm-session, pm-field, migrate, issue-3135, issue-3205
// #3135 the /migrate path through the real code, the forge faked at the gh binary (board mode of fake-gh.js), on the
// #3205 contract: the board needs three fields and no pm; migrate-needs reports migrate-tracker for a missing field
// or a pm field still on the board; the backend step the sub-skill runs (run-issue-setup.sh --step repair) prepares a
// missing field and judges again, never creating, deleting or filling a pm field; bin/pm-state owner answers from the
// PM states. ensure-project-ready.sh takes its field names from EXPECTED_FIELDS.
// TL3 gap (what this test does NOT catch):
// - the real GitHub board API, and the model following /migrate and /migrate-tracker SKILL.md.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/pm-s3-fixture");
const { P, G } = X;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-migrate-path-"));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const STATUS = { id: "PVTF_Status", name: "Status", dataType: "SINGLE_SELECT", options: ["Todo", "In Progress", "Done"].map((name) => ({ id: `OPT_${name}`, name })) };
const THREE = [{ id: "PVTF_Content_Date", name: "Content Date", dataType: "DATE" }, STATUS, { id: "PVTF_session_id", name: "session-id", dataType: "TEXT" }];
const NO_SESSION_ID = THREE.filter((f) => f.name !== "session-id");
const WITH_PM = THREE.concat([{ id: "PVTF_pm", name: "pm", dataType: "TEXT" }]);
const boardFile = path.join(tmp, "board.json");
const setBoard = (fields) => { fs.writeFileSync(boardFile, JSON.stringify({ fields })); process.env.PM_FAKE_GH_BOARD = boardFile; };
const boardNames = () => JSON.parse(fs.readFileSync(boardFile, "utf8")).fields.map((f) => f.name);
const item = (num) => `PVTI_o_r_${num}`;
const brief = (r) => `${r.status}\n${r.stdout}\n${r.stderr}`.slice(0, 1500);
const fieldWrites = (qs) => qs.filter((q) => /createProjectV2Field|deleteProjectV2Field|field-delete|updateProjectV2ItemFieldValue|item-edit/.test(q));
let n = 0;

function env(extra) {
  const e = Object.assign({}, process.env, extra || {});
  delete e.CLAUDE_CODE_SESSION_ID;
  return e;
}
// repo() -> a fresh checkout whose origin is o/r and whose .agents.json records migrate.tracker done.
function repo() {
  const dir = path.join(tmp, `repo-${++n}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  cp.spawnSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/o/r.git"], { encoding: "utf8", timeout: 20000 });
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "repo-settings"), "--root", dir, "--set-migrate", "tracker"], { encoding: "utf8", env: env(), timeout: 30000 });
  assert.strictEqual(r.status, 0, brief(r));
  return dir;
}
function needed(dir) {
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "migrate-needs"), "--root", dir], { encoding: "utf8", env: env(), timeout: 60000 });
  assert.strictEqual(r.status, 0, brief(r));
  const m = /^NEEDED=(.*)$/m.exec(r.stdout);
  return m ? m[1].trim().split(",").filter(Boolean) : [];
}
const repair = (dir, extra) => cp.spawnSync("bash", [P.fwd(path.join(P.ROOT, "skills", "migrate-tracker", "scripts", "run-issue-setup.sh")),
  "--step", "repair", "--repo", "o/r", "--root", P.fwd(dir), "--no-push"], { encoding: "utf8", env: env(extra), timeout: 150000 });
function owner(dir, num) {
  const r = cp.spawnSync("bash", ["-c", '"$0" "$@"', P.fwd(path.join(P.ROOT, "bin", "pm-state")), "owner", "--issue", `#${num}`], { cwd: dir, encoding: "utf8", env: env(), timeout: 60000 });
  try { return JSON.parse(String(r.stdout).trim()); } catch (_) { return { raw: brief(r) }; }
}
const holder = (id, name, nums) => { const s = P.uuid(0x31355000 + (++n)); P.seedPm(s, P.pm({ id, name, issues: nums.map((number) => ({ number, repo: "o/r" })) })); return s; };

caseBegin("migrate-hub-repair-path", "bin/lib/migrate-needs.js");
test("M1 a tracker-done board with the three fields and no pm: migrate-tracker is not NEEDED, owner answers from the PM state", () => {
  const dir = repo();
  setBoard(THREE);
  G.setMap({ "o/r#9301": {} });
  const s = holder("pm-mpathaaaa", "PM-m1", [9301]);
  assert.ok(!needed(dir).includes("migrate-tracker"), "a board without pm made migrate-tracker NEEDED");
  assert.deepStrictEqual(owner(dir, 9301), { id: "pm-mpathaaaa", name: "PM-m1", session_id: s });
});
test("M1b a missing field: migrate-tracker is NEEDED, the repair step prepares it without any pm field, then it is not NEEDED", () => {
  const dir = repo();
  setBoard(NO_SESSION_ID);
  G.setMap({ "o/r#9305": {} });
  holder("pm-mpathbbbb", "PM-m1b", [9305]);
  assert.ok(needed(dir).includes("migrate-tracker"), "a board missing session-id did not make migrate-tracker NEEDED");
  const r = repair(dir);
  assert.strictEqual(r.status, 0, brief(r));
  assert.ok(boardNames().includes("session-id"), `the board was not prepared: ${boardNames()}`);
  assert.ok(!boardNames().includes("pm"), `the preparation created the retired pm field: ${boardNames()}`);
  assert.ok(!(item(9305) in G.pmStore()), `a pm value was written: ${JSON.stringify(G.pmStore())}`);
  assert.ok(!needed(dir).includes("migrate-tracker"), "migrate-tracker is still listed after the repair");
});
test("M2 the migrate-tracker skill runs the repair step for a tracker-done repo", () => {
  const driver = fs.readFileSync(path.join(P.ROOT, "skills", "migrate-tracker", "scripts", "migrate-tracker-driver.js"), "utf8");
  assert.match(driver, /setup\(s, "repair"\)/, "the driver of migrate-tracker never prints run-issue-setup.sh --step repair");
});
test("M3 a pm field still on the board (no keep recorded): migrate-tracker is NEEDED for the hub", () => {
  const dir = repo();
  setBoard(WITH_PM);
  G.setMap({ "o/r#9302": {} });
  holder("pm-mpathcccc", "PM-m3", [9302]);
  assert.ok(needed(dir).includes("migrate-tracker"), "a board with the retired pm field did not make migrate-tracker NEEDED");
});
test("M4 the repair step on a board with only the retired pm field touches no field and writes no value", () => {
  const dir = repo();
  setBoard(WITH_PM);
  G.setMap({ "o/r#9303": {} });
  const s = holder("pm-mpathdddd", "PM-m4", [9303]);
  const before = G.queries().length;
  const r = repair(dir);
  assert.strictEqual(r.status, 0, brief(r));
  assert.deepStrictEqual(fieldWrites(G.queries().slice(before)), [], "the repair step changed the board");
  assert.ok(boardNames().includes("pm"), "the repair step deleted the pm field (delete-deprecated.js owns that)");
  assert.ok(!(item(9303) in G.pmStore()), `a pm value was written: ${JSON.stringify(G.pmStore())}`);
  assert.deepStrictEqual(owner(dir, 9303), { id: "pm-mpathdddd", name: "PM-m4", session_id: s });
});
test("M5 a missing field that cannot be created: the repair step fails", () => {
  const dir = repo();
  setBoard(NO_SESSION_ID);
  G.setMap({ "o/r#9304": {} });
  holder("pm-mpatheeee", "PM-m5", [9304]);
  const r = repair(dir, { PM_FAKE_GH_BOARD_FAIL: "create" });
  assert.notStrictEqual(r.status, 0, brief(r));
  assert.doesNotMatch(r.stderr, /unknown --step/, brief(r));
  assert.ok(!(item(9304) in G.pmStore()), "a pm value was written");
});
caseEnd();

caseBegin("expected-fields-drive-preparation", "bin/lib/tracker-fields/expected.js");
// prepare(root) -> the field names ensure_project_ready (from root's tree) leaves on an empty board.
function prepare(root) {
  setBoard([]);
  const script = P.fwd(path.join(root, "bin", "github-issues", "lib", "ensure-project-ready.sh"));
  const r = cp.spawnSync("bash", ["-c", '. "$0" && ensure_project_ready o/r', script], { encoding: "utf8", env: env({ AGENTS_MAIN_ROOT: P.fwd(root) }), timeout: 120000 });
  assert.strictEqual(r.status, 0, brief(r));
  return boardNames();
}
test("F3 an empty board is prepared with exactly the fields EXPECTED_FIELDS names, and no pm", () => {
  const table = P.load("bin/lib/tracker-fields/expected.js").EXPECTED_FIELDS;
  assert.ok(Array.isArray(table), "EXPECTED_FIELDS is not an array");
  const names = prepare(P.ROOT);
  assert.deepStrictEqual(names.slice().sort(), table.map((f) => f.name).sort());
  assert.ok(!names.includes("pm"), `the preparation created the retired pm field: ${names}`);
});
test("F4 renaming Content Date in a copy of EXPECTED_FIELDS renames the field the copy's preparation creates", () => {
  const mirror = path.join(tmp, "mirror");
  for (const d of ["bin", path.join("hooks", "lib")]) fs.cpSync(path.join(P.ROOT, d), path.join(mirror, d), { recursive: true });
  const file = path.join(mirror, "bin", "lib", "tracker-fields", "expected.js");
  assert.ok(fs.existsSync(file), "bin/lib/tracker-fields/expected.js does not exist");
  const src = fs.readFileSync(file, "utf8");
  const swapped = src.replace(/(["'])Content Date\1/g, '"Content Date Swapped"');
  assert.notStrictEqual(swapped, src, "expected.js does not spell the Content Date field name");
  fs.writeFileSync(file, swapped);
  const names = prepare(mirror);
  assert.ok(names.includes("Content Date Swapped") && !names.includes("Content Date"), `the preparation ignored the table: ${names}`);
});
caseEnd();

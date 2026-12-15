"use strict";
// Hook cases of tests/hooks/feature-2240-user-instructions.js: session-start / post-compact / lang-inject /
// subagent-start from the temp checkout, and the #2240 Change 1 PLAN_LANG re-injection. No case markers.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");

function injectedAtStartAndCompact(F) {
  const { check, eq, setFile, run, ev, show, count, HEADER, UI_BODY } = F;
  test("injected-at-session-start-and-post-compact", F.verdict(() => {
    setFile(UI_BODY + "\n");
    let ss = "";
    check("H1: SessionStart context carries the user instructions under the header", () => { ss = run("session-start.js", ev("ui-ss", "SessionStart")); eq([ss.includes(HEADER), ss.includes(UI_BODY)], [true, true], `[header, body] in ${show(ss.slice(-400))}`); });
    check("H1: control — the CONV_LANG line is still in SessionStart context", () => eq(ss.includes("Respond to the user in japanese."), true, "CONV_LANG present"));
    let pc = "";
    check("H2: PostCompact context carries the user instructions under the header", () => { pc = run("post-compact.js", ev("ui-ss", "PostCompact")); eq([pc.includes(HEADER), pc.includes(UI_BODY)], [true, true], `[header, body] in ${show(pc.slice(-400))}`); });
    check("H3: the instructions appear exactly once per context", () => eq([count(ss, UI_BODY), count(pc, UI_BODY)], [1, 1], "[session-start, post-compact]"));
    setFile(null);
    check("H4: file absent -> SessionStart context has no header", () => eq(run("session-start.js", ev("ui-ss2", "SessionStart")).includes(HEADER), false, "header present"));
    check("H4: file absent -> PostCompact context has no header", () => eq(run("post-compact.js", ev("ui-ss2", "PostCompact")).includes(HEADER), false, "header present"));
  }));
}

function notPerTurnOrSubagents(F) {
  const { check, eq, setFile, run, ev, UI_BODY } = F;
  test("not-injected-per-turn-or-into-subagents", F.verdict(() => {
    setFile(UI_BODY + "\n");
    let up = "";
    check("X1: UserPromptSubmit (lang-inject) never carries the user instructions", () => { up = run("lang-inject.js", ev("ui-x", "UserPromptSubmit")); eq(up.includes(UI_BODY), false, "body present"); });
    check("X1: control — lang-inject still injected CONV_LANG", () => eq(up.includes("Respond to the user in japanese."), true, "CONV_LANG present"));
    let sa = "";
    check("X2: SubagentStart never carries the user instructions", () => { sa = run("subagent-start.js", ev("ui-x", "SubagentStart")); eq(sa.includes(UI_BODY), false, "body present"); });
    check("X2: control — subagent-start still injected CONV_LANG", () => eq(sa.includes("Respond to the user in japanese."), true, "CONV_LANG present"));
    setFile(null);
  }));
}

// #2240 Change 1: after compaction PLAN_LANG is re-injected right after the CONV_LANG line while a
// planning step is open, never once planning is over; an unreadable state fails open.
function planLangWhilePlanning(F) {
  const { check, eq, seed, compact, planLines, show } = F;
  test("plan-lang-reinjected-while-planning", F.verdict(() => {
    seed("pcpl-planning");
    const lines = compact("pcpl-planning", { CONV_LANG: "japanese", PLAN_LANG: "japanese" });
    check("P1: planning steps open + PLAN_LANG=japanese -> exactly one PLAN_LANG line", () => eq(planLines(lines, "japanese").length, 1, `PLAN_LANG lines in ${show(lines)}`));
    check("P2: the PLAN_LANG line comes right after the CONV_LANG line", () => {
      const ci = lines.findIndex((x) => x.startsWith(F.CONV_HEAD("japanese")));
      const pi = lines.findIndex((x) => x.startsWith(F.PLAN_HEAD("japanese")));
      eq([ci >= 0, pi === ci + 1], [true, true], `[conv present, plan right after] conv=${ci} plan=${pi}`);
    });
    seed("pcpl-detail", { clarify_intent: "skipped", outline: "skipped", detail: "in_progress" });
    check("P3: only detail still open -> PLAN_LANG line present", () => eq(planLines(compact("pcpl-detail", { PLAN_LANG: "japanese" }), "japanese").length, 1, "PLAN_LANG lines"));
    check("P4: PLAN_LANG=english during planning is a real directive (english is valid for plans)", () => eq(planLines(compact("pcpl-planning", { PLAN_LANG: "english" }), "english").length, 1, "PLAN_LANG lines"));
  }));
}

function planLangAbsent(F) {
  const { check, eq, seed, compact, planLines } = F;
  test("plan-lang-absent-outside-planning-or-noop", F.verdict(() => {
    seed("pcpl-done", F.DONE);
    const lines = compact("pcpl-done", { CONV_LANG: "japanese", PLAN_LANG: "japanese" });
    check("A1: every planning step resolved -> no PLAN_LANG line", () => eq(planLines(lines, "japanese"), [], "PLAN_LANG lines"));
    check("A1: control — the CONV_LANG line is still there", () => eq(lines.some((x) => x.startsWith(F.CONV_HEAD("japanese"))), true, "CONV_LANG present"));
    check("A2: planning but PLAN_LANG unset -> no plan-artifacts line", () => eq(compact("pcpl-planning", {}).filter((x) => x.startsWith("Write planning artifacts")), [], "lines"));
    check("A3: planning but PLAN_LANG=any -> no plan-artifacts line", () => eq(compact("pcpl-planning", { PLAN_LANG: "any" }).filter((x) => x.startsWith("Write planning artifacts")), [], "lines"));
    check("A4: no state file for the session -> no PLAN_LANG line", () => eq(planLines(compact("pcpl-no-state", { PLAN_LANG: "japanese" }), "japanese"), [], "PLAN_LANG lines"));
  }));
}

function unreadableStateFailsOpen(F) {
  const { check, eq, compact, planLines } = F;
  test("unreadable-state-fails-open", F.verdict(() => {
    const sid = "pcpl-corrupt";
    fs.mkdirSync(path.dirname(F.S.getStatePath(sid)), { recursive: true });
    fs.writeFileSync(F.S.getStatePath(sid), "{not json");
    let lines = null;
    check("F1: an unreadable state file -> post-compact still exits 0 with additionalContext", () => { lines = compact(sid, { CONV_LANG: "japanese", PLAN_LANG: "japanese" }); });
    check("F2: ... no PLAN_LANG line (isPlanning fails open to false)", () => eq(planLines(lines || [], "japanese"), [], "PLAN_LANG lines"));
    check("F3: ... the session-id and CONV_LANG lines survive", () => eq([(lines || []).some((x) => x.includes(sid)), (lines || []).some((x) => x.startsWith(F.CONV_HEAD("japanese")))], [true, true], "[sid line, conv line]"));
  }));
}

function commentOnlyNotInjected(F) {
  const { check, eq, setFile, run, ev, HEADER } = F;
  test("comment-only-file-not-injected-at-session-start", F.verdict(() => {
    setFile("<!--\nexplanatory text only\n-->\n");
    check("H5: comment-only file -> SessionStart exits 0 and its context has no header", () => { const ss = run("session-start.js", ev("ui-ss5", "SessionStart")); eq([ss.includes(HEADER), ss.includes("explanatory text only")], [false, false], "[header, comment text] present"); });
    setFile(null);
  }));
}

// #299: the transcript-append title mechanism (CLI, lib, session-start block, skill steps) is gone.
// Tokens are concatenated so these files never match them; bare "session-title" is not a token
// (tests/bin/feature-2631-clarify-owner-paths.sh carries an unrelated name containing it).
function titleMechanismRemoved(F) {
  const { check, eq, ROOT } = F;
  test("session-title-mechanism-removed", F.verdict(() => {
    const TOKENS = ["cc-" + "session-title", "lib/" + "session-title", "write" + "SetIssue", "write" + "AddPr", "write" + "MarkComplete", "CLAUDE_SESSION_" + "JSONL_PATH", "CI-" + "C1a", "CP-" + "2a", "SC-" + "6a", "_encode" + "Cwd", "_get" + "TranscriptBase"];
    const SELF = ["tests/hooks/feature-2240-user-instructions.js", "tests/hooks/feature-2240-user-instructions/hook-cases.js"];
    const excluded = (rel) => SELF.includes(rel) || rel.startsWith("docs/history/") || rel.split("/").includes("changelog") || path.posix.basename(rel) === "CHANGELOG.md";
    check("R1: the retired CLI bin/cc-session-title is gone", () => eq(fs.existsSync(path.join(ROOT, "bin", "cc-" + "session-title")), false, "exists"));
    check("R1: the retired lib hooks/lib/session-title.js is gone", () => eq(fs.existsSync(path.join(ROOT, "hooks", "lib", "session-" + "title.js")), false, "exists"));
    check("R2: no retired token in tracked files outside the history records", () => {
      const ls = spawnSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
      if (ls.status !== 0) return `git ls-files failed: ${ls.stderr}`;
      const tracked = ls.stdout.split("\0").filter(Boolean);
      if (!tracked.includes("hooks/lib/user-instructions.js")) return `git ls-files listed ${tracked.length} files, not the repo tree`;
      const hits = [];
      for (const rel of tracked.filter((r) => !excluded(r))) {
        let text;
        try { text = fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch (_) { continue; } // deleted in the worktree
        if (text.includes("\0")) continue;
        for (const tok of TOKENS) if (text.includes(tok)) hits.push(`${rel}: ${tok}`);
      }
      eq(hits, [], "hits");
    });
    check("R2: skills/workflow-init/SKILL.md has no A1b step", () => eq(fs.readFileSync(path.join(ROOT, "skills", "workflow-init", "SKILL.md"), "utf8").includes("A1" + "b"), false, "A1b present"));
  }));
}

// #3228 S8: a PM session gets the QCD-KPI block after the duties block from both hooks, and both hooks
// reset the reinject call count (#3280 resetCount / armOnce). The md is the real duties md.
function pmSessionQcdKpi(F) {
  const { check, eq, run, ev, show, ROOT } = F;
  test("pm-session-gets-qcd-kpi-block", F.verdict(() => {
    const P = require("../../lib/pm-state-fixture");
    const sid = P.uuid(0x32283001);
    P.seedPm(sid, P.pm({ id: "pm-uiqcd00001", name: "PM-ui", issues: [5301] }));
    const state = path.join(F.TMP, "agents-state-qcd");
    fs.mkdirSync(path.join(state, "logs"), { recursive: true });
    fs.writeFileSync(path.join(state, "logs", "qcd-kpi-ledger.jsonl"), JSON.stringify({ kpi_id: "Q6", kpi_set_version: 1, definition_hash: "h", method: "deterministic", status: "measured", reason: null, value: 200, components: {}, unit: "h", measured_at: new Date().toISOString(), baseline: 24, soft: { breached: false, terms: [], reference: false }, hard: { breached: true, terms: ["abs"], reference: false }, owner_pm: "pm-uiqcd00001", priority: 1, cadence: "daily" }) + "\n");
    const tr = path.join(F.TRANSCRIPTS, `${sid}.jsonl`);
    fs.writeFileSync(tr, "x".repeat(200 * 1024));
    const env = { AGENTS_STATE_DIR: state, PM_INSTRUCTIONS_MD_PATH: path.join(ROOT, "skills", "_shared", "pm-supervisor-duties.md") };
    const CS = require(path.join(ROOT, "hooks", "lib", "control-sidecar"));
    const car = () => CS.readSidecar(sid, "conv-lang-reinject.json") || {};
    const seedCar = (obj) => { const f = CS.sidecarPath(sid, "conv-lang-reinject.json"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); };
    for (const [hook, name] of [["session-start.js", "SessionStart"], ["post-compact.js", "PostCompact"]]) {
      let ctx = "";
      check(`Q1: ${name} gives the PM session the QCD-KPI block after the duties block`, () => {
        ctx = run(hook, ev(sid, name), env);
        const at = [ctx.indexOf("[pm-instructions role=pm "), ctx.indexOf("[qcd-kpi")];
        eq([at[0] >= 0, at[1] > at[0], /^Q6 HARD /m.test(ctx)], [true, true, true], `[duties, qcd after duties, Q6 line] in ${show(ctx.slice(-500))}`);
      });
      check(`Q2 (#3280): ${name} resets the reinject count to 0 and advances the epoch`, () => {
        seedCar({ count: 7, epoch: 3, calls: [{ id: "toolu_old" }] });
        run(hook, ev(sid, name), env);
        const c = car();
        eq([c.count, c.epoch, c.calls, c.baselineBytes], [0, 4, [], undefined], "[count, epoch, calls, baselineBytes]");
      });
    }
  }));
}

module.exports = { injectedAtStartAndCompact, notPerTurnOrSubagents, planLangWhilePlanning, planLangAbsent, unreadableStateFailsOpen, commentOnlyNotInjected, titleMechanismRemoved, pmSessionQcdKpi };

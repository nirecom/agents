"use strict";
// projectSkills cases of tests/tests/tl3-claude-helper.js (no case markers: the entry wraps each function).
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { core } = require("./fake-claude");

module.exports = ({ helper, calls, newCwd, ROOT }) => {
  const filesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);
  const installed = (cwd) => filesIn(path.join(cwd, ".claude", "skills"));
  const EXPECTED = ["resume-session", ...filesIn(path.join(ROOT, "skills", "resume-session"))
    .map((f) => path.join("resume-session", f))].sort();

  return {
    notByDefault() {
      test("without projectSkills the cwd gets no .claude", () => {
        const cwd = newCwd();
        helper().spawnSyncTl3(["-p", "hi"], { cwd });
        assert.deepStrictEqual([calls.length, fs.readdirSync(cwd)], [1, []]);
      });
    },

    installedIntoCwd() {
      test("both launchers copy the checkout's skill into opts.cwd and hand no projectSkills to spawn", async () => {
        const [a, b] = [newCwd(), newCwd()];
        helper().spawnSyncTl3(["-p", "hi"], { cwd: a, projectSkills: ["resume-session"] });
        const proc = helper().spawnTl3(["-p", "hi"], { cwd: b, projectSkills: ["resume-session"], stdio: "ignore" });
        await new Promise((res) => proc.on("close", res));
        assert.deepStrictEqual([installed(a), installed(b)], [EXPECTED, EXPECTED]);
        assert.deepStrictEqual(calls.map((c) => "projectSkills" in c.opts), [false, false]);
      });
    },

    keepsSettingSources() {
      test("projectSkills leaves the model, the setting sources and the caller's arguments unchanged", () => {
        helper().spawnSyncTl3(["-p", "hi"], { cwd: newCwd(), projectSkills: ["resume-session"] });
        assert.deepStrictEqual(core(calls[0].args), [["haiku"], ["project"], ["-p", "hi"]]);
      });
    },

    unknownThrows() {
      test("a missing skill, a path and a folder without SKILL.md throw, launch nothing and install nothing", () => {
        for (const name of ["no-such-skill-3113", "../skills/resume-session", "_shared"]) {
          const cwd = newCwd();
          for (const fn of ["spawnSyncTl3", "spawnTl3"]) {
            assert.throws(() => helper()[fn](["-p", "hi"], { cwd, projectSkills: [name] }), /skill/, `${fn} ${name}`);
          }
          assert.deepStrictEqual([calls.length, installed(cwd)], [0, []], name);
        }
      });
    },
  };
};

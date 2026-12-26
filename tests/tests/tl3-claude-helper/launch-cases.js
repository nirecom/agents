"use strict";
// Launch-policy cases (#3333 S3 / S4) of tests/tests/tl3-claude-helper.js (no case markers: the entry wraps each
// function). Assumed API: the sh options --tools / --skills / --claude-md / --mcp-config are the spawn options
// tools (string) / skills (true) / claudeMd (true) / mcpConfig (path), consumed like model and projectSkills.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { shape } = require("./fake-claude");

const FNS = ["spawnSyncTl3", "spawnTl3"];
const SID = "3333a0de-0000-4000-8000-000000000001";
const SID2 = "3333a0de-0000-4000-8000-000000000002";
const UUID =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ENTRY = "tests/tests/tl3-claude-helper.js";
const DRIVER = "tests/tests/tl3-claude-helper/launch-once.js";
const REFUSED = [["--fork-session"], ["-c"], ["--continue"], ["--resume"], ["--resume", "not-a-uuid"],
  ["--no-session-persistence"], ["--from-pr", "12"], ["--bg"], ["--cloud"], ["--teleport"],
  // The same flags with an attached value.
  ["--fork-session=true"], ["-c=true"], ["--continue=true"], ["--no-session-persistence=true"], ["--from-pr=1"],
  ["--bg=true"], ["--cloud=x"], ["--teleport=x"],
  // An id flag whose value is missing, empty or no uuid.
  ["--resume", "--verbose"], ["--resume", ""], ["--resume="], ["--resume=not-a-uuid"], [`--resume=${SID}-x`],
  ["-r"], ["-r", "--verbose"], ["-r", ""], ["-r", "not-a-uuid"],
  ["--session-id"], ["--session-id", "--verbose"], ["--session-id", ""], ["--session-id", "not-a-uuid"],
  ["--session-id="], ["--session-id=not-a-uuid"], [`--session-id=${SID}-x`],
  // -r with its value attached.
  [`-r${SID}`], ["-rnot-a-uuid"], [`-r=${SID}`], ["-r=not-a-uuid"],
  // Two id flags: resume together with a session id, or one of them twice.
  ["--resume", SID, "--session-id", SID2], ["--session-id", SID, "--resume", SID], ["-r", SID, "--session-id", SID2],
  [`--resume=${SID}`, `--session-id=${SID2}`],
  ["--session-id", SID, "--session-id", SID2], ["--session-id", SID, `--session-id=${SID}`],
  ["--resume", SID, "--resume", SID2], [`--resume=${SID}`, "--resume", SID], ["-r", SID, "-r", SID2], ["-r", SID, "--resume", SID],
  ["--background"], ["--background=true"],
  // -c and -r bundled behind -p.
  ["-pc"], ["-ppc"], ["-pcfoo"], ["-pr", SID], [`-pr${SID}`]];
// [what the caller hands claude itself, what differs from the minimal set]
const CALLER_WINS = [
  [["--tools", "Read"], { tools: ["Read"], rest: ["-p", "hi"] }],
  [["--tools=Read"], { tools: [], rest: ["-p", "hi", "--tools=Read"] }],
  [["--model", "sonnet"], { model: ["sonnet"], rest: ["-p", "hi"] }],
  [["--model=sonnet"], { model: [], rest: ["-p", "hi", "--model=sonnet"] }]];
const GIVEN_TWICE = [["tools", "Read", ["--tools", "Bash"]], ["tools", "Read", ["--tools=Bash"]],
  ["mcpConfig", "a.json", ["--mcp-config", "b.json"]], ["mcpConfig", "a.json", ["--mcp-config=b.json"]],
  ["claudeMd", true, ["--settings", "{}"]], ["claudeMd", true, ["--settings={}"]]];
// [the caller's id arguments, the one id flag claude must see]
const ID_FORMS = [[["-r", SID], "--resume"], [[`--resume=${SID}`], "--resume"], [[`--session-id=${SID}`], "--session-id"]];

// idFlags(argv) — every id flag with its value as [long name, value]; the spelling handed on is not a contract.
function idFlags(argv) {
  return argv.flatMap((a, i) => {
    const m = /^(-r|--resume|--session-id)(?:=(.*))?$/.exec(a);
    return m ? [[m[1] === "-r" ? "--resume" : m[1], m[2] === undefined ? argv[i + 1] : m[2]]] : [];
  });
}

// The settings --claude-md hands claude: nothing but the real home's .claude is excluded.
const homeExcluded = () => ({ claudeMdExcludes: [`${os.userInfo().homedir.replace(/\\/g, "/")}/.claude/**`] });

// splitSettings(argv) — [every --settings value, parsed; the other arguments in order].
function splitSettings(argv) {
  const at = argv.flatMap((a, i) => (a === "--settings" ? [i] : []));
  return [at.map((i) => JSON.parse(argv[i + 1])), argv.filter((_, i) => !at.includes(i) && !at.includes(i - 1))];
}

// `launch` is defined in the entry, so both the running entry and the calling file are ENTRY.
module.exports = ({ helper, launch, calls, readRec, newCwd, HELPER, TMP, ROOT, FAKE, LEDGER }) => {
  // run — one finished launch: {shape of argv, what the fake recorded, the options spawn got}.
  async function run(fn, args, opts) {
    const at = calls.length;
    const r = launch(fn, args, { stdio: "ignore", ...opts });
    if (fn === "spawnTl3") await new Promise((res) => r.on("close", res));
    const { ids, ...rest } = shape(calls[at].args);
    return { ids, shape: rest, rec: readRec(), opts: calls[at].opts };
  }
  const rows = (text) => text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const minimal = (over) => ({ model: ["haiku"], sources: ["project"], tools: [""], mcp: [], strict: 1, noSlash: 1, rest: ["-p", "hi"], ...over });

  function driver(fn, extra) {
    const env = { ...process.env, TL3_FAKE_JS: FAKE, ...extra };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    const r = cp.spawnSync(process.execPath, [path.join(ROOT, DRIVER), fn], { cwd: newCwd(), env, encoding: "utf8", timeout: 30000 });
    return { rc: r.status, err: r.stderr || "", launched: fs.existsSync(process.env.TL3_FAKE_REC) };
  }

  return {
    minimalDefault() {
      for (const fn of FNS) {
        test(`${fn}: by default no tool, no MCP server, no skill, project settings only and no CLAUDE.md`, async () => {
          const r = await run(fn, ["-p", "hi"], {});
          assert.deepStrictEqual(r.shape, minimal());
          assert.strictEqual(r.rec.disableMds, "1");
        });
      }
      test("the caller's own claude arguments stay in order behind the minimal set", async () => {
        const args = ["-p", "hi", "--agent", "a", "--system-prompt", "s", "--max-turns", "1", "--output-format", "json", "--settings", "{}"];
        const r = await run("spawnSyncTl3", args, {});
        assert.deepStrictEqual(r.shape, minimal({ rest: args }));
      });
    },

    options() {
      const mcp = path.join(TMP, "mcp.json");
      const TABLE = [
        // [option, value, what differs from the minimal set, CLAUDE_CODE_DISABLE_CLAUDE_MDS, .claude in the cwd]
        ["tools", "Read,Bash", { tools: ["Read,Bash"] }, "1", false],
        ["projectSkills", ["resume-session"], { noSlash: 0 }, "1", true],
        ["skills", true, { noSlash: 0 }, "1", false],
        ["claudeMd", true, {}, "", false],
        ["mcpConfig", mcp, { mcp: [mcp] }, "1", false],
      ];
      for (const fn of FNS) {
        for (const [name, value, over, mds, copied] of TABLE) {
          test(`${fn}: ${name} adds only its own part and never reaches spawn`, async () => {
            const cwd = newCwd();
            const r = await run(fn, ["-p", "hi"], { cwd, [name]: value });
            const [settings, rest] = splitSettings(r.shape.rest);
            assert.deepStrictEqual({ ...r.shape, rest }, minimal(over));
            assert.deepStrictEqual(settings, name === "claudeMd" ? [homeExcluded()] : []);
            assert.deepStrictEqual([r.rec.disableMds, fs.existsSync(path.join(cwd, ".claude")), name in r.opts], [mds, copied, false]);
          });
        }
      }
    },

    // Built only, not launched: the arguments are the whole contract here.
    excludedHome() {
      test("claudeMd excludes the account's home when HOME and USERPROFILE point elsewhere", () => {
        const swapped = newCwd();
        const saved = ["HOME", "USERPROFILE"].map((k) => [k, process.env[k]]);
        let argv;
        try {
          for (const [k] of saved) process.env[k] = swapped;
          argv = helper().tl3Argv(["-p", "hi"], { model: "haiku", claudeMd: true });
        } finally {
          for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
        assert.deepStrictEqual(splitSettings(argv)[0], [homeExcluded()]);
      });
    },

    callerFlags() {
      for (const fn of FNS) {
        for (const [args, over] of CALLER_WINS) {
          test(`${fn}: the caller's ${args.join(" ")} replaces the default instead of joining it`, async () => {
            const r = await run(fn, ["-p", "hi", ...args], {});
            assert.deepStrictEqual(r.shape, minimal(over));
          });
        }
        for (const [name, value, args] of GIVEN_TWICE) {
          test(`${fn}: option ${name} together with ${args.join(" ")} throws, launches nothing and records nothing`, async () => {
            let thrown = null;
            try { await run(fn, ["-p", "hi", ...args], { [name]: value }); } catch (e) { thrown = e; }
            assert.deepStrictEqual([calls.length, fs.existsSync(LEDGER)], [0, false]);
            const flag = args[0].split("=")[0];
            assert.ok(thrown && thrown.message.includes(flag), `refusal names ${flag}: ${thrown}`);
          });
        }
      }
    },

    // tl3_claude always sets the model option, so it cannot be refused like the options of GIVEN_TWICE.
    callerModel() {
      for (const fn of FNS) {
        for (const [args, over] of CALLER_WINS.filter(([a]) => a[0].startsWith("--model"))) {
          test(`${fn}: the caller's ${args.join(" ")} wins over the model option and is the only --model`, async () => {
            const r = await run(fn, ["-p", "hi", ...args], { model: "opus" });
            assert.deepStrictEqual(r.shape, minimal(over));
          });
        }
      }
    },

    inheritedDisableMds() {
      for (const fn of FNS) {
        test(`${fn}: claudeMd drops an inherited CLAUDE_CODE_DISABLE_CLAUDE_MDS`, async () => {
          process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
          let r;
          try {
            r = await run(fn, ["-p", "hi"], { claudeMd: true });
          } finally {
            delete process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS;
          }
          assert.deepStrictEqual([r.rec.disableMds, "CLAUDE_CODE_DISABLE_CLAUDE_MDS" in r.opts.env], ["", false]);
        });
      }
    },

    // The one launch without the redirect: PATH is an empty directory, so no claude can start.
    missingClaude() {
      test("spawnSyncTl3 returns the ENOENT of a claude that is not on PATH", () => {
        const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"));
        env.PATH = newCwd();
        const code = `const r = require(${JSON.stringify(HELPER)}).spawnSyncTl3(["-p", "hi"], { stdio: "ignore" });
process.stdout.write(JSON.stringify([r.error && r.error.code, r.status]));`;
        const r = cp.spawnSync(process.execPath, ["-e", code], { cwd: newCwd(), env, encoding: "utf8", timeout: 30000 });
        assert.deepStrictEqual([r.status, r.stdout], [0, '["ENOENT",null]'], r.stderr);
      });
    },

    sessionId() {
      for (const fn of FNS) {
        test(`${fn}: a given --session-id is passed once and recorded`, async () => {
          const r = await run(fn, ["-p", "hi", "--session-id", SID], {});
          assert.deepStrictEqual([r.ids, rows(r.rec.ledger).map((x) => x.session_id)], [[SID], [SID]]);
        });
        test(`${fn}: --resume <uuid> gets no --session-id and its id is recorded`, async () => {
          const r = await run(fn, ["-p", "hi", "--resume", SID], {});
          assert.deepStrictEqual([r.ids, r.shape.rest], [[], ["-p", "hi", "--resume", SID]]);
          assert.deepStrictEqual(rows(r.rec.ledger).map((x) => x.session_id), [SID]);
        });
        for (const [args, flag] of ID_FORMS) {
          test(`${fn}: ${args.join(" ")} is recorded and gets no second id flag`, async () => {
            const r = await run(fn, ["-p", "hi", ...args], {});
            assert.deepStrictEqual(idFlags(r.rec.argv), [[flag, SID]]);
            assert.deepStrictEqual(rows(r.rec.ledger).map((x) => x.session_id), [SID]);
          });
        }
        test(`${fn}: without an id each launch gets a new uuid, the one that is recorded`, async () => {
          const [a, b] = [await run(fn, ["-p", "hi"], {}), await run(fn, ["-p", "hi"], {})];
          assert.deepStrictEqual([a.ids.length, b.ids.length], [1, 1]);
          assert.match(a.ids[0], UUID);
          assert.notStrictEqual(a.ids[0], b.ids[0]);
          assert.deepStrictEqual(rows(b.rec.ledger).map((x) => x.session_id), [a.ids[0], b.ids[0]]);
        });
      }
    },

    ledgerBeforeLaunch() {
      for (const fn of FNS) {
        test(`${fn}: claude starts with its ledger row already written, naming this test`, async () => {
          const r = await run(fn, ["-p", "hi", "--session-id", SID], {});
          const got = rows(r.rec.ledger);
          assert.strictEqual(got.length, 1);
          const { at, ...rest } = got[0];
          assert.deepStrictEqual(rest, { session_id: SID, test: ENTRY });
          assert.strictEqual(new Date(at).toISOString(), at);
        });
      }
    },

    refused() {
      for (const fn of FNS) {
        for (const flags of REFUSED) {
          const name = flags[0].replace(/^-p+/, "-").match(/^(--[^=]+|-.)/)[0];
          test(`${fn}: ${flags.map((f) => f || '""').join(" ")} throws, launches nothing and records nothing`, async () => {
            let thrown = null;
            try { await run(fn, ["-p", "hi", ...flags], {}); } catch (e) { thrown = e; }
            assert.deepStrictEqual([calls.length, fs.existsSync(LEDGER)], [0, false]);
            assert.ok(thrown && thrown.message.includes(name), `refusal names ${name}: ${thrown}`);
          });
        }
      }
    },

    ledgerUnwritable() {
      for (const fn of FNS) {
        test(`${fn}: with an unwritable ledger claude never starts and stderr names TL3_LAUNCH_LEDGER`, () => {
          const blocker = path.join(TMP, "blocker");
          fs.writeFileSync(blocker, "a file, not a directory\n");
          const r = driver(fn, { TL3_LAUNCH_LEDGER: path.join(blocker, "launches.jsonl") });
          assert.strictEqual(r.launched, false, "claude started");
          assert.notStrictEqual(r.rc, 0);
          assert.match(r.err, /TL3_LAUNCH_LEDGER/);
        });
      }
    },

    ledgerDefaultPlace() {
      // The preload makes os.userInfo() answer a temp directory, so the real home is never written.
      const preload = path.join(TMP, "account-home.js");
      fs.writeFileSync(preload, `const os = require("os");
const real = os.userInfo;
os.userInfo = (...a) => ({ ...real(...a), homedir: process.env.TL3_ACCOUNT_HOME });
`);
      for (const fn of FNS) {
        test(`${fn}: the default ledger stays in the account's home when HOME and USERPROFILE point elsewhere`, () => {
          const [account, swapped] = [newCwd(), newCwd()];
          const r = driver(fn, { TL3_LAUNCH_LEDGER: undefined, TL3_ACCOUNT_HOME: account, HOME: swapped, USERPROFILE: swapped,
            NODE_OPTIONS: `--require ${preload.replace(/\\/g, "/")}` });
          assert.deepStrictEqual([r.rc, r.launched], [0, true], r.err);
          const file = path.join(account, ".agents", "tl3-launch-ledger", "launches.jsonl");
          assert.ok(fs.existsSync(file), "no ledger in the account's home");
          assert.deepStrictEqual(rows(fs.readFileSync(file, "utf8")).map((x) => x.test), [DRIVER]);
          assert.strictEqual(fs.existsSync(path.join(swapped, ".agents")), false, "a ledger followed HOME");
        });
      }
    },
  };
};

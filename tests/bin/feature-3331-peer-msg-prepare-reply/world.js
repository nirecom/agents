"use strict";
// Fixture surface of tests/bin/feature-3331-peer-msg-prepare-reply.js (#3331). No case markers.
// Reuses the find-peer world (#3056: isolated state, sessions dir, pinned stage policy) and the scripted gh (#2940).
// The caller runs isolate() first. A printed command is always run or split by bash, so its quoting stays free.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const W = require("../feature-3056-peer-address/world");
const { parseKv } = require("../feature-2668-find-peer/fixtures");
const { makeStubGh } = require("../../lib/gh-scripted-stub");

const fwd = (p) => p.replace(/\\/g, "/");
const POLICY_PRELOAD = fwd(path.join(__dirname, "..", "feature-3056-peer-address", "policy-preload.js"));
const PROBE = W.load("hooks/lib/peer-address/probe.js");
const INDEX = W.load("hooks/lib/peer-address/address-index.js");
const C = W.load("bin/peer-msg.d/common.js");

const MSG = W.uuid("a0a03331");
const REPO = "example-owner/example-repo";
// The `from` of a real cross-session message on Windows: the backslashes must survive every printed command.
const FROM = `uds:\\\\.\\pipe\\LOCAL\\cc-msg-${"0".repeat(32)}`;
const SUFFIX_ROW = { name: `#5 Work sid-${W.TARGET.slice(0, 8)}`, ref: "a1a1a1" };
const SUFFIX_DEST = `${SUFFIX_ROW.name} [${SUFFIX_ROW.ref}]`;
const OTHER_ROW = { name: "#7 Other sid-9f8e7d6c", ref: "b2b2b2" };
const SAME_ROWS = [{ name: "#9 Same", ref: "c3c3c3" }, { name: "#9 Same", ref: "d4d4d4" }];
const STAGE0_DEST = "uds:/tmp/claude-3331.sock";

const issueJson = (n, over) => Object.assign({
  number: n, title: `fixture title ${n}`, state: "OPEN", body: `fixture body ${n}`,
  comments: [{ author: { login: "example-user" }, createdAt: "2026-12-01T00:00:00Z", body: `fixture comment ${n}` }],
}, over);

const TIMINGS = Object.values(C.REVIEW_TIMING);
// readAsReply(text, timing): what the workflow session makes of a reply to its request of that timing.
const readAsReply = (text, timing) => C.PM.classifyReply(text, { msgId: MSG, expectSession: W.CALLER, selfSession: W.TARGET, expectHeading: C.headingOf(timing) }).reason;

function make() {
  const world = W.makeWorld();
  const gh = makeStubGh(path.join(world.tmp, "gh"));
  const sessionsDir = path.join(world.tmp, "claude-config", "sessions");
  const listDir = path.join(world.tmp, "dir with spaces");
  const agentsFile = path.join(listDir, "agents list.txt");
  fs.mkdirSync(listDir, { recursive: true });

  const setList = (rows) => fs.writeFileSync(agentsFile, W.listingText(rows));
  // setIssues({N: issue JSON | null}): null, and any issue not named, makes gh fail.
  const setIssues = (map) => gh.setSpec({
    rules: Object.entries(map).filter(([, v]) => v).map(([n, v]) => ({ match: `^issue view (.* )?${n}( |$)`, stdout: v })),
    fallback: { stderr: "gh stub: no answer", exit: 1 },
  });
  // The sessions entry that makes the two "#9 Same" rows a tie only a probe can settle.
  function setTie() {
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.writeFileSync(path.join(sessionsDir, "0.json"), JSON.stringify({ sessionId: W.TARGET, name: "#9 Same", updatedAt: W.NOW }));
    setList(SAME_ROWS);
  }
  const setStage0 = () => world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: STAGE0_DEST, at: W.iso(W.NOW) });
  const supersede = (bySid) => { setStage0(); assert.ok(INDEX.writeIndex({ address: STAGE0_DEST, sid: bySid, now: W.NOW + 1000 })); };
  // reset(): a sid- suffix row (find-peer stage 4), no record of any kind, issues 101 and 102 readable.
  function reset() {
    fs.rmSync(sessionsDir, { recursive: true, force: true });
    for (const d of [`${W.TARGET}.control`, `${W.CALLER}.control`, "peer-probe", "peer-address-index"]) fs.rmSync(path.join(world.stateDir(), d), { recursive: true, force: true });
    gh.resetCalls();
    setIssues({ 101: issueJson(101), 102: issueJson(102) });
    setList([OTHER_ROW, SUFFIX_ROW]);
  }

  // childEnv(o): o.noSelf removes the caller's session id; o.policy overrides the pinned stage policy.
  function childEnv(o = {}) {
    return world.F.childEnv({
      PATH: gh.env.PATH, F2940_GH_SPEC: gh.specFile, F2940_GH_LOG: gh.logFile,
      NODE_OPTIONS: `--require "${POLICY_PRELOAD}" ${gh.env.NODE_OPTIONS}`,
      PEER_ADDRESS_POLICY_FIXTURE: JSON.stringify(Object.assign({ STAGE0_ENABLED: true, PROBE_ENABLED: true }, o.policy)),
      AGENTS_MAIN_ROOT: fwd(W.ROOT), CLAUDE_CODE_SESSION_ID: o.noSelf ? null : W.CALLER,
    });
  }
  function spawn(cmd, args, o) {
    const r = cp.spawnSync(cmd, args, { cwd: world.F.neutral, env: childEnv(o), encoding: "utf8", timeout: 60000 });
    const res = { code: r.status, out: r.stdout || "", err: `${r.stderr || ""}${r.error ? String(r.error) : ""}`, kv: parseKv(r.stdout) };
    res.show = `exit ${res.code}\n${res.out}${res.err.slice(0, 600)}`;
    return res;
  }
  const peerMsg = (args, o) => spawn(process.execPath, [path.join(W.ROOT, "bin", "peer-msg"), ...args], o);
  const raw = (args, o) => peerMsg(["prepare-reply", ...args], o);
  // ackLines(timing) -> the lines the real `peer-msg ack` prints for the same message in the same environment.
  function ackLines(timing) {
    const r = peerMsg(["ack", "--msg-id", MSG, "--timing", timing]);
    assert.strictEqual(r.code, 0, r.show);
    return r.out.trimEnd().split(/\r?\n/);
  }
  const required = () => ["--msg-id", MSG, "--from-session", W.TARGET, "--agents-file", agentsFile];
  const run = (extra = [], o) => raw([...required(), "--from", FROM, ...extra], o);
  // A script file, not `bash -c`: on Windows the argv of an MSYS bash loses one backslash of a "\\" pair.
  const runPrinted = (command, o) => spawn("bash", [fwd(world.F.writeFile("printed.sh", `${command}\n`))], o);

  // flagsOf(command) -> the flags of a printed prepare-reply command, split by bash (a flag without a value is true).
  function flagsOf(command) {
    const r = runPrinted(`printf '%s\\0' ${command}`);
    const argv = r.out.split("\0").slice(0, -1);
    const at = argv.indexOf("prepare-reply");
    assert.ok(at > 0 && fwd(argv[at - 1]).endsWith("bin/peer-msg"), `not a prepare-reply command: ${command}`);
    const flags = {};
    for (let i = at + 1; i < argv.length; i++) {
      const bare = i + 1 >= argv.length || argv[i + 1].startsWith("--");
      flags[argv[i]] = bare ? true : argv[++i];
    }
    return flags;
  }
  // assertCarries(command, extra): the received flags are all there, and of --failed / --probe-wait just those in extra
  // (extra.from replaces the default --from; undefined means none).
  function assertCarries(command, extra) {
    assert.ok(command, "no command was printed");
    const f = flagsOf(command);
    const got = { msg: f["--msg-id"], session: f["--from-session"], file: path.resolve(String(f["--agents-file"])), from: f["--from"], only: f["--only"], failed: f["--failed"], probeWait: f["--probe-wait"] };
    const want = { msg: MSG, session: W.TARGET, file: path.resolve(agentsFile), from: FROM, only: "destination", failed: undefined, probeWait: undefined };
    assert.deepStrictEqual(got, Object.assign(want, extra), command);
  }
  // answerProbe(text): the probed session TARGET answers the probe it was sent.
  const answerProbe = (text) => assert.ok(PROBE.recordAnswer(text.slice(PROBE.MARK.length + 1), W.TARGET), `not a probe text: ${text}`);

  const removeList = () => fs.rmSync(agentsFile, { force: true });
  const breakList = () => fs.writeFileSync(agentsFile, "not a ListAgents dump\n");
  return { reset, setList, setIssues, setTie, setStage0, supersede, removeList, breakList, ackLines, raw, required, run, runPrinted, assertCarries, answerProbe, ghCalls: gh.calls, cleanup: world.cleanup };
}

module.exports = { make, issueJson, readAsReply, TIMINGS, MSG, REPO, FROM, SUFFIX_ROW, SUFFIX_DEST, OTHER_ROW, STAGE0_DEST, CALLER: W.CALLER, TARGET: W.TARGET, uuid: W.uuid };

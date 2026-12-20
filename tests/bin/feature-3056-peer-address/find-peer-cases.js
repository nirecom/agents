"use strict";
// S7 cases of tests/bin/feature-3056-peer-address.js: bin/find-peer over the resolver (DESTINATION_STAGE,
// NEXT_ON_SEND_FAILURE, PROBE_TO_<i> / PROBE_TEXT_<i> / NEXT, STOP_REASON / USER_NOTICE, --failed 0, --probe-wait),
// and the agents-list.js re-export of listing-parser.js. No case markers (the dispatcher holds them).
// Every case pins the stage policy (STAGE0_ENABLED / PROBE_ENABLED) through ./policy-preload.js, so no case depends on
// the values hooks/lib/peer-address/policy.js ships.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const W = require("./world");

const PROBE = W.load("hooks/lib/peer-address/probe.js");
const PRELOAD = path.join(__dirname, "policy-preload.js").replace(/\\/g, "/");
const SFX = `sid-${W.TARGET.slice(0, 8)}`;
const ROW_SUFFIX = { name: `#5 Work ${SFX}`, ref: "a1a1a1" };
const ROW_OTHER = { name: "#7 Other sid-9f8e7d6c", ref: "b2b2b2" };
const ALL_ON = { STAGE0_ENABLED: true, PROBE_ENABLED: true };

function make(world) {
  const sessionsDir = path.join(world.tmp, "claude-config", "sessions");
  function setSessions(list) {
    fs.rmSync(sessionsDir, { recursive: true, force: true });
    fs.mkdirSync(sessionsDir, { recursive: true });
    list.forEach((e, i) => fs.writeFileSync(path.join(sessionsDir, `${i}.json`), JSON.stringify(e)));
  }
  // fp(rows, extra, policy) -> runBin result of find-peer --session TARGET --agents-file <rows> [extra...], with the
  // stage policy pinned to policy (default: every stage on).
  function fp(rows, extra, policy, moreEnv) {
    const file = world.F.writeFile("agents.txt", W.listingText(rows));
    const env = Object.assign({ CLAUDE_CODE_SESSION_ID: W.CALLER, NODE_OPTIONS: `--require "${PRELOAD}"`, PEER_ADDRESS_POLICY_FIXTURE: JSON.stringify(policy || ALL_ON) }, moreEnv);
    const r = world.F.runBin("bin/find-peer", ["--session", W.TARGET, "--agents-file", file, ...(extra || [])], { env });
    return Object.assign(r, { file });
  }
  return { setSessions, fp };
}
const showR = (r) => `exit ${r.code}\n${r.out}${r.err.slice(0, 300)}`;

function destinations(world) {
  const m = make(world);
  test("S7 a sessions-entry match prints DESTINATION_STAGE=2 with the destination", () => {
    m.setSessions([{ sessionId: W.TARGET, name: "#5 Named", updatedAt: W.NOW }]);
    const r = m.fp([{ name: "#5 Named", ref: "f6f6f6" }, ROW_OTHER]);
    assert.strictEqual(r.code, 0, showR(r));
    assert.strictEqual(r.kv.DESTINATION, "#5 Named [f6f6f6]", showR(r));
    assert.strictEqual(r.kv.DESTINATION_STAGE, "2", showR(r));
  });
  test("S7 a suffix match prints DESTINATION_STAGE=4", () => {
    m.setSessions([]);
    const r = m.fp([ROW_OTHER, ROW_SUFFIX]);
    assert.strictEqual(r.code, 0, showR(r));
    assert.strictEqual(r.kv.DESTINATION_STAGE, "4", showR(r));
  });
  test("S7 STAGE0 off: an address record is skipped and the suffix decides stage 4", () => {
    m.setSessions([]);
    world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: "uds:/tmp/fp.sock", at: W.iso(W.NOW) });
    const r = m.fp([ROW_SUFFIX], [], { STAGE0_ENABLED: false, PROBE_ENABLED: true });
    fs.rmSync(world.controlFile(W.TARGET, "peer-address.json"), { force: true });
    assert.strictEqual(r.code, 0, showR(r));
    assert.strictEqual(r.kv.DESTINATION_STAGE, "4", showR(r));
    assert.strictEqual(r.kv.NEXT_ON_SEND_FAILURE, undefined, showR(r));
  });
  test("S7 STAGE0 on: an address record gives stage 0 and NEXT_ON_SEND_FAILURE re-runs with --failed 0", () => {
    m.setSessions([]);
    world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: "uds:/tmp/fp.sock", at: W.iso(W.NOW) });
    const r = m.fp([ROW_SUFFIX]);
    assert.strictEqual(r.code, 0, showR(r));
    assert.strictEqual(r.kv.DESTINATION, "uds:/tmp/fp.sock", showR(r));
    assert.strictEqual(r.kv.DESTINATION_STAGE, "0", showR(r));
    const next = r.kv.NEXT_ON_SEND_FAILURE || "";
    for (const part of ["bin/find-peer", `--session ${W.TARGET}`, "--agents-file", "--failed 0"]) assert.ok(next.includes(part), `${part} missing: ${showR(r)}`);
  });
  test("S7 NEXT_ON_SEND_FAILURE names this checkout's bin/find-peer, not AGENTS_MAIN_ROOT, and holds no $", () => {
    m.setSessions([]);
    const other = path.join(world.tmp, "other-agents-root");
    fs.mkdirSync(other, { recursive: true });
    world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: "uds:/tmp/fp.sock", at: W.iso(W.NOW) });
    const r = m.fp([ROW_SUFFIX], [], undefined, { AGENTS_MAIN_ROOT: other });
    fs.rmSync(world.controlFile(W.TARGET, "peer-address.json"), { force: true });
    assert.strictEqual(r.code, 0, showR(r));
    const next = r.kv.NEXT_ON_SEND_FAILURE || "";
    assert.ok(next.startsWith(`node "${W.ROOT.replace(/\\/g, "/")}/bin/find-peer"`), `not this checkout: ${next}`);
    assert.ok(!next.includes("$"), `a $ in the command: ${next}`);
    assert.ok(!next.includes(other.replace(/\\/g, "/")), `the other root leaked in: ${next}`);
  });
  test("S7 NEXT_ON_SEND_FAILURE holds the --agents-file value whole inside one pair of quotes, spaces included", () => {
    m.setSessions([]);
    world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: "uds:/tmp/fp.sock", at: W.iso(W.NOW) });
    const dir = path.join(world.tmp, "dir with spaces");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "agents list.txt");
    fs.writeFileSync(file, W.listingText([ROW_SUFFIX]));
    const env = { CLAUDE_CODE_SESSION_ID: W.CALLER, NODE_OPTIONS: `--require "${PRELOAD}"`, PEER_ADDRESS_POLICY_FIXTURE: JSON.stringify(ALL_ON) };
    const r = world.F.runBin("bin/find-peer", ["--session", W.TARGET, "--agents-file", file], { env });
    fs.rmSync(world.controlFile(W.TARGET, "peer-address.json"), { force: true });
    assert.strictEqual(r.code, 0, showR(r));
    const next = r.kv.NEXT_ON_SEND_FAILURE || "";
    const m1 = next.match(/--agents-file "([^"]*)"/);
    assert.ok(m1, `the value is not quoted: ${next}`);
    assert.strictEqual(path.resolve(m1[1]), path.resolve(file), `the quoted value is not the whole path: ${next}`);
    assert.ok(m1[1].includes("dir with spaces") && m1[1].includes("agents list.txt"), next);
    assert.ok(next.endsWith("--failed 0"), next);
  });
  test("S7 --failed 0 goes on past the address record", () => {
    m.setSessions([]);
    world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: "uds:/tmp/fp.sock", at: W.iso(W.NOW) });
    const r = m.fp([ROW_SUFFIX], ["--failed", "0"]);
    assert.strictEqual(r.code, 0, showR(r));
    assert.strictEqual(r.kv.DESTINATION_STAGE, "4", showR(r));
    assert.ok(r.kv.DESTINATION.includes(ROW_SUFFIX.ref), showR(r));
    fs.rmSync(world.controlFile(W.TARGET, "peer-address.json"), { force: true });
  });
  test("S7 nothing to go on prints STOP_REASON and USER_NOTICE, exits non-zero, and guesses no destination", () => {
    m.setSessions([]);
    const r = m.fp([ROW_OTHER]);
    assert.notStrictEqual(r.code, 0, showR(r));
    assert.ok(r.kv.STOP_REASON, showR(r));
    assert.ok(r.kv.USER_NOTICE, showR(r));
    assert.strictEqual(r.kv.DESTINATION, undefined, showR(r));
  });
}

function probes(world) {
  const m = make(world);
  const SAME = [{ name: "#9 Same", ref: "c3c3c3" }, { name: "#9 Same", ref: "d4d4d4" }];
  test("S7 PROBE off: same-name rows with no suffix stop with STOP_REASON and print no probe", () => {
    m.setSessions([{ sessionId: W.TARGET, name: "#9 Same", updatedAt: W.NOW }]);
    const r = m.fp(SAME, [], { STAGE0_ENABLED: true, PROBE_ENABLED: false });
    assert.notStrictEqual(r.code, 0, showR(r));
    assert.ok(r.kv.STOP_REASON, showR(r));
    assert.strictEqual(r.kv.PROBE_TO_0, undefined, showR(r));
    assert.strictEqual(r.kv.DESTINATION, undefined, showR(r));
  });
  test("S7 PROBE on: same-name rows print PROBE_TO_<i> / PROBE_TEXT_<i> / NEXT with exit 3; an answer then resolves under --probe-wait", () => {
    m.setSessions([{ sessionId: W.TARGET, name: "#9 Same", updatedAt: W.NOW }]);
    const r = m.fp(SAME);
    assert.strictEqual(r.code, 3, showR(r));
    const to = [r.kv.PROBE_TO_0, r.kv.PROBE_TO_1];
    assert.ok(to.every(Boolean) && to.some((d) => d.includes("c3c3c3")) && to.some((d) => d.includes("d4d4d4")), showR(r));
    assert.ok(r.kv.PROBE_TEXT_0 && r.kv.PROBE_TEXT_0.includes(PROBE.MARK), showR(r));
    assert.ok(/SendMessage/.test(r.kv.NEXT || "") && (r.kv.NEXT || "").includes("--probe-wait"), showR(r));
    const pending = world.readJson(world.controlFile(W.CALLER, "peer-probe-pending.json"));
    const nonce = W.nonces(pending).find((n) => r.kv.PROBE_TEXT_0.includes(n));
    assert.ok(nonce, `no pending nonce in PROBE_TEXT_0: ${JSON.stringify(pending)}`);
    world.writeJson(path.join(world.stateDir(), "peer-probe", `${nonce}.json`), { sid: W.TARGET, at: W.iso(Date.now()) });
    const again = m.fp(SAME, ["--probe-wait"]);
    assert.strictEqual(again.code, 0, showR(again));
    assert.strictEqual(again.kv.DESTINATION, r.kv.PROBE_TO_0, showR(again));
    assert.strictEqual(again.kv.DESTINATION_STAGE, "3", showR(again));
  });
}

function reexport() {
  const AL = W.load("bin/find-peer.d/agents-list.js");
  const LP = W.load("hooks/lib/peer-address/listing-parser.js");
  test("S7 agents-list.js re-exports parseAgentsList from listing-parser.js", () => {
    assert.strictEqual(typeof LP.parseAgentsList, "function");
    assert.strictEqual(AL.parseAgentsList, LP.parseAgentsList);
  });
  // [label, listing text, fields picked per entry, expected rows]
  const LISTINGS = [
    ["real ListAgents shape (own row first)", () => W.realAgentsListText([ROW_OTHER], { name: "#1 Self sid-00000000", ref: "000000" }), ["name", "ref"],
      [["#1 Self sid-00000000", "000000"], [ROW_OTHER.name, ROW_OTHER.ref]]],
    ["legacy fixture shape (ref, name, sessionId)", () => W.agentsListText([{ ref: "r1", name: "n1", sessionId: "s1" }]), ["ref", "name", "sessionId"],
      [["r1", "n1", "s1"]]],
  ];
  for (const [label, text, fields, want] of LISTINGS) {
    test(`S7 control: the ${label} still parses through agents-list.js`, () => {
      assert.deepStrictEqual(AL.parseAgentsList(text()).map((e) => fields.map((f) => e[f])), want);
    });
  }
}

// #3056 p3 R1-6: the address index written by real SessionStart hook runs makes find-peer stop a session whose address
// another sid recorded later: exit 6, STOP_REASON=superseded, SUPERSEDED_BY=<newer sid>, a USER_NOTICE naming both
// sids, and no DESTINATION.
function superseded(world) {
  const WC = require("./writer-cases");
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const used = [];
  function start(sid, source, sock) {
    used.push(sid);
    const r = WC.sessionStart(world, sid, source, { [WC.SOCKET]: sock });
    assert.strictEqual(r.code, 0, r.err);
  }
  function fpFor(sid, rows) {
    const file = world.F.writeFile("agents-r1.txt", W.listingText(rows || []));
    const env = { CLAUDE_CODE_SESSION_ID: W.CALLER, NODE_OPTIONS: `--require "${PRELOAD}"`, PEER_ADDRESS_POLICY_FIXTURE: JSON.stringify(ALL_ON) };
    return world.F.runBin("bin/find-peer", ["--session", sid, "--agents-file", file], { env });
  }
  const suffixRow = (sid) => ({ name: `#6 Old sid-${sid.slice(0, 8)}`, ref: "a6a6a6" });
  function cleanup() {
    fs.rmSync(path.join(world.stateDir(), "peer-address-index"), { recursive: true, force: true });
    for (const sid of used.splice(0)) fs.rmSync(path.join(world.stateDir(), `${sid}.control`), { recursive: true, force: true });
  }
  test("S7 R1 A (startup) then B (clear) on one socket: find-peer --session A stops superseded with SUPERSEDED_BY=B", async () => {
    const A = W.uuid("eeee0001");
    const B = W.uuid("eeee0002");
    try {
      start(A, "startup", "/tmp/claude-r1-same.sock");
      await wait(25);
      start(B, "clear", "/tmp/claude-r1-same.sock");
      const r = fpFor(A, [suffixRow(A), ROW_OTHER]);
      assert.strictEqual(r.code, 6, showR(r));
      assert.strictEqual(r.kv.STOP_REASON, "superseded", showR(r));
      assert.strictEqual(r.kv.SUPERSEDED_BY, B, showR(r));
      assert.strictEqual(r.kv.DESTINATION, undefined, `a destination for an ended session: ${showR(r)}`);
      const notice = r.kv.USER_NOTICE || "";
      assert.ok(notice.includes(A) && notice.includes(B), `USER_NOTICE names both sids: ${showR(r)}`);
    } finally { cleanup(); }
  });
  test("S7 R1 A -> B (clear) -> A (resume): A decides stage 0, B stops superseded with SUPERSEDED_BY=A", async () => {
    const A = W.uuid("eeee0003");
    const B = W.uuid("eeee0004");
    try {
      start(A, "startup", "/tmp/claude-r1-back.sock");
      await wait(25);
      start(B, "clear", "/tmp/claude-r1-back.sock");
      await wait(25);
      start(A, "resume", "/tmp/claude-r1-back.sock");
      const a = fpFor(A, [ROW_OTHER]);
      assert.strictEqual(a.code, 0, showR(a));
      assert.deepStrictEqual([a.kv.DESTINATION_STAGE, a.kv.DESTINATION], ["0", "uds:/tmp/claude-r1-back.sock"], showR(a));
      const b = fpFor(B, [ROW_OTHER]);
      assert.strictEqual(b.code, 6, showR(b));
      assert.strictEqual(b.kv.STOP_REASON, "superseded", showR(b));
      assert.strictEqual(b.kv.SUPERSEDED_BY, A, showR(b));
      assert.strictEqual(b.kv.DESTINATION, undefined, showR(b));
    } finally { cleanup(); }
  });
  // Control: passes before R1 too; it pins that only the same address supersedes.
  test("S7 R1 control: B on another socket leaves A at stage 0", async () => {
    const A = W.uuid("eeee0005");
    const B = W.uuid("eeee0006");
    try {
      start(A, "startup", "/tmp/claude-r1-a.sock");
      await wait(25);
      start(B, "clear", "/tmp/claude-r1-b.sock");
      const r = fpFor(A, [ROW_OTHER]);
      assert.strictEqual(r.code, 0, showR(r));
      assert.deepStrictEqual([r.kv.DESTINATION_STAGE, r.kv.DESTINATION, r.kv.SUPERSEDED_BY], ["0", "uds:/tmp/claude-r1-a.sock", undefined], showR(r));
    } finally { cleanup(); }
  });
}

// #3056 p3 R3a (c)(d)(e): find-peer over a dump cut off with the truncation line decides at stages 0, 1 and 4, stops a
// sessions-entry-only match with list-truncated (exit 6, no DESTINATION), and a whole dump still decides stage 2.
function truncated(world) {
  const m = make(world);
  const NAMED = { name: "#5 Named", ref: "f6f6f6" };
  const files = ["peer-address.json", "peer-epoch.json", "peer-ref.json"];
  const clear = () => { for (const f of files) fs.rmSync(world.controlFile(W.TARGET, f), { force: true }); };
  function fpCut(rows, policy) {
    const file = world.F.writeFile("agents-cut.txt", W.truncatedText(rows));
    const env = { CLAUDE_CODE_SESSION_ID: W.CALLER, NODE_OPTIONS: `--require "${PRELOAD}"`, PEER_ADDRESS_POLICY_FIXTURE: JSON.stringify(policy || ALL_ON) };
    return world.F.runBin("bin/find-peer", ["--session", W.TARGET, "--agents-file", file], { env });
  }
  const stageOf = (r, stage, ref) => {
    assert.strictEqual(r.code, 0, showR(r));
    assert.strictEqual(r.kv.DESTINATION_STAGE, stage, showR(r));
    assert.ok((r.kv.DESTINATION || "").includes(ref), showR(r));
  };
  test("R3a (c) find-peer on a cut-off dump: an address record decides stage 0", () => {
    m.setSessions([{ sessionId: W.TARGET, name: NAMED.name, updatedAt: W.NOW }]);
    world.writeJson(world.controlFile(W.TARGET, "peer-address.json"), { sid: W.TARGET, address: "uds:/tmp/cut.sock", at: W.iso(W.NOW) });
    try { stageOf(fpCut([NAMED]), "0", "uds:/tmp/cut.sock"); } finally { clear(); }
  });
  test("R3a (c) find-peer on a cut-off dump: a ledger newer than the epoch decides stage 1", () => {
    m.setSessions([{ sessionId: W.TARGET, name: NAMED.name, updatedAt: W.NOW }]);
    world.writeJson(world.controlFile(W.TARGET, "peer-epoch.json"), { at: W.iso(W.NOW - 60000), source: "startup" });
    world.writeJson(world.controlFile(W.TARGET, "peer-ref.json"), { ref: "e5e5e5", at: W.iso(W.NOW - 1000) });
    try { stageOf(fpCut([{ name: "my manual name", ref: "e5e5e5" }, NAMED]), "1", "e5e5e5"); } finally { clear(); }
  });
  test("R3a (c) find-peer on a cut-off dump: the sid- suffix decides stage 4", () => {
    m.setSessions([{ sessionId: W.TARGET, name: NAMED.name, updatedAt: W.NOW }]);
    stageOf(fpCut([NAMED, ROW_SUFFIX]), "4", ROW_SUFFIX.ref);
  });
  test("R3a (d) find-peer on a cut-off dump with a sessions-entry-only match: exit 6, list-truncated, a HINT, no DESTINATION", () => {
    m.setSessions([{ sessionId: W.TARGET, name: NAMED.name, updatedAt: W.NOW }]);
    const r = fpCut([NAMED, ROW_OTHER]);
    assert.strictEqual(r.code, 6, showR(r));
    assert.strictEqual(r.kv.STOP_REASON, "list-truncated", showR(r));
    assert.strictEqual(r.kv.DESTINATION, undefined, `a destination from a cut-off dump: ${showR(r)}`);
    assert.ok(r.kv.HINT && r.kv.USER_NOTICE, showR(r));
  });
  test("R3a (e) control: find-peer on the whole dump with the same rows decides stage 2", () => {
    m.setSessions([{ sessionId: W.TARGET, name: NAMED.name, updatedAt: W.NOW }]);
    const r = m.fp([NAMED, ROW_OTHER]);
    stageOf(r, "2", NAMED.ref);
  });
}

module.exports = { destinations, probes, reexport, superseded, truncated };

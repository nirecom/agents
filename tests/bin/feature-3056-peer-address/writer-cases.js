"use strict";
// S6 writer cases of tests/bin/feature-3056-peer-address.js: hooks/session-start-peer-address.js (address record +
// session epoch) and hooks/post-tool-use-peer-ref.js (ref ledger). No case markers (the dispatcher holds them).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const W = require("./world");

const SS = "hooks/session-start-peer-address.js";
const PT = "hooks/post-tool-use-peer-ref.js";
const SOCKET = "CLAUDE_CODE_MESSAGING_SOCKET";
const TOKEN = "CLAUDE_CODE_MESSAGING_TOKEN";

function sessionStart(world, sid, source, env) {
  return world.hook(SS, { session_id: sid, hook_event_name: "SessionStart", source, transcript_path: world.transcript, cwd: world.F.neutral }, Object.assign({ [SOCKET]: null, [TOKEN]: null }, env));
}
function postListAgents(world, sid, response) {
  return world.hook(PT, { session_id: sid, hook_event_name: "PostToolUse", tool_name: "ListAgents", tool_input: {}, tool_response: response, transcript_path: world.transcript, cwd: world.F.neutral }, {});
}

function addressRecord(world) {
  const sidA = W.uuid("aaaa0001");
  const sidB = W.uuid("aaaa0002");
  const sidC = W.uuid("aaaa0003");
  test("S6 the socket path without uds: is written with exactly one uds: prefix, with sid and at", () => {
    const r = sessionStart(world, sidA, "startup", { [SOCKET]: "/tmp/claude-x.sock" });
    const rec = world.readJson(world.controlFile(sidA, "peer-address.json"));
    assert.ok(rec, `no peer-address.json: ${r.err || r.out}`);
    assert.strictEqual(rec.address, "uds:/tmp/claude-x.sock");
    assert.strictEqual(rec.sid, sidA);
    assert.ok(Number.isFinite(W.toMs(rec.at)), JSON.stringify(rec));
  });
  test("S6 a socket value that already starts with uds: is not prefixed twice", () => {
    const r = sessionStart(world, sidB, "resume", { [SOCKET]: "uds:/tmp/claude-y.sock" });
    const rec = world.readJson(world.controlFile(sidB, "peer-address.json"));
    assert.ok(rec, `no peer-address.json: ${r.err || r.out}`);
    assert.strictEqual(rec.address, "uds:/tmp/claude-y.sock");
  });
  test("S6 the messaging token never reaches the record", () => {
    const secret = "tok-SECRET-3056-never-written";
    sessionStart(world, sidC, "startup", { [SOCKET]: "/tmp/claude-z.sock", [TOKEN]: secret });
    const p = world.controlFile(sidC, "peer-address.json");
    assert.ok(fs.existsSync(p), "no peer-address.json");
    assert.ok(!fs.readFileSync(p, "utf8").includes(secret), "the token was written");
  });
  test("S6 a second SessionStart of the same sid (startup, then resume) replaces the record with the latest address", () => {
    const sid = W.uuid("aaaa0005");
    const file = world.controlFile(sid, "peer-address.json");
    sessionStart(world, sid, "startup", { [SOCKET]: "/tmp/claude-first.sock" });
    const first = world.readJson(file);
    assert.strictEqual(first && first.address, "uds:/tmp/claude-first.sock", `fixture: the startup record: ${JSON.stringify(first)}`);
    const r = sessionStart(world, sid, "resume", { [SOCKET]: "/tmp/claude-second.sock" });
    const second = world.readJson(file);
    assert.ok(second, `no peer-address.json after resume: ${r.err || r.out}`);
    assert.strictEqual(second.address, "uds:/tmp/claude-second.sock");
    assert.strictEqual(second.sid, sid);
    assert.ok(W.toMs(second.at) >= W.toMs(first.at), `at went back: ${JSON.stringify([first, second])}`);
  });
  test("S6 no socket: no address record (control: the hook exits 0)", () => {
    const sid = W.uuid("aaaa0004");
    const r = sessionStart(world, sid, "startup", {});
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(!fs.existsSync(world.controlFile(sid, "peer-address.json")), "a record without a socket");
  });
}

function epoch(world) {
  test("S6 every SessionStart writes the session epoch, and a compact one moves it forward", async () => {
    const sid = W.uuid("bbbb0001");
    sessionStart(world, sid, "startup", { [SOCKET]: "/tmp/e.sock" });
    const e1 = world.readJson(world.controlFile(sid, "peer-epoch.json"));
    assert.ok(e1 && e1.source === "startup", `startup epoch: ${JSON.stringify(e1)}`);
    await new Promise((res) => setTimeout(res, 25));
    sessionStart(world, sid, "compact", {});
    const e2 = world.readJson(world.controlFile(sid, "peer-epoch.json"));
    assert.ok(e2 && e2.source === "compact", `compact epoch: ${JSON.stringify(e2)}`);
    assert.ok(W.toMs(e2.at) > W.toMs(e1.at), `epoch did not advance: ${JSON.stringify([e1, e2])}`);
  });
}

function ledger(world) {
  test("S6 a ListAgents result writes the own row's ref to peer-ref.json", () => {
    const sid = W.uuid("cccc0001");
    const text = W.realAgentsListText([{ name: "#7 Other sid-9f8e7d6c", ref: "b2b2b2" }], { name: "#3 Me sid-cccc0001", ref: "ab12cd" });
    const r = postListAgents(world, sid, text);
    const rec = world.readJson(world.controlFile(sid, "peer-ref.json"));
    assert.ok(rec, `no peer-ref.json: ${r.err || r.out}`);
    assert.strictEqual(rec.ref, "ab12cd");
    assert.ok(Number.isFinite(W.toMs(rec.at)), JSON.stringify(rec));
  });
  test("S6 an unreadable listing writes no ledger (control: the hook exits 0)", () => {
    const sid = W.uuid("cccc0002");
    const r = postListAgents(world, sid, "not a listing\n<<garbage>>");
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(!fs.existsSync(world.controlFile(sid, "peer-ref.json")), "a ledger from an unreadable listing");
  });
  // #3056 p3 R3a (b): a long dump ends in the truncation line; the own row on its first line still writes the ledger.
  test("R3a (b) a ListAgents result cut off with the truncation line writes the own row's ref to peer-ref.json", () => {
    const sid = W.uuid("cccc0003");
    const text = W.truncatedText([{ name: "#7 Other sid-9f8e7d6c", ref: "b2b2b2" }], { name: "#3 Me sid-cccc0003", ref: "cd34ef" });
    const r = postListAgents(world, sid, text);
    const rec = world.readJson(world.controlFile(sid, "peer-ref.json"));
    assert.ok(rec, `no peer-ref.json from a cut-off listing: ${r.err || r.out}`);
    assert.strictEqual(rec.ref, "cd34ef");
  });
}

// #3056 p3 R1-1: the address index <state root>/peer-address-index/<sha256(address)[0..32]>.json holds the latest
// {sid, address, at} recorded for an address, whatever the SessionStart source; no socket writes no index.
const AI = W.load("hooks/lib/peer-address/address-index.js");
const indexDir = (world) => path.join(world.stateDir(), "peer-address-index");
const indexFiles = (world) => { try { return fs.readdirSync(indexDir(world)); } catch (_) { return []; } };

function addressIndex(world) {
  test("S6 R1 a SessionStart writes the address index; a later startup of another sid overwrites it", () => {
    const sidA = W.uuid("dddd0001");
    const sidB = W.uuid("dddd0002");
    const addr = "uds:/tmp/claude-index-1.sock";
    sessionStart(world, sidA, "startup", { [SOCKET]: "/tmp/claude-index-1.sock" });
    const first = AI.readIndex(addr);
    assert.strictEqual(first && first.sid, sidA, `index after A: ${JSON.stringify(first)}`);
    const r = sessionStart(world, sidB, "startup", { [SOCKET]: "/tmp/claude-index-1.sock" });
    const second = AI.readIndex(addr);
    assert.ok(second, `no index after B: ${r.err || r.out}`);
    assert.deepStrictEqual([second.sid, second.address], [sidB, addr], JSON.stringify(second));
    assert.ok(Number.isFinite(W.toMs(second.at)) && W.toMs(second.at) >= W.toMs(first.at), JSON.stringify([first, second]));
    assert.ok(!("source" in second), `the index carries no source: ${JSON.stringify(second)}`);
  });
  test("S6 R1 no socket writes no address index", () => {
    const before = indexFiles(world).length;
    const r = sessionStart(world, W.uuid("dddd0003"), "startup", {});
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(indexFiles(world).length, before, `index files: ${JSON.stringify(indexFiles(world))}`);
  });
  // Passes before R1 too (no index is written at all); it pins that an index failure never blocks the address record.
  test("S6 R1 an index write that fails leaves the hook at exit 0 and the address record written (fail-open)", () => {
    fs.rmSync(indexDir(world), { recursive: true, force: true });
    fs.writeFileSync(indexDir(world), "not a directory");
    try {
      const sid = W.uuid("dddd0004");
      const r = sessionStart(world, sid, "startup", { [SOCKET]: "/tmp/claude-index-2.sock" });
      assert.strictEqual(r.code, 0, r.err);
      const rec = world.readJson(world.controlFile(sid, "peer-address.json"));
      assert.strictEqual(rec && rec.address, "uds:/tmp/claude-index-2.sock", `${JSON.stringify(rec)} ${r.err}`);
    } finally {
      fs.rmSync(indexDir(world), { force: true });
    }
  });
}

module.exports = { addressRecord, epoch, ledger, addressIndex, sessionStart, SOCKET };

"use strict";
// Tests: hooks/lib/peer-msg.js, bin/peer-msg
// Tags: TL1, TL2, scope:issue-specific, issue-2668, peer-msg, cross-session, ack, regression-2942, pm-session, issue-3171
// lang-check: ignore -- the Japanese reply fixtures are the input under test.
// #2668: the [peer-msg v1] header and [peer-ack v1] ack of cross-session messages, and the
// header / verify / timer verbs of bin/peer-msg. Assumed API of hooks/lib/peer-msg.js:
// formatHeader({fromSession, msgId, replyTo, replyKind, role?, pmIssues?}) -> string,
// parseHeader(text) -> that object | null, formatAck({ackOf, session}) -> string,
// parseAck(text) -> that object | null. Header shape and exit codes: the detail plan's Ack header.
// PM2 fixes the branch as input: a checkout copy's bin/find-peer.d/destination-policy.js is rewritten
// to {DESTINATION_KIND, FROM_REPLY_VERIFIED} (the latter name is assumed; the plan leaves it open).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const { agentsListText, realAgentsListText, REAL_OWN_LINE, REAL_OWN_LINE_2026_11_09, REAL_OWN_LINE_NO_SUFFIX, uuid, makeFixtures, load, tmpRoot } = require("./feature-2668-find-peer/fixtures");

// TL3 gap: a real SendMessage carrying the header to a peer and the peer's real ack are not
// exercised (model tools). Closest-to-action mitigation: verification (a)(b) of the detail plan,
// run by hand before release and recorded in docs/architecture/cross-session-messaging.md.
// selfList() depends on the --agents-file row shape only; the real shape of the own-session line is
// produced by realAgentsListText (fixtures.js), which the real-dump cases below use.

const restore = isolate();
const tmp = tmpRoot();
const P = makeFixtures(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const lib = load("hooks/lib/peer-msg.js");
const SELF = uuid("5e1f5e1f");
const PEER = uuid("bee71234");
const MSG = "0d9c8b7a-6f5e-4d3c-8b2a-1f0e9d8c7b6a";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SELF_NAME = `#2668 Peer sid-${SELF.slice(0, 8)}`;
const selfList = () => P.writeFile("agents.txt", agentsListText([{ ref: "r7", name: SELF_NAME, sessionId: SELF }, { ref: "r8", name: `#1 Other sid-${PEER.slice(0, 8)}`, sessionId: PEER }]));
const asSelf = { CLAUDE_CODE_SESSION_ID: SELF };
const headerLine = (out) => (String(out).split(/\r?\n/).find((l) => l.startsWith("[peer-msg v1] ")) || null);

caseBegin("PM1 the header and ack formats round-trip and reject malformed text", "hooks/lib/peer-msg.js");
for (const [label, h] of [
  ["reply-kind session-id", { fromSession: SELF, msgId: MSG, replyTo: SELF, replyKind: "session-id" }],
  ["reply-kind ref", { fromSession: SELF, msgId: MSG, replyTo: "r7", replyKind: "ref" }],
  ["reply-kind from", { fromSession: SELF, msgId: MSG, replyTo: "from", replyKind: "from" }],
  ["reply-kind name with a suffixed name and its [ref]", { fromSession: SELF, msgId: MSG, replyTo: "#1 T sid-12345678 [r7]", replyKind: "name" }],
  ["reply-kind name with a [bracket] title", { fromSession: SELF, msgId: MSG, replyTo: "#1 [WIP] T sid-12345678 [r7]", replyKind: "name" }],
  ["reply-kind address with a uds: reply-to", { fromSession: SELF, msgId: MSG, replyTo: "uds:/tmp/x.sock", replyKind: "address" }],
  ["a PM header with a name reply-to", { fromSession: SELF, msgId: MSG, replyTo: "#1 T sid-12345678 [r7]", replyKind: "name", role: "pm", pmIssues: "#1,#2" }],
  ["a PM header", { fromSession: SELF, msgId: MSG, replyTo: SELF, replyKind: "session-id", role: "pm", pmIssues: "#1,#2" }],
]) {
  test(`PM1 header ${label}: format then parse gives the fields back`, () => {
    const text = lib.formatHeader(h);
    assert.ok(text.startsWith(`[peer-msg v1] from-session=${SELF} msg-id=${MSG} reply-to=`), text);
    if (h.role) assert.ok(text.endsWith(" role=pm pm-issues=#1,#2"), text);
    const back = lib.parseHeader(`${text}\n\nbody`);
    for (const [k, v] of Object.entries(h)) assert.strictEqual(back && back[k], v, `${k}: ${JSON.stringify(back)}`);
  });
}
for (const [label, text] of [
  ["another version", `[peer-msg v2] from-session=${SELF} msg-id=${MSG} reply-to=${SELF} reply-kind=session-id`],
  ["no from-session", `[peer-msg v1] msg-id=${MSG} reply-to=${SELF} reply-kind=session-id`],
  ["a msg-id that is not a UUID", `[peer-msg v1] from-session=${SELF} msg-id=nope reply-to=${SELF} reply-kind=session-id`],
  ["an unknown reply-kind", `[peer-msg v1] from-session=${SELF} msg-id=${MSG} reply-to=${SELF} reply-kind=email`],
  ["a header not on the first line", `hello\n[peer-msg v1] from-session=${SELF} msg-id=${MSG} reply-to=${SELF} reply-kind=session-id`],
]) {
  test(`PM1 parseHeader rejects ${label}`, () => assert.strictEqual(lib.parseHeader(text), null));
}
test("PM1 ack: format then parse gives the fields back", () => {
  const text = lib.formatAck({ ackOf: MSG, session: PEER });
  assert.strictEqual(text, `[peer-ack v1] ack-of=${MSG} session=${PEER}`);
  assert.deepStrictEqual(lib.parseAck(text), { ackOf: MSG, session: PEER });
});
for (const [label, text] of [
  ["no session", `[peer-ack v1] ack-of=${MSG}`],
  ["another version", `[peer-ack v2] ack-of=${MSG} session=${PEER}`],
  ["a line break inside the session", `[peer-ack v1] ack-of=${MSG} session=${PEER}\nsession=evil`],
]) {
  test(`PM1 parseAck rejects ${label}`, () => assert.strictEqual(lib.parseAck(text), null));
}
caseEnd();

caseBegin("PM2 bin/peer-msg header builds the header from find-peer --session self", "bin/peer-msg");
// withPolicy(kind, fromVerified) — one copy of bin/ and hooks/ (untracked new files included) whose
// destination-policy.js is rewritten, so the branch is an input of the case, not a value it reads.
const CO = path.join(tmp, "co");
function withPolicy(kind, fromVerified) {
  if (!fs.existsSync(CO)) {
    for (const d of ["bin", "hooks"]) fs.cpSync(path.join(P.ROOT, d), path.join(CO, d), { recursive: true, filter: (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s) });
  }
  const f = path.join(CO, "bin", "find-peer.d", "destination-policy.js");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `"use strict";\nmodule.exports = { DESTINATION_KIND: ${JSON.stringify(kind)}, FROM_REPLY_VERIFIED: ${fromVerified} };\n`);
}
function headerAt(args, env = asSelf) {
  const file = path.join(CO, "bin", "peer-msg").replace(/\\/g, "/");
  const r = cp.spawnSync("bash", ["-c", '"$0" "$@"', file, "header", ...args], { cwd: tmp, env: P.childEnv(env), encoding: "utf8", timeout: 60000 });
  return { code: r.status, out: r.stdout || "", err: `${r.stderr || ""}${r.error ? String(r.error) : ""}` };
}
const HEADER_RE = /^\[peer-msg v1\] from-session=(\S+) msg-id=(\S+) reply-to=(.*) reply-kind=(\S+)$/;
// [branch, from-replies verified, with a list, exit, reply-to, reply-kind] — the detail plan's header contract.
for (const [kind, fromVerified, withList, code, replyTo, replyKind] of [
  ["session-id", false, true, 0, SELF, "session-id"],
  ["ref", false, true, 0, "r7", "ref"],
  ["name", false, true, 0, `${SELF_NAME} [r7]`, "name"],
  ["session-id", false, false, 0, SELF, "session-id"],
  ["session-id", true, false, 0, SELF, "session-id"],
  ["ref", false, false, 8, null, null],
  ["name", false, false, 8, null, null],
  ["ref", true, false, 0, "from", "from"],
  ["name", true, false, 0, "from", "from"],
  ["name", true, true, 0, `${SELF_NAME} [r7]`, "name"],
  ["ref", true, true, 0, "r7", "ref"],
]) {
  const label = `branch ${kind}, from-replies ${fromVerified ? "verified" : "unverified"}, ${withList ? "with" : "without"} a list`;
  test(`PM2 header on ${label} -> exit ${code}${replyKind ? ` reply-to=${replyTo} reply-kind=${replyKind}` : ", REASON=agents-list-required, no header"}`, () => {
    withPolicy(kind, fromVerified);
    const r = headerAt(withList ? ["--agents-file", selfList()] : []);
    assert.strictEqual(r.code, code, `${r.out}${r.err}`);
    const line = headerLine(r.out);
    if (replyKind === null) {
      assert.ok(/^REASON=agents-list-required$/m.test(r.out), r.out);
      assert.strictEqual(line, null, r.out);
      return;
    }
    const m = line && line.match(HEADER_RE);
    assert.ok(m, r.out);
    assert.strictEqual(m[1], SELF);
    assert.ok(UUID_RE.test(m[2]), m[2]);
    assert.strictEqual(m[3], replyTo);
    assert.strictEqual(m[4], replyKind);
  });
}
// #3056 p3: find-peer stage 0 names this session's own uds: address, so the header says reply-kind=address; any
// other stage keeps the policy's DESTINATION_KIND. Stage 0 comes from the address record, pinned on in the copy's policy.js.
const ADDR = "uds:/tmp/x.sock";
const addrRecord = () => path.join(process.env.WORKFLOW_STATE_DIR, `${SELF}.control`, "peer-address.json");
const sessionsDir = path.join(tmp, "claude-config", "sessions");
function pinStage0() {
  fs.writeFileSync(path.join(CO, "hooks", "lib", "peer-address", "policy.js"),
    `"use strict";\nmodule.exports = { STAGE0_ENABLED: true, PROBE_ENABLED: false, DESTINATION_KIND: "name", FROM_REPLY_VERIFIED: true };\n`);
}
function withAddressRecord(body) {
  fs.mkdirSync(path.dirname(addrRecord()), { recursive: true });
  fs.writeFileSync(addrRecord(), JSON.stringify({ sid: SELF, address: ADDR, at: new Date().toISOString() }));
  try { return body(); } finally { fs.rmSync(addrRecord(), { force: true }); }
}
test("PM2 header with find-peer deciding at stage 0 -> reply-to=<uds address> reply-kind=address, and it parses back", () => {
  withPolicy("name", true);
  pinStage0();
  const r = withAddressRecord(() => headerAt(["--agents-file", selfList()]));
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  const m = (headerLine(r.out) || "").match(HEADER_RE);
  assert.ok(m, r.out);
  assert.deepStrictEqual([m[1], m[3], m[4]], [SELF, ADDR, "address"], r.out);
  assert.deepStrictEqual(lib.parseHeader(headerLine(r.out)).replyKind, "address");
});
test("PM2 header control: without an address record (stage 4) reply-kind stays the policy's name", () => {
  withPolicy("name", true);
  pinStage0();
  const r = headerAt(["--agents-file", selfList()]);
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  const m = (headerLine(r.out) || "").match(HEADER_RE);
  assert.ok(m, r.out);
  assert.deepStrictEqual([m[3], m[4]], [`${SELF_NAME} [r7]`, "name"], r.out);
});
test("PM2 header control: a sessions entry (stage 2) keeps the policy's reply-kind", () => {
  withPolicy("name", true);
  pinStage0();
  fs.mkdirSync(sessionsDir, { recursive: true });
  const entry = path.join(sessionsDir, "0.json");
  fs.writeFileSync(entry, JSON.stringify({ sessionId: SELF, name: SELF_NAME, updatedAt: Date.now() }));
  try {
    const r = headerAt(["--agents-file", selfList()]);
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    const m = (headerLine(r.out) || "").match(HEADER_RE);
    assert.ok(m, r.out);
    assert.deepStrictEqual([m[3], m[4]], [`${SELF_NAME} [r7]`, "name"], r.out);
  } finally { fs.rmSync(entry, { force: true }); }
});
// #3171: a failed own-name check (find-peer exit 5) falls back to reply-kind=from only while from-replies are verified.
for (const [fromVerified, code] of [[true, 0], [false, 5]]) {
  test(`PM2 header on a ${fromVerified ? "verified" : "unverified"} name policy with the own session missing from the list -> ${code === 0 ? "0 reply-kind=from" : "5 not-in-list, no header"}`, () => {
    withPolicy("name", fromVerified);
    const other = P.writeFile("agents-other.txt", agentsListText([{ ref: "r8", name: `#1 Other sid-${PEER.slice(0, 8)}`, sessionId: PEER }]));
    const r = headerAt(["--agents-file", other]);
    assert.strictEqual(r.code, code, `${r.out}${r.err}`);
    if (code === 0) {
      const m = (headerLine(r.out) || "").match(HEADER_RE);
      assert.ok(m, r.out);
      assert.deepStrictEqual([m[1], m[3], m[4]], [SELF, "from", "from"], r.out);
      return;
    }
    assert.ok(/^REASON=not-in-list$/m.test(r.out), r.out);
    assert.strictEqual(headerLine(r.out), null, r.out);
  });
}
test("PM2 header on the production policy and a real ListAgents dump (own session only on the header line) -> name destination", () => {
  withPolicy("name", true);
  const dump = P.writeFile("agents-real.txt", realAgentsListText([{ ref: "d4e5f6", name: `#1 Other sid-${PEER.slice(0, 8)}` }], { name: SELF_NAME, ref: "c0ffee" }));
  const r = headerAt(["--agents-file", dump]);
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  const m = (headerLine(r.out) || "").match(HEADER_RE);
  assert.ok(m, r.out);
  assert.strictEqual(m[3], `${SELF_NAME} [c0ffee]`);
  assert.strictEqual(m[4], "name");
});
// Real-format own line cases: [label, own, exit, reason, reply-to]. Peer row is fixed.
const REAL_SID = uuid("4f6187e3");
const peerRow = [{ ref: "d4e5f6", name: `#1 Other sid-${PEER.slice(0, 8)}` }];
const peerBlock = `Peer sessions (1):\n  #1 Other sid-${PEER.slice(0, 8)} [d4e5f6]  ·  interactive  ·  idle  ·  started 7h ago\n`;
for (const [label, text, withVerified, code, reason, replyTo] of [
  ["the verbatim real own line", `${REAL_OWN_LINE}\n${peerBlock}`, true, 0, null, "[PM] #2728 #2927 PM infra / sentinel issues sid-4f6187e3 [42d2bd]"],
  ["the legacy quoted own line", realAgentsListText(peerRow, { name: `#2668 Peer sid-${REAL_SID.slice(0, 8)}`, ref: "c0ffee", quoted: true }), true, 0, null, `#2668 Peer sid-${REAL_SID.slice(0, 8)} [c0ffee]`],
  ["the own line observed on 2026-11-09 (retired bracket suffix), from-replies verified", realAgentsListText(peerRow, { raw: REAL_OWN_LINE_2026_11_09 }), true, 0, null, "from"],
  ["an own line without the 8-digit suffix, from-replies verified (fallback to reply-kind=from)", realAgentsListText(peerRow, { raw: REAL_OWN_LINE_NO_SUFFIX }), true, 0, null, "from"],
  ["the own line observed on 2026-11-09 (retired bracket suffix), from-replies unverified", realAgentsListText(peerRow, { raw: REAL_OWN_LINE_2026_11_09 }), false, 5, "not-in-list", null],
  ["an unreadable This-session-is line", realAgentsListText(peerRow, { raw: "This session is [PM] x [42d2bd]" }), true, 2, "agents-list-unparsable", null],
]) {
  test(`PM2 header real dump: ${label} -> exit ${code}${reason ? ` ${reason}` : ""}`, () => {
    withPolicy("name", withVerified);
    const r = headerAt(["--agents-file", P.writeFile("agents-real2.txt", text)], { CLAUDE_CODE_SESSION_ID: REAL_SID });
    assert.strictEqual(r.code, code, `${r.out}${r.err}`);
    if (code !== 0) {
      assert.ok(new RegExp(`^REASON=${reason}$`, "m").test(r.out), r.out);
      assert.strictEqual(headerLine(r.out), null, r.out);
      return;
    }
    const m = (headerLine(r.out) || "").match(HEADER_RE);
    assert.ok(m, r.out);
    assert.strictEqual(m[1], REAL_SID);
    assert.strictEqual(m[3], replyTo);
    assert.strictEqual(m[4], replyTo === "from" ? "from" : "name");
  });
}
test("PM2 header real dump with FROM_REPLY_VERIFIED=false: same reply-to as when verified", () => {
  withPolicy("name", false);
  const r = headerAt(["--agents-file", P.writeFile("agents-real3.txt", `${REAL_OWN_LINE}\n${peerBlock}`)], { CLAUDE_CODE_SESSION_ID: REAL_SID });
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  const m = (headerLine(r.out) || "").match(HEADER_RE);
  assert.ok(m, r.out);
  assert.strictEqual(m[3], "[PM] #2728 #2927 PM infra / sentinel issues sid-4f6187e3 [42d2bd]");
  assert.strictEqual(m[4], "name");
});
// #2942 S11: pm-issues comes from the caller's own PM state (assigned issue list), never from an argument.
const PMS = require("../lib/pm-state-fixture");
const seedSelfPm = (pmValue) => PMS.seedPm(SELF, pmValue);
const dropSelf = () => fs.rmSync(PMS.statePath(SELF), { force: true });
test("PM2 header --role pm builds pm-issues from the own PM state's assigned issue list", () => {
  seedSelfPm(PMS.pm({ tag: "PM-hdr", issues: [1, 2] }));
  try {
    const r = P.runBin("bin/peer-msg", ["header", "--agents-file", selfList(), "--role", "pm"], { env: asSelf });
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok((headerLine(r.out) || "").endsWith(" role=pm pm-issues=#1,#2"), r.out);
  } finally { dropSelf(); }
});
test("PM2 header --role pm follows the assigned list as it changes (no stale copy)", () => {
  seedSelfPm(PMS.pm({ tag: "PM-hdr", issues: [3, 4, 5] }));
  try {
    const r = P.runBin("bin/peer-msg", ["header", "--agents-file", selfList(), "--role", "pm"], { env: asSelf });
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok((headerLine(r.out) || "").endsWith(" role=pm pm-issues=#3,#4,#5"), r.out);
  } finally { dropSelf(); }
});
for (const [label, args] of [["--role pm --pm-issues (assignment is not an argument)", ["--role", "pm", "--pm-issues", "#1,#2"]], ["--pm-issues alone", ["--pm-issues", "#1"]]]) {
  test(`PM2 header ${label} -> 2 usage and no header`, () => {
    seedSelfPm(PMS.pm({ tag: "PM-hdr", issues: [1, 2] }));
    try {
      const r = P.runBin("bin/peer-msg", ["header", "--agents-file", selfList(), ...args], { env: asSelf });
      assert.strictEqual(r.code, 2, `${r.out}${r.err}`);
      assert.ok(/^REASON=usage$/m.test(r.out), r.out);
      assert.strictEqual(headerLine(r.out), null, r.out);
    } finally { dropSelf(); }
  });
}
test("PM2 header --role pm in a session without PM state -> non-zero and no header", () => {
  dropSelf();
  const r = P.runBin("bin/peer-msg", ["header", "--agents-file", selfList(), "--role", "pm"], { env: asSelf });
  assert.notStrictEqual(r.code, 0, `${r.out}${r.err}`);
  assert.strictEqual(headerLine(r.out), null, r.out);
});
test("PM2 header --role pm from a generation renamed since -> the PM id's current generation list, no rename refusal", () => {
  // #3205: a rename keeps the PM id, so SELF's older generation (name PM-old) resolves to the current one (PM-new).
  const NEWER = uuid("a11ce5e1");
  const ID = "pm-abcdefgh23";
  seedSelfPm(PMS.pm({ id: ID, name: "PM-old", issues: [1], current_since: "2026-11-01T00:00:00.000Z" }));
  PMS.seedPm(NEWER, PMS.pm({ id: ID, name: "PM-new", issues: [7, 8], current_since: "2026-11-05T00:00:00.000Z", upstream_session_id: SELF }));
  try {
    const r = P.runBin("bin/peer-msg", ["header", "--agents-file", selfList(), "--role", "pm"], { env: asSelf });
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok((headerLine(r.out) || "").endsWith(" role=pm pm-issues=#7,#8"), r.out);
    assert.ok(!/NEW_TAG=|pm-tag-renamed/.test(r.out), r.out);
  } finally { dropSelf(); fs.rmSync(PMS.statePath(NEWER), { force: true }); }
});
test("PM2 header --role pm from an older generation whose tag's current generation has no issues -> REASON=no-pm-issues, no header", () => {
  // SELF still holds [1]; the newer generation of the same tag holds [], and the current generation's list wins.
  const NEWER = uuid("e3b7e3b7");
  seedSelfPm(PMS.pm({ tag: "PM-empty", issues: [1], current_since: "2026-11-01T00:00:00.000Z" }));
  PMS.seedPm(NEWER, PMS.pm({ tag: "PM-empty", issues: [], current_since: "2026-11-05T00:00:00.000Z" }));
  try {
    const r = P.runBin("bin/peer-msg", ["header", "--agents-file", selfList(), "--role", "pm"], { env: asSelf });
    assert.notStrictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok(/^REASON=no-pm-issues$/m.test(r.out), `${r.out}${r.err}`);
    assert.strictEqual(headerLine(r.out), null, r.out);
  } finally { dropSelf(); fs.rmSync(PMS.statePath(NEWER), { force: true }); }
});
test("PM2 two headers carry two different msg-ids", () => {
  const ids = [0, 1].map(() => {
    const line = headerLine(P.runBin("bin/peer-msg", ["header", "--agents-file", selfList()], { env: asSelf }).out) || "";
    return (line.match(/msg-id=(\S+)/) || [])[1];
  });
  assert.ok(ids[0] && ids[1] && ids[0] !== ids[1], JSON.stringify(ids));
});
caseEnd();

caseBegin("PM3 bin/peer-msg verify and timer", "bin/peer-msg");
const ackFile = (text) => P.writeFile("ack.txt", text);
const verify = (args) => P.runBin("bin/peer-msg", ["verify", ...args]);
test("PM3 verify: the matching ack -> 0", () => {
  const r = verify(["--msg-id", MSG, "--expect-session", PEER, "--ack-file", ackFile(`thanks\n[peer-ack v1] ack-of=${MSG} session=${PEER}\n`)]);
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
});
for (const [label, file] of [
  ["no ack line", () => ackFile("just a reply\n")],
  ["an ack of another msg-id", () => ackFile(`[peer-ack v1] ack-of=${uuid("00000000")} session=${PEER}\n`)],
  ["a missing ack file", () => path.join(tmp, "no-such-ack.txt")],
]) {
  test(`PM3 verify: ${label} -> 3`, () => assert.strictEqual(verify(["--msg-id", MSG, "--expect-session", PEER, "--ack-file", file()]).code, 3));
}
test("PM3 verify: a session that differs only after the first 8 digits -> 4", () => {
  const near = uuid(PEER.slice(0, 8), "999999999999");
  assert.notStrictEqual(near, PEER);
  const r = verify(["--msg-id", MSG, "--expect-session", PEER, "--ack-file", ackFile(`[peer-ack v1] ack-of=${MSG} session=${near}\n`)]);
  assert.strictEqual(r.code, 4, `${r.out}${r.err}`);
});
test("PM3 verify without --msg-id -> 2", () => {
  assert.strictEqual(verify(["--expect-session", PEER, "--ack-file", ackFile("x\n")]).code, 2);
});
test("PM3 timer --seconds 1 exits 0 and names the msg-id", () => {
  const r = P.runBin("bin/peer-msg", ["timer", "--msg-id", MSG, "--seconds", "1"], { timeout: 30000 });
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  assert.ok(r.out.includes(MSG), r.out);
});
for (const s of ["0", "-1", "abc"]) {
  test(`PM3 timer --seconds ${s} -> 2`, () => {
    assert.ok(fs.existsSync(path.join(P.ROOT, "bin", "peer-msg")), "bin/peer-msg is missing");
    assert.strictEqual(P.runBin("bin/peer-msg", ["timer", "--msg-id", MSG, "--seconds", s]).code, 2);
  });
}
caseEnd();

// #3171 T2 variants of the peer-message exception: the expected sender's only header as the first non-empty
// line, then a broken [peer-ack line naming this msg-id (ack-of= / msg-id= / reply-to-msg-id=) -> format.
const THIRD = uuid("7a7a2668");
const HDR_MSG = uuid("4d4d2668");
const ctx = { msgId: MSG, expectSession: PEER, selfSession: SELF };
const hdr = (from, msgId = HDR_MSG) => lib.formatHeader({ fromSession: from, msgId, replyTo: "from", replyKind: "from" });
const BROKEN = { "ack-of": `[peer-ack v1] ack-of=${MSG}`, "msg-id": `[peer-ack v1] msg-id=${MSG} session=${PEER}`, "reply-to-msg-id": `[peer-ack v1] reply-to-msg-id=${MSG}` };
const KV = BROKEN["msg-id"];
const verifyAsSelf = (text) => P.runBin("bin/peer-msg", ["verify", "--msg-id", MSG, "--expect-session", PEER, "--ack-file", P.writeFile("ack-3171.txt", text)], { env: asSelf });
// [label, text thunk, reason, cls]; thunks run inside the case so a missing lib function fails one case only.
const EXC = [
  ...Object.entries(BROKEN).map(([k, line]) => [`T2 exception: expected-sender header then a broken ack naming the msg-id by ${k}=`, () => `${hdr(PEER)}\n${line}\n`, "key-variant", "format"]),
  ["T2 exception: blank lines before the header and between it and the broken ack", () => `\n  \n${hdr(PEER)}\n\n \n${KV}\n`, "key-variant", "format"],
  ["T2 exception: body text after the broken ack line", () => `${hdr(PEER)}\n${KV}\nPR は PM OK です。\n- 範囲はこの issue だけ\n`, "key-variant", "format"],
  ["T2 exception: CRLF line ends", () => `${hdr(PEER)}\r\n${KV}\r\n了解\r\n`, "key-variant", "format"],
  ["T2 negative (mandatory): a third-party header", () => `${hdr(THIRD)}\n${KV}\n`, "peer-message", "conflict"],
  ["T2 negative (mandatory): body text between the header and the broken ack", () => `${hdr(PEER)}\n確認しました。\n${KV}\n`, "peer-message", "conflict"],
  ["T2 negative (mandatory): two header lines before the broken ack", () => `${hdr(PEER)}\n${hdr(PEER, uuid("4e4e2668"))}\n${KV}\n`, "peer-message", "conflict"],
  ["T2 negative: a second header after the broken ack", () => `${hdr(PEER)}\n${KV}\n${hdr(PEER, uuid("4e4e2668"))}\n`, "peer-message", "conflict"],
  ["T2 negative: a header from the requesting session itself", () => `${hdr(SELF)}\n${KV}\n`, "peer-message", "conflict"],
  ["T2 negative: text before the header", () => `了解\n${hdr(PEER)}\n${KV}\n`, "peer-message", "conflict"],
  ["T2 negative: a header with no line after it", () => `${hdr(PEER)}\n`, "peer-message", "conflict"],
  ["T2 negative: a header followed by body text only", () => `${hdr(PEER)}\nPR の前に確認してほしい点があります。\n`, "peer-message", "conflict"],
  ["T2 negative: a broken ack naming no id", () => `${hdr(PEER)}\n[peer-ack v1] ok\n`, "peer-message", "conflict"],
  ["T2 negative: a broken ack naming the msg-id without a key", () => `${hdr(PEER)}\n[peer-ack v1] ${MSG}\n`, "peer-message", "conflict"],
  ["T2 negative: a broken ack naming only session=<expected>", () => `${hdr(PEER)}\n[peer-ack v1] session=${PEER}\n`, "peer-message", "conflict"],
  ["T2 negative: a parseable own-session ack after the header", () => `${hdr(PEER)}\n[peer-ack v1] ack-of=${MSG} session=${SELF}\n`, "peer-message", "conflict", ["mismatch", 4]],
  ["T2 negative: a broken [peer-msg line (not [peer-ack) naming the msg-id", () => `${hdr(PEER)}\n[peer-msg v1] msg-id=${MSG}\n`, "peer-message", "conflict"],
  ["T2 precedence: the broken ack also names a foreign UUID -> foreign-id", () => `${hdr(PEER)}\n[peer-ack v1] ack-of=${MSG} via=${THIRD}\n`, "foreign-id", "conflict"],
  ["T2 precedence: the broken ack also names msg-id=<another> -> other-msg-id", () => `${hdr(PEER)}\n[peer-ack v1] ack-of=${MSG} msg-id=${HDR_MSG}\n`, "other-msg-id", "conflict"],
  ["T2 precedence: the broken ack names an earlier msg-id only -> other-msg-id", () => `${hdr(PEER)}\n[peer-ack v1] msg-id=${HDR_MSG}\n`, "other-msg-id", "conflict"],
  ["T2 precedence: the broken ack also names session=<third> -> third-party-session", () => `${hdr(PEER)}\n[peer-ack v1] reply-to-msg-id=${MSG} session=${THIRD}\n`, "third-party-session", "conflict"],
];

caseBegin("PM4 classifyReply: the #3171 peer-message exception and its T2 negatives", "hooks/lib/peer-msg.js");
test("PM4 every broken ack line of the exception is unparseable by parseAck", () => {
  for (const line of Object.values(BROKEN)) assert.strictEqual(lib.parseAck(line), null, line);
  assert.ok(lib.parseAck(`[peer-ack v1] ack-of=${MSG} session=${PEER}`), "control: a well-formed ack parses");
});
for (const [label, text, reason, cls] of EXC) {
  test(`PM4 ${label} -> ${reason} / ${cls}`, () => assert.deepStrictEqual(lib.classifyReply(text(), ctx), { reason, cls }));
}
caseEnd();

caseBegin("PM5 verify on the #3171 peer-message exception and its T2 negatives", "bin/peer-msg");
for (const [label, text, reason, , [result, code] = ["no-ack", 3]] of EXC) {
  test(`PM5 verify: ${label} -> ${code} RESULT=${result} REASON=${reason}`, () => {
    const r = verifyAsSelf(text());
    assert.strictEqual(r.code, code, `${r.out}${r.err}`);
    assert.deepStrictEqual([r.kv.RESULT, r.kv.REASON], [result, reason], `${r.out}${r.err}`);
  });
}
caseEnd();

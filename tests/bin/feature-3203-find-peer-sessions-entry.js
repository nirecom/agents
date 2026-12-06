"use strict";
// Tests: bin/find-peer.d/agents-list.js, bin/find-peer.d/sessions-entry.js, hooks/lib/claude-config-dir.js, bin/peer-msg.d/header.js
// Tags: TL2, scope:issue-specific, issue-3203, issue-3026, find-peer, peer-msg
// lang-check: ignore -- the Japanese session names are the input under test.
// #3203 / #3026 decisions 9-11, 14: find-peer kind "name" resolves a session id through the Claude Code sessions entry
// (<config>/sessions/*.json) first and falls back to the " sid-xxxxxxxx" suffix. Assumed API:
// claudeConfigDir() -> CLAUDE_CONFIG_DIR or os.homedir()/.claude; sessions-entry.js readSessionsEntries() ->
// [{sessionId, name, updatedAt}] | "unavailable" (reads the dir of claudeConfigDir()); main.run(argv, {policy,
// readSessionsEntries}) prints MATCHED_BY=entry|suffix on success. The real ~/.claude/sessions is never read.
// TL3 gap: a live Claude Code sessions dir and a real SendMessage to a renamed peer are not exercised here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { realAgentsListText, uuid, parseKv, makeFixtures, load, tmpRoot } = require("./feature-2668-find-peer/fixtures");

const restore = isolate();
const tmp = tmpRoot();
const savedConfig = process.env.CLAUDE_CONFIG_DIR;
const CONFIG = path.join(tmp, "config");
fs.mkdirSync(path.join(CONFIG, "sessions"), { recursive: true });
process.env.CLAUDE_CONFIG_DIR = CONFIG;
const F = makeFixtures(tmp);
after(() => {
  if (savedConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = savedConfig;
  fs.rmSync(tmp, { recursive: true, force: true });
  restore();
});

const findPeer = () => load("bin/find-peer.d/main.js");
const reader = () => load("bin/find-peer.d/sessions-entry.js");
const UNAVAILABLE = "unavailable";
// entriesOf(r) -> the entry array, or null when the reader reports unavailable (any of its plausible shapes).
const entriesOf = (r) => (Array.isArray(r) ? r : (r && Array.isArray(r.entries) && r.unavailable !== true ? r.entries : null));

// withConfig(dir, fn) -> fn() while CLAUDE_CONFIG_DIR is dir; reads is every path fs was asked to open meanwhile.
function withConfig(dir, fn) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  const reads = [];
  const spied = ["readFileSync", "openSync", "createReadStream"].map((k) => [k, fs[k]]);
  for (const [k, real] of spied) fs[k] = function spy(p, ...rest) { if (typeof p === "string" || p instanceof URL || Buffer.isBuffer(p)) reads.push(String(p)); return real.call(this, p, ...rest); };
  process.env.CLAUDE_CONFIG_DIR = dir;
  try { return { value: fn(), reads }; } finally { for (const [k, real] of spied) fs[k] = real; process.env.CLAUDE_CONFIG_DIR = saved; }
}
let nDir = 0;
// configWith(files) -> a fresh Claude config dir whose sessions/ holds files {relPath: text}; files === null -> no sessions dir.
function configWith(files) {
  const dir = path.join(tmp, `cfg-${++nDir}`);
  fs.mkdirSync(dir, { recursive: true });
  if (files === null) return dir;
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(dir, "sessions", rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  return dir;
}
const J = (o) => JSON.stringify(o);

caseBegin("sessions-entry-reader", "bin/find-peer.d/sessions-entry.js");
test("C1 only the valid *.json files directly under sessions/ are returned; no .key and no sub dir is opened", () => {
  const A = uuid("a1a1a1a1");
  const B = uuid("b2b2b2b2");
  const dir = configWith({
    "a.json": J({ sessionId: A, name: "手動名 A", updatedAt: 100 }),
    "b.json": J({ sessionId: B, name: "#9 Other sid-b2b2b2b2", updatedAt: 200, extra: true }),
    "x.key": "secret-bytes",
    "sub/d.json": J({ sessionId: uuid("d4d4d4d4"), name: "nested", updatedAt: 1 }),
    "e.txt": J({ sessionId: uuid("e5e5e5e5"), name: "txt", updatedAt: 1 }),
    "bad.json": "{ not json",
    "num.json": J({ sessionId: 7, name: "n", updatedAt: 1 }),
    "empty.json": J({ sessionId: uuid("f6f6f6f6"), name: "", updatedAt: 1 }),
    "str.json": J({ sessionId: uuid("a7a7a7a7"), name: "s", updatedAt: "1" }),
  });
  const { value, reads } = withConfig(dir, () => reader().readSessionsEntries());
  const got = entriesOf(value);
  assert.ok(got, `unavailable: ${J(value)}`);
  assert.deepStrictEqual(got.map((e) => [e.sessionId, e.name, e.updatedAt]).sort(), [[A, "手動名 A", 100], [B, "#9 Other sid-b2b2b2b2", 200]].sort());
  assert.ok(!reads.some((p) => p.endsWith(".key")), `a .key file was opened: ${J(reads)}`);
  assert.ok(!reads.some((p) => /[\\/]sub[\\/]/.test(p)), `a sub dir file was opened: ${J(reads)}`);
});
for (const [label, files] of [
  ["no sessions dir", null],
  ["only invalid files", { "bad.json": "{", "k.key": "x", "n.json": J({ sessionId: uuid("abababab"), name: "", updatedAt: 1 }) }],
]) {
  test(`C2 ${label} -> unavailable`, () => {
    const { value } = withConfig(configWith(files), () => reader().readSessionsEntries());
    assert.strictEqual(entriesOf(value), null, J(value));
  });
}
test("C2 sessions being a file, not a dir -> unavailable", () => {
  const dir = configWith(null);
  fs.writeFileSync(path.join(dir, "sessions"), "not a dir");
  const { value } = withConfig(dir, () => reader().readSessionsEntries());
  assert.strictEqual(entriesOf(value), null, J(value));
});
caseEnd();

caseBegin("claude-config-dir", "hooks/lib/claude-config-dir.js");
test("D1 claudeConfigDir follows CLAUDE_CONFIG_DIR, else os.homedir()/.claude (the path only; nothing is read)", () => {
  const M = load("hooks/lib/claude-config-dir.js");
  const dir = configWith(null);
  assert.strictEqual(path.resolve(withConfig(dir, () => M.claudeConfigDir()).value), path.resolve(dir));
  assert.strictEqual(path.resolve(withConfig("", () => M.claudeConfigDir()).value), path.resolve(os.homedir(), ".claude"));
});
caseEnd();

// run(sid, rows, entries) -> find-peer --session sid on a list of rows [{name, ref}], with the entries injected
// ("unavailable" or an array). Own line is a fixed unrelated session.
function run(sid, rows, entries) {
  const file = F.writeFile("agents.txt", realAgentsListText(rows, { name: "#1 Self sid-00000000", ref: "000000" }));
  const r = findPeer().run(["--session", sid, "--agents-file", file], { policy: "name", readSessionsEntries: () => entries });
  return Object.assign({}, r, { kv: parseKv(r.stdout) });
}
const S = uuid("c3c3c3c3");
const e = (name, updatedAt, sessionId) => ({ sessionId: sessionId || S, name, updatedAt });
const OTHER = { name: `#2 Other sid-${uuid("d9d9d9d9").slice(0, 8)}`, ref: "d9d9d9" };

caseBegin("find-peer-name-via-sessions-entry", "bin/find-peer.d/agents-list.js");
test("E1 a manual name (no suffix) resolves through the entry: MATCHED_BY=entry", () => {
  const r = run(S, [OTHER, { name: "手動の名前", ref: "abc123" }], [e("手動の名前", 100)]);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(r.kv.DESTINATION, "手動の名前 [abc123]", r.stdout);
  assert.strictEqual(r.kv.MATCHED_BY, "entry", r.stdout);
});
test("E2 several entries of the session: the newest updatedAt wins", () => {
  const r = run(S, [{ name: "old name", ref: "aaa111" }, { name: "new name", ref: "bbb222" }], [e("old name", 100), e("new name", 300), e("other's", 900, uuid("d9d9d9d9"))]);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(r.kv.DESTINATION, "new name [bbb222]", r.stdout);
  assert.strictEqual(r.kv.MATCHED_BY, "entry", r.stdout);
});
test("E3 two newest entries with the same updatedAt and different names -> exit 6 ambiguous", () => {
  const r = run(S, [{ name: "one", ref: "aaa111" }, { name: "two", ref: "bbb222" }], [e("one", 200), e("two", 200)]);
  assert.strictEqual(r.code, 6, r.stdout);
  assert.strictEqual(r.kv.REASON, "ambiguous", r.stdout);
});
test("E4 the entry name appears twice in the list -> exit 6 with a HINT to rename one to a suffixed name", () => {
  const r = run(S, [{ name: "same", ref: "aaa111" }, { name: "same", ref: "bbb222" }], [e("same", 100)]);
  assert.strictEqual(r.code, 6, r.stdout);
  assert.strictEqual(r.kv.REASON, "ambiguous", r.stdout);
  assert.ok(r.kv.HINT && /rename/i.test(r.kv.HINT) && /sid-/.test(r.kv.HINT), r.stdout);
});
test("E5 an entry name no longer in the list falls back to the suffix: MATCHED_BY=suffix", () => {
  const now = `#4 renamed sid-${S.slice(0, 8)}`;
  const r = run(S, [OTHER, { name: now, ref: "abc123" }], [e("an old manual name", 100)]);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(r.kv.DESTINATION, `${now} [abc123]`, r.stdout);
  assert.strictEqual(r.kv.MATCHED_BY, "suffix", r.stdout);
});
test("E6 neither the entry nor the suffix matches -> exit 5 with the rewritten HINT (/rename with bin/session-name, or the ref)", () => {
  const r = run(S, [OTHER, { name: "unrelated", ref: "abc123" }], [e("an old manual name", 100)]);
  assert.strictEqual(r.code, 5, r.stdout);
  assert.strictEqual(r.kv.REASON, "not-in-list", r.stdout);
  const h = r.kv.HINT || "";
  assert.ok(h.includes("bin/session-name") && h.includes("/rename") && /\bref\b/.test(h), r.stdout);
  assert.ok(!h.includes("[xxxxxxxx]"), `the HINT still names the retired form: ${h}`);
});
test("E7 entries unavailable and a manual name in the list -> exit 5 with the HINT", () => {
  const r = run(S, [{ name: "手動の名前", ref: "abc123" }], UNAVAILABLE);
  assert.strictEqual(r.code, 5, r.stdout);
  assert.ok(r.kv.HINT && r.kv.HINT.includes("bin/session-name") && !r.kv.HINT.includes("[xxxxxxxx]"), r.stdout);
});
test("E8 entries unavailable and a suffixed row -> resolved by the suffix: MATCHED_BY=suffix", () => {
  const name = `#5 x sid-${S.slice(0, 8)}`;
  const r = run(S, [{ name, ref: "abc123" }], UNAVAILABLE);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(r.kv.MATCHED_BY, "suffix", r.stdout);
});
test("E8b entries unavailable and two rows carrying the suffix -> exit 6 ambiguous with the rename HINT", () => {
  const r = run(S, [{ name: `#5 a sid-${S.slice(0, 8)}`, ref: "abc123" }, { name: `#6 b sid-${S.slice(0, 8)}`, ref: "def456" }], UNAVAILABLE);
  assert.strictEqual(r.code, 6, r.stdout);
  assert.strictEqual(r.kv.REASON, "ambiguous", r.stdout);
  assert.ok(r.kv.HINT && /rename/i.test(r.kv.HINT) && /sid-/.test(r.kv.HINT), r.stdout);
});
// Names shortened by the 200-cap composition (decisions 4, 5): a cut title ending in "…", refs folded into "+N",
// and a PM name with no title; each must resolve through the entry and through the suffix fallback.
const SUF = ` sid-${S.slice(0, 8)}`;
for (const [kind, name] of [
  ["a title cut with …", `#41 ${"長".repeat(150)}…${SUF}`],
  ["refs folded into +N", `#41 +7 ${"t".repeat(120)}…${SUF}`],
  ["every ref folded into +N", `+9 title${SUF}`],
  ["a PM name with no title", `[PM] alpha-1: #41 #42${SUF}`],
]) {
  for (const [via, entries, by] of [["the entry", [e(name, 100)], "entry"], ["the suffix (entries unavailable)", UNAVAILABLE, "suffix"]]) {
    test(`E9 ${kind} resolves through ${via}: MATCHED_BY=${by}`, () => {
      const r = run(S, [OTHER, { name, ref: "abc123" }], entries);
      assert.strictEqual(r.code, 0, r.stdout);
      assert.strictEqual(r.kv.DESTINATION, `${name} [abc123]`, r.stdout);
      assert.strictEqual(r.kv.MATCHED_BY, by, r.stdout);
    });
  }
}
caseEnd();

const HEADER_RE = /^\[peer-msg v1\] from-session=(\S+) msg-id=(\S+) reply-to=(.*) reply-kind=(\S+)$/;
const headerLine = (out) => String(out).split(/\r?\n/).find((l) => l.startsWith("[peer-msg v1] ")) || "";

caseBegin("reply-to-renamed-sender", "bin/find-peer.d/agents-list.js");
const SENDER = uuid("aaaaaaaa");
const OLD = "#3 長いtitle sid-aaaaaaaa";
const NEW = "#3 短い… sid-aaaaaaaa";
const OLD_REF = "a0a0a0";
const receiverList = () => F.writeFile("agents-recv.txt", realAgentsListText([OTHER, { name: NEW, ref: "fe0123" }], { name: "#7 Receiver sid-77777777", ref: "777777" }));
let sentHeader = null;
// senderHeader() -> {m, raw}: the header the sender built under OLD (before the rename); m is null when no header line came out.
function senderHeader() {
  if (sentHeader) return sentHeader;
  const dump = F.writeFile("agents-sender.txt", realAgentsListText([OTHER], { name: OLD, ref: OLD_REF }));
  const cfg = configWith({ "sender.json": J({ sessionId: SENDER, name: OLD, updatedAt: Date.now() }) });
  const r = F.runBin("bin/peer-msg", ["header", "--agents-file", dump], { env: { CLAUDE_CODE_SESSION_ID: SENDER, CLAUDE_CONFIG_DIR: cfg } });
  sentHeader = { m: headerLine(r.out).match(HEADER_RE), raw: `${r.code}\n${r.out}${r.err}` };
  return sentHeader;
}
test("R1 the reply-to name of a header built before the rename is not in the receiver's list", () => {
  const { m, raw } = senderHeader();
  assert.ok(m, `no header line: ${raw}`);
  assert.strictEqual(m[1], SENDER, raw);
  assert.strictEqual(m[3], `${OLD} [${OLD_REF}]`, raw);
  const replyName = m[3].replace(/ \[[0-9a-f]+\]$/, "");
  const entries = load("bin/find-peer.d/agents-list.js").parseAgentsList(fs.readFileSync(receiverList(), "utf8"));
  assert.ok(Array.isArray(entries), "unparsable fixture list");
  assert.ok(!entries.some((x) => x.name === replyName), J(entries));
});
for (const [label, entries, by] of [["through the entry", [e(OLD, 100, SENDER), e(NEW, 200, SENDER)], "entry"], ["through the suffix (entries unavailable)", UNAVAILABLE, "suffix"]]) {
  test(`R2 find-peer --session <from-session> resolves the new name ${label}`, () => {
    const { m, raw } = senderHeader();
    assert.ok(m, `no header line: ${raw}`);
    const r = findPeer().run(["--session", m[1], "--agents-file", receiverList()], { policy: "name", readSessionsEntries: () => entries });
    const kv = parseKv(r.stdout);
    assert.strictEqual(r.code, 0, r.stdout);
    assert.strictEqual(kv.DESTINATION, `${NEW} [fe0123]`, r.stdout);
    assert.strictEqual(kv.MATCHED_BY, by, r.stdout);
  });
}
caseEnd();

caseBegin("peer-msg-header-manual-name", "bin/peer-msg.d/header.js");
const SELF = uuid("5e1f3203");
const MANUAL = "PM 手動名";
function selfConfig() {
  return configWith({ "self.json": J({ sessionId: SELF, name: MANUAL, updatedAt: Date.now() }) });
}
const selfDump = () => F.writeFile("agents-self.txt", realAgentsListText([OTHER], { name: MANUAL, ref: "5e1f32" }));
test("H1 a self with a manual name gets reply-kind=name (via the entry), not the from fallback", () => {
  const r = F.runBin("bin/peer-msg", ["header", "--agents-file", selfDump()], { env: { CLAUDE_CODE_SESSION_ID: SELF, CLAUDE_CONFIG_DIR: selfConfig() } });
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  const m = headerLine(r.out).match(HEADER_RE);
  assert.ok(m, r.out);
  assert.deepStrictEqual([m[1], m[3], m[4]], [SELF, `${MANUAL} [5e1f32]`, "name"], r.out);
});
test("H2 --role pm keeps pm-issues in the full owner/repo#N form even under the home acme/widgets (decision 14)", () => {
  const PMS = require("../lib/pm-state-fixture");
  PMS.seedPm(SELF, PMS.pm({ tag: "PM-3203", issues: [{ number: 3, repo: "acme/widgets" }, { number: 4, repo: "other/x" }] }));
  try {
    const cwd = F.gitRepo("https://github.com/acme/widgets.git");
    const r = F.runBin("bin/peer-msg", ["header", "--agents-file", selfDump(), "--role", "pm"], { cwd, env: { CLAUDE_CODE_SESSION_ID: SELF, CLAUDE_CONFIG_DIR: selfConfig() } });
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok(headerLine(r.out).endsWith(" role=pm pm-issues=acme/widgets#3,other/x#4"), r.out);
  } finally { fs.rmSync(PMS.statePath(SELF), { force: true }); }
});
caseEnd();

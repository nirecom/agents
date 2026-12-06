"use strict";
// Tests: bin/lib/pm-state/owner.js, bin/find-peer.d/agents-list.js
// Tags: TL2, scope:issue-specific, pm-session, pm-id, owner, find-peer, issue-3205, issue-3222
// #3222 item 15 / PPC-2 of skills/_shared/pm-pre-pr-contact.md: the contact step hands `bin/pm-state owner`'s session_id
// to `bin/find-peer --session --agents-file` and asks pm-missing only on REASON=not-in-list. After a generation change
// of the same PM id, the new generation's ListAgents row is found; the old one's alone is not-in-list. Both bins run
// as children in the pinned env; an old session id in session-progress.md or an old state is not an input.
// TL3 gap: a real ListAgents dump of a live PM session (the row shape follows bin/find-peer.d/agents-list.js).
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const P = require("../lib/pm-state-fixture");
const { ghEnv } = require("./feature-2941-pm-state-cli/gh-env");
const G = ghEnv("pm-owner-find-peer-");
after(() => { G.restore(); restore(); });
const DONE_AT = "2026-12-01T00:00:00.000Z";
fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: DONE_AT, notes_done_at: DONE_AT, done_at: DONE_AT }));

const OWN = "This session is #1 Self sid-00000000 [000000] — the name other sessions use to message it (it is not listed below; a message to it would be a message to yourself).";
const kv = (r) => Object.fromEntries(String(r.stdout).split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

caseBegin("3222-owner-session-finds-new-generation", "bin/find-peer.d/agents-list.js");
test("F1 owner's session_id after a generation change finds the new generation's ListAgents row (exit 0); the old generation's row alone is not-in-list", () => {
  const old = P.uuid(0x32220101);
  const cur = P.uuid(0x32220202);
  P.seedPm(old, P.pm({ id: "pm-peeraaaaa", name: "PM-peer", issues: [{ number: 10111, repo: "o/r" }], current_since: "2026-11-01T00:00:00.000Z" }));
  P.seedPm(cur, P.pm({ id: "pm-peeraaaaa", name: "PM-peer", issues: [{ number: 10111, repo: "o/r" }], current_since: "2026-11-07T00:00:00.000Z", upstream_session_id: old }));
  const reader = P.uuid(0x32220303);
  P.seedState(reader);
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${reader}-session-progress.md`), `# Session progress\n\n## Facts to carry over\n\n- PM header: from-session=${old} pm-issues=#10111\n`);
  G.setMap({});
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-owner-peer-"));
  try {
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(repo);
    gitInit(repo);
    cp.spawnSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/o/r.git"], { encoding: "utf8", timeout: 20000 });
    // An empty Claude config dir: find-peer's name kind never reads the real ~/.claude/sessions.
    const env = Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: path.join(tmp, "claude-config") });
    fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
    delete env.CLAUDE_CODE_SESSION_ID;
    const bin = (name, args, cwd) => cp.spawnSync("bash", ["-c", '"$0" "$@"', P.fwd(path.join(P.ROOT, "bin", name)), ...args], { cwd, env, encoding: "utf8", timeout: 60000 });
    const o = bin("pm-state", ["owner", "--issue", "o/r#10111"], repo);
    assert.strictEqual(o.status, 0, `${o.stdout}${o.stderr}`);
    const got = JSON.parse(String(o.stdout).trim()).session_id;
    assert.strictEqual(got, cur, o.stdout);
    // The ListAgents dump shape of bin/find-peer.d/agents-list.js: own line, `Peer sessions (N):`, one row per peer.
    const list = (s) => {
      const f = path.join(tmp, `agents-${s.slice(0, 8)}.txt`);
      fs.writeFileSync(f, `${OWN}\nPeer sessions (1):\n  [PM] PM-peer: #10111 theme sid-${s.slice(0, 8)} [abc123]  ·  interactive  ·  idle  ·  started 7h ago\n`);
      return P.fwd(f);
    };
    const hit = bin("find-peer", ["--session", got, "--agents-file", list(cur)], tmp);
    assert.strictEqual(hit.status, 0, `${hit.stdout}${hit.stderr}`);
    assert.strictEqual(kv(hit).REASON, undefined, hit.stdout);
    assert.strictEqual(kv(hit).SESSION_ID, cur, hit.stdout);
    assert.match(kv(hit).DESTINATION, new RegExp(`^\\[PM\\] .* sid-${cur.slice(0, 8)}( \\[abc123\\])?$`), hit.stdout);
    const miss = bin("find-peer", ["--session", got, "--agents-file", list(old)], tmp);
    assert.strictEqual(miss.status, 5, `${miss.stdout}${miss.stderr}`);
    assert.strictEqual(kv(miss).REASON, "not-in-list", miss.stdout);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
caseEnd();

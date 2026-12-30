"use strict";
// Cases of tests/bin/feature-2944-pm-notify-pr.js: the merge judgement, the message body and the recording paths.
// lang-check: ignore -- the Japanese literals are the output under test.
const assert = require("node:assert");
const cp = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const T = require("./fixture");
const PF = require("../../lib/pr-forge-fixture");
const { X, P, forge, wf, pmFor, run, ok, record, next, settle, noteOf, putNotes, bodyOf, brief } = T;

const UNCONFIRMED = /merge 未確認/;
let num = 200;

// [label, PR state or null for no --pr, issue state, the drop / undecidable reason or null for sent]
const TABLE = [
  ["PR MERGED while the issue is open", "MERGED", "OPEN", null],
  ["PR MERGED and the issue closed", "MERGED", "CLOSED", null],
  ["PR OPEN", "OPEN", "OPEN", "pr-not-merged"],
  ["PR OPEN although the issue is closed", "OPEN", "CLOSED", "pr-not-merged"],
  ["PR CLOSED without a merge", "CLOSED", "CLOSED", "pr-not-merged"],
  ["PR state unreadable", "FAIL", "CLOSED", "pr-state-unread"],
  ["no PR while the issue is open", null, "OPEN", null],
  ["no PR and the issue closed", null, "CLOSED", null],
];
// recorded(row) -> {s, id, pm, key}: a merge note of a fresh issue held by one PM, the forge set to the row.
function recorded([, pr, issue]) {
  const key = `o/r#${++num}`;
  forge({ issues: { [key]: issue }, prs: pr ? { "o/r#5": pr } : {} });
  const pm = pmFor(num);
  const s = wf();
  return { s, pm, key, id: record(s, "merge", key, pr ? "o/r#5" : undefined).kv.ID };
}

function nextTable() {
  for (const row of TABLE) {
    const [label, pr, , reason] = row;
    test(`next, ${label}: ${reason || "sent"}`, () => {
      const { s, id, pm, key } = recorded(row);
      const r = next(s);
      const n = noteOf(s, id);
      if (reason) {
        assert.doesNotMatch(r.out, /SEND/, brief(r));
        assert.deepStrictEqual([n.result, n.reason], [reason === "pr-not-merged" ? "dropped" : "undelivered", reason]);
        return;
      }
      assert.deepStrictEqual([r.lines[0], r.kv.ID, r.kv.SESSION, r.kv.PR], ["SEND", id, pm.sid, pr ? "o/r#5" : "-"], brief(r));
      const body = bodyOf(r).join("\n");
      assert.ok(body.includes("merge") && body.includes(key), body);
      assert.strictEqual(UNCONFIRMED.test(body), !pr, body);
      assert.strictEqual(/o\/r#5\b/.test(body), Boolean(pr), body);
    });
  }
  test("an unread PR state is only a delay: the note is sent once the PR reads MERGED", () => {
    const { s, id, key } = recorded(TABLE[5]);
    next(s);
    assert.strictEqual(noteOf(s, id).reason, "pr-state-unread");
    forge({ issues: { [key]: "OPEN" }, prs: { "o/r#5": "MERGED" } });
    assert.strictEqual(next(s).kv.ID, id);
  });
  test("a note dropped before the merge is recorded anew after it and then sent", () => {
    const { s, id, key } = recorded(TABLE[2]);
    next(s);
    assert.strictEqual(noteOf(s, id).reason, "pr-not-merged");
    forge({ issues: { [key]: "OPEN" }, prs: { "o/r#5": "MERGED" } });
    const again = record(s, "merge", key, "o/r#5").kv.ID;
    assert.notStrictEqual(again, id);
    assert.strictEqual(next(s).kv.ID, again);
  });
  test("a merge request of another forge stays undelivered: its state cannot be read", () => {
    const key = `o/r#${++num}`;
    forge({ issues: { [key]: "CLOSED" }, prs: { "group/proj#7": "MERGED" } });
    pmFor(num);
    const s = wf();
    const id = record(s, "merge", key, "https://gitlab.com/group/proj/-/merge_requests/7").kv.ID;
    assert.doesNotMatch(next(s).out, /SEND/);
    assert.deepStrictEqual([noteOf(s, id).result, noteOf(s, id).reason], ["undelivered", "pr-state-unread"]);
  });
  for (const [state, sent] of [["OPEN", true], ["CLOSED", false]]) {
    test(`reopen is still judged by the issue: ${state} -> ${sent ? "sent" : "dropped"}`, () => {
      const key = `o/r#${++num}`;
      forge({ issues: { [key]: state } });
      pmFor(num);
      const s = wf();
      const id = record(s, "reopen", key).kv.ID;
      const r = next(s);
      assert.strictEqual(r.kv.ID === id, sent, brief(r));
      if (!sent) assert.deepStrictEqual([noteOf(s, id).result, noteOf(s, id).reason], ["dropped", "forge-state-changed: CLOSED"]);
    });
  }
}

function closeTable() {
  for (const row of TABLE) {
    const [label, pr, , reason] = row;
    test(`close, ${label}: ${reason || "filed into the mailbox"}`, () => {
      const { s, id, pm } = recorded(row);
      ok(run(["close"], s));
      const n = noteOf(s, id);
      const box = X.readBox(pm.id).find((e) => e.id === id);
      if (reason === "pr-not-merged") {
        assert.deepStrictEqual([n.result, n.reason, box], ["dropped", reason, undefined]);
      } else if (reason) {
        assert.deepStrictEqual([n.result, box], ["unassigned", undefined]);
        const left = X.readBox("unassigned").find((e) => e.id === id);
        assert.deepStrictEqual([left.reason, left.pr], [reason, { repo: "o/r", number: 5 }]);
      } else {
        assert.strictEqual(n.result, "mailbox");
        assert.deepStrictEqual(box.pr, pr ? { repo: "o/r", number: 5 } : undefined);
      }
    });
  }
}

// assertInbox(pm, body) — the PM's inbox shows every line of the message body, in order.
function assertInbox(pm, body) {
  const r = ok(run(["inbox", "--pm"], pm.sid));
  let from = 0;
  for (const line of body) {
    const at = r.lines.findIndex((l, i) => i >= from && l.endsWith(line));
    assert.ok(at >= 0, `inbox lacks "${line}": ${brief(r)}`);
    from = at;
  }
}
function carried() {
  test("a PR of another repository stays with the issue through record, next, mailbox and inbox", () => {
    const key = `o/r#${++num}`;
    forge({ issues: { [key]: "OPEN" }, prs: { "x/y#9": "MERGED" } });
    const pm = pmFor(num);
    const s = wf();
    const id = record(s, "merge", key, "https://github.com/x/y/pull/9").kv.ID;
    const r = next(s);
    assert.deepStrictEqual([r.kv.ID, r.kv.ISSUE, r.kv.PR], [id, key, "x/y#9"], brief(r));
    const body = bodyOf(r);
    assert.ok(body.join("\n").includes(key) && body.join("\n").includes("x/y#9"), body.join("\n"));
    settle(s, id, "timeout");
    assert.deepStrictEqual(X.readBox(pm.id).map((e) => [e.issue, e.pr]), [[key, { repo: "x/y", number: 9 }]]);
    assertInbox(pm, body);
  });
  test("next and inbox show the same body, summary included", () => {
    const key = `o/r#${++num}`;
    forge({ issues: { [key]: "OPEN" } });
    const pm = pmFor(num);
    const s = wf();
    T.report(s, { pr: "x/y#9", title: "Carry the summary", notes: T.notesCopy(["first task", "second task"]) });
    const id = record(s, "session-close", key).kv.ID;
    const body = bodyOf(next(s));
    for (const line of noteOf(s, id).summary.split("\n")) assert.ok(body.includes(line), `the body lacks "${line}"`);
    assert.doesNotMatch(body.join("\n"), UNCONFIRMED);
    settle(s, id, "offline");
    assert.strictEqual(X.readBox(pm.id)[0].summary, noteOf(s, id).summary);
    assertInbox(pm, body);
  });
}

function oldEntries() {
  test("a note kept before this change (no pr, no summary) is sent as PR unknown and is not converted", () => {
    const key = `o/r#${++num}`;
    forge({ issues: { [key]: "OPEN" } });
    pmFor(num);
    const s = wf();
    putNotes(s, [{ id: "n-old", point: "merge", issue: key, at: "2026-11-01T00:00:00.000Z", from_session: s, result: "pending" }]);
    const r = next(s);
    assert.deepStrictEqual([r.kv.ID, r.kv.PR], ["n-old", "-"], brief(r));
    assert.match(bodyOf(r).join("\n"), UNCONFIRMED);
    assert.ok(!("pr" in noteOf(s, "n-old")) && !("summary" in noteOf(s, "n-old")));
  });
  test("an old mailbox entry of a merge is shown as PR unknown; one of another point carries no caution", () => {
    const pm = pmFor(++num);
    X.writeBox(pm.id, [{ id: "b-merge", point: "merge", issue: `o/r#${num}`, from_session: "sess-merge", at: null }]);
    const merge = ok(run(["inbox", "--pm"], pm.sid)).out;
    assert.match(merge, /sess-merge/);
    assert.match(merge, UNCONFIRMED);
    X.writeBox(pm.id, [{ id: "b-start", point: "start", issue: `o/r#${num}`, from_session: "sess-start", at: null }]);
    const start = ok(run(["inbox", "--pm"], pm.sid)).out;
    assert.match(start, /sess-start/);
    assert.doesNotMatch(start, UNCONFIRMED);
  });
}

function paths() {
  const repo = PF.makeRepo(path.join(T.tmp, "merged-repo"));
  const gh = PF.forge(path.join(T.tmp, "merged-gh"));
  gh.answer(PF.head(repo), { state: "MERGED" });
  // confirm(s, key) -> the record answer: pr-state read of the branch, its PR_URL handed to record.
  function confirm(s, key) {
    const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "workflow", "pr-state"), "--repo", repo, "--merge-state"], { env: PF.withEnv(process.env, gh.envOver()), encoding: "utf8", timeout: 60000 });
    const url = (/^PR_URL=(.*)$/m.exec(r.stdout) || [])[1];
    return { url, r: record(s, "merge", key, url || undefined) };
  }
  // poll(s) — the web-merge wait of /get-release-approval, which ends here at its first read.
  function poll(s) {
    const script = path.join(P.ROOT, "skills", "get-release-approval", "scripts", "wait-web-merge.sh");
    const r = cp.spawnSync("bash", [P.fwd(script), "--session", s, "--repo", P.fwd(repo), "--interval", "0", "--max-failures", "1"], { env: PF.withEnv(process.env, gh.envOver()), encoding: "utf8", timeout: 60000 });
    assert.match(r.stdout, /^WEB_MERGE=merged$/m, r.stderr);
  }
  // Each path is the order of commands it runs: c = confirm (pr-state, record), poll = the web-merge wait,
  // ack / timeout = next and settle.
  for (const [label, steps, result] of [
    ["right after the merge", ["c", "ack"], "ack"],
    ["resume after an interruption before the send", ["c", "c", "ack"], "ack"],
    ["resume after an interruption after the send", ["c", "timeout", "c"], "mailbox"],
    ["web merge, then the merge step finds it merged", ["poll", "c", "ack", "c"], "ack"],
    ["merged_on_web, resumed twice", ["c", "ack", "c", "c"], "ack"],
  ]) {
    test(`merge path "${label}" leaves exactly one record`, () => {
      const key = `o/r#${++num}`;
      forge({ issues: { [key]: "OPEN" }, prs: { "example/demo#77": "MERGED" } });
      pmFor(num);
      const s = wf();
      const ids = [];
      for (const step of steps) {
        if (step === "poll") {
          poll(s);
        } else if (step === "c") {
          const { url, r } = confirm(s, key);
          assert.strictEqual(url, PF.PR_URL);
          ids.push(r.kv.ID);
        } else {
          const r = next(s);
          assert.strictEqual(r.kv.ID, ids[0], brief(r));
          settle(s, ids[0], step);
        }
      }
      assert.deepStrictEqual([...new Set(ids)], [ids[0]]);
      assert.deepStrictEqual(X.notes(s).map((n) => n.result), [result]);
      assert.deepStrictEqual(next(s).lines, []);
    });
  }
  test("a merge path whose PR URL cannot be read still records and delivers, as PR unknown", () => {
    const key = `o/r#${++num}`;
    forge({ issues: { [key]: "OPEN" } });
    pmFor(num);
    const s = wf();
    gh.fail();
    const { url } = confirm(s, key);
    assert.strictEqual(url, "");
    assert.match(bodyOf(next(s)).join("\n"), UNCONFIRMED);
  });
}

module.exports = { nextTable, closeTable, carried, oldEntries, paths };

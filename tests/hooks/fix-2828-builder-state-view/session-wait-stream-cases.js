"use strict";
// #3228 stream cases for the session wait state, on real state files under the dispatcher's
// isolated WORKFLOW_STATE_DIR. Case markers live in the dispatcher; this fragment carries none.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The last commit before #3228 (its state-io knows no session_wait kind): the old reader of w6.
const OLD_COMMIT = "f7243cb3";
// Run by the old checkout's node: read the state, append one plain event, report both outcomes as JSON.
const OLD_READER = [
  "const SIO = require(process.argv[2]); const sid = process.argv[3];",
  "let read = null; try { const s = SIO.readState(sid); read = !!s && !!s.current; } catch (e) { read = String(e && e.message); }",
  "let appended = null; try { SIO.appendEvents(sid, [{ kind: 'step_annotation', step: 'research', key: 'reopen_reason', value: 'w6-old', provenance: 'observed', origin: 'f2828-old' }]); appended = true; } catch (e) { appended = String(e && e.message); }",
  "process.stdout.write(JSON.stringify({ read, appended }));",
].join("\n");

module.exports = function sessionWaitStreamCases({ F, SIO }) {
  const load = (rel) => require(path.join(F.ROOT, rel));
  const ev = (kind, extra) => Object.assign({ kind, provenance: "declared", origin: "f2828-wait" }, extra);
  const refs = (n) => Array.from({ length: n }, (_, i) => ({ repo: "o/r", number: i + 1 }));
  const rejected = (e) => {
    try { SIO.validateEvent(e); return false; } catch (err) { return err && err.name === "InvalidEventError"; }
  };

  // A workflow session (workflow_init complete) persisted on disk.
  function wfSession(tag) {
    const sid = F.newSid(tag);
    SIO.writeState(sid, SIO.createInitialState(sid, { cwd: os.tmpdir(), git_branch: "feature/f2828" }));
    SIO.markStep(sid, "workflow_init", "complete");
    return sid;
  }

  const git = (args, opts) => spawnSync("git", args, Object.assign({ cwd: F.ROOT, encoding: "utf8", timeout: 60000 }, opts));

  // Writes OLD_COMMIT's `dirs` under dest -> "" or why it failed. Read verbs only: the command guard
  // refuses `git archive -o` run against the real worktree.
  function extractOld(dest, dirs) {
    const ls = git(["ls-tree", "-r", "-z", "--full-tree", OLD_COMMIT, "--", ...dirs], { maxBuffer: 64 * 1024 * 1024 });
    if (ls.status !== 0) return `ls-tree: ${ls.stderr || ls.error}`;
    const blobs = ls.stdout.split("\0").filter(Boolean)
      .map((l) => { const [meta, rel] = l.split("\t"); const [, type, oid] = meta.split(" "); return { type, oid, rel }; })
      .filter((b) => b.type === "blob");
    if (!blobs.length) return "ls-tree listed no blob";
    const cat = git(["cat-file", "--batch"], { encoding: null, input: Buffer.from(blobs.map((b) => `${b.oid}\n`).join("")), maxBuffer: 256 * 1024 * 1024 });
    if (cat.status !== 0) return `cat-file: ${cat.stderr || cat.error}`;
    let at = 0;
    for (const b of blobs) {
      const eol = cat.stdout.indexOf(10, at);
      const [oid, type, size] = cat.stdout.toString("utf8", at, eol).split(" ");
      if (eol < 0 || oid !== b.oid || type !== "blob") return `cat-file: unexpected header for ${b.rel}`;
      const end = eol + 1 + Number(size);
      if (end >= cat.stdout.length) return `cat-file: truncated at ${b.rel}`;
      const file = path.join(dest, b.rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, cat.stdout.subarray(eol + 1, end));
      at = end + 1;
    }
    return "";
  }

  // oldReaderSkip() -> a skip reason when OLD_COMMIT is not in this clone (a shallow clone), else false.
  function oldReaderSkip() {
    const r = git(["cat-file", "-e", `${OLD_COMMIT}^{commit}`]);
    return r.status === 0 ? false : `commit ${OLD_COMMIT} is not available in this clone (shallow?): ${String(r.stderr || r.error || "").trim()}`;
  }

  return {
    oldReaderSkip,

    // The pre-#3228 state-io (hooks/ and bin/ of OLD_COMMIT, extracted to a temp dir) reads a stream carrying
    // session_wait_set / session_wait_clear and still appends to it.
    oldReaderReadsWait() {
      const W = load("hooks/lib/session-wait/write.js");
      const sid = wfSession("w6");
      F.check("w6 fixture: set", !!W.setWait(sid, [{ repo: "o/r", number: 6 }], "user").ok, "setWait refused");
      F.check("w6 fixture: clear", !!W.clearWait(sid, "user").ok, "clearWait refused");
      F.check("w6 fixture: set again", !!W.setWait(sid, [{ repo: "o/r", number: 7 }], "pm-cli").ok, "setWait refused");
      const kinds = JSON.parse(F.rawState(sid)).events.map((e) => e.kind);
      F.check("w6 fixture: the stream carries both wait kinds", kinds.includes("session_wait_set") && kinds.includes("session_wait_clear"), kinds.join(","));
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "f2828-old-"));
      try {
        const failed = extractOld(tmp, ["hooks", "bin"]);
        F.check("w6: the old checkout is extracted", !failed, failed);
        const oldSio = path.join(tmp, "hooks", "workflow-state", "state-io.js");
        const script = path.join(tmp, "old-reader.js");
        fs.writeFileSync(script, OLD_READER);
        const env = Object.assign({}, process.env);
        delete env.CLAUDE_CODE_SESSION_ID;
        const r = spawnSync(process.execPath, [script, oldSio, sid], { cwd: os.tmpdir(), env, encoding: "utf8", timeout: 60000 });
        let out = null;
        try { out = JSON.parse(r.stdout); } catch (_) { out = null; }
        F.check("w6: the old readState reads the stream", !!out && out.read === true, `${r.stdout} ${String(r.stderr).slice(0, 400)}`);
        F.check("w6: the old appendEvents appends to it", !!out && out.appended === true, `${r.stdout} ${String(r.stderr).slice(0, 400)}`);
        const evs = JSON.parse(F.rawState(sid)).events;
        const last = evs[evs.length - 1];
        F.check("w6: the old append landed last, seq contiguous", !!last && last.value === "w6-old" && evs.every((e, i) => e.seq === i + 1),
          JSON.stringify(evs.map((e) => [e.seq, e.kind])));
        const wait = (SIO.readState(sid) || {}).session_wait;
        F.check("w6: the current reader still sees the last wait", !!wait && wait.refs.length === 1 && wait.refs[0].number === 7 && wait.by === "pm-cli",
          JSON.stringify(wait));
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      }
    },

    validate() {
      F.check("w1: 1 ref accepted", !rejected(ev("session_wait_set", { refs: refs(1), by: "user" })), "rejected");
      F.check("w1: 10 refs accepted", !rejected(ev("session_wait_set", { refs: refs(10), by: "user" })), "rejected");
      F.check("w1: 0 refs rejected", rejected(ev("session_wait_set", { refs: [], by: "user" })), "accepted");
      F.check("w1: 11 refs rejected", rejected(ev("session_wait_set", { refs: refs(11), by: "user" })), "accepted");
      const bad = [{ repo: "noslash", number: 1 }, { repo: "o/r", number: 0 }, { repo: "o/r", number: 1.5 }, { repo: "o/r", number: "1" }, null];
      bad.forEach((r, i) => F.check(`w1: malformed ref ${i} rejected`,
        rejected(ev("session_wait_set", { refs: [r], by: "user" })), JSON.stringify(r)));
      F.check("w1: clear with by accepted", !rejected(ev("session_wait_clear", { by: "user" })), "rejected");
      F.check("w1: clear without by rejected", rejected(ev("session_wait_clear", {})), "accepted");
    },

    projectionKey() {
      F.check("w2: PROJECTION_KEYS includes session_wait", Array.from(SIO.PROJECTION_KEYS || []).includes("session_wait"),
        JSON.stringify(SIO.PROJECTION_KEYS));
    },

    // A stream written by newer code (an unknown kind) is still read, and other events still append.
    unknownKindTolerated() {
      const sid = wfSession("w3");
      const st = JSON.parse(F.rawState(sid));
      const seq = st.events.length + 1;
      st.events.push({ kind: "future_kind_f2828", seq, at: new Date().toISOString(), provenance: "declared", origin: "f2828-future" });
      fs.writeFileSync(F.statePath(sid), JSON.stringify(st));
      let read = null;
      try { read = SIO.readState(sid); } catch (e) { read = e; }
      F.check("w3: readState tolerates the unknown kind", !!read && !(read instanceof Error) && !!read.current,
        String(read && read.message));
      let threw = null;
      try { SIO.appendEvents(sid, [{ kind: "step_annotation", step: "research", key: "reopen_reason", value: "w3", provenance: "observed", origin: "f2828" }]); }
      catch (e) { threw = e; }
      F.check("w3: a later append still succeeds", threw === null, threw && threw.message);
      const after = JSON.parse(F.rawState(sid)).events;
      F.check("w3: the unknown event is kept and seq stays contiguous", after.length === seq + 1
        && after[seq - 1].kind === "future_kind_f2828" && after.every((e, i) => e.seq === i + 1), JSON.stringify(after.map((e) => e.seq)));
    },

    inheritanceKeepsWait() {
      const W = load("hooks/lib/session-wait/write.js");
      const up = wfSession("w4-up");
      W.setWait(up, [{ repo: "o/r", number: 4 }], "user");
      const down = F.newSid("w4-down");
      const created = SIO.createInitialState(down, { cwd: os.tmpdir(), git_branch: "feature/f2828" });
      SIO.writeState(down, created);
      load("hooks/workflow-state/inheritance.js").applyInheritance(down, created.created_at, up);
      const wait = (SIO.readState(down) || {}).session_wait;
      F.check("w4: the session-downstream keeps the wait", !!wait && Array.isArray(wait.refs)
        && wait.refs.length === 1 && wait.refs[0].number === 4 && wait.by === "user", JSON.stringify(wait));
    },

    // Re-running workflow_init is not progress. The real re-run path is the re-emitted workflow_init
    // sentinel: recordStepVerdict(gate "sentinel") has no advance-style `already` return, so it reaches
    // resetDownstreamOfWorkflowInit and appends the declared pending batch.
    workflowInitRerunKeepsWait() {
      const W = load("hooks/lib/session-wait/write.js");
      const sid = wfSession("w5");
      W.setWait(sid, [{ repo: "o/r", number: 5 }], "user");
      const before = JSON.parse(F.rawState(sid)).events.length;
      const res = load("hooks/workflow-state/record-step-verdict.js").recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" });
      F.check("w5: the workflow_init re-run is recorded", !!res && res.ok === true && res.already === false && !res.kind, JSON.stringify(res));
      const added = JSON.parse(F.rawState(sid)).events.slice(before);
      F.check("w5: the re-run appended workflow_init complete",
        added.some((e) => e.kind === "step_status" && e.step === "workflow_init" && e.status === "complete"), JSON.stringify(added.map((e) => e.kind)));
      F.check("w5: the re-run appended the downstream reset batch (pending, workflow-init-downstream-reset)",
        added.some((e) => e.kind === "step_status" && e.status === "pending" && e.origin === "workflow-init-downstream-reset"),
        JSON.stringify(added.map((e) => [e.kind, e.status, e.origin])));
      const wait = (SIO.readState(sid) || {}).session_wait;
      F.check("w5: the wait survives the workflow_init re-run", !!wait && Array.isArray(wait.refs) && wait.refs.length === 1
        && wait.refs[0].number === 5 && wait.by === "user", JSON.stringify(wait));
    },
  };
};

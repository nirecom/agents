"use strict";
// Cases of ../feature-3026-wip-holder-retarget.js (#3396): `resume-session-detect --from` records the title for the hook
// where the host's tool cannot say who asked for it, and leaves in `rename` only the tool call. No case markers.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

// The world pins its own state and plans folders when it is loaded; the entry's are back in place outside a case.
const PINS = ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR"];
const read = () => PINS.map((k) => process.env[k]);
const write = (values) => PINS.forEach((k, i) => { process.env[k] = values[i]; });
const outside = read();
const W = require("../feature-2576-from-handoff/rename-title-world");
const inside = read();
write(outside);
const pinned = (fn) => { write(inside); try { return fn(); } finally { write(outside); } };
const it = (name, fn) => test(name, () => pinned(fn));

const { HOSTS, DESKTOP_TOOL, PENDING } = require("../../hooks/feature-3326-session-title/hosts");
const { BAD } = require("../../hooks/feature-3326-session-title/secret-texts");
const { upstream, from } = W;
const mine = () => upstream(() => "mine", { by: "user" });
const work = (sfx) => `#9 Old${sfx}`;
const desktopCall = (title) => ({ tool: DESKTOP_TOOL, input: { session_id: "self", title } });
const CALLS = { desktop: desktopCall, cli: () => undefined, background: () => undefined };

// here(host) -> this session in that host. ends(u): a --from run whose exit is 0 and whose inheritance is ok -> rename.
function here(host) {
  const d = W.downstream({ entry: HOSTS[host].entry });
  d.env = HOSTS[host].env;
  d.file = W.control(d.sid, PENDING);
  d.pending = () => { try { return JSON.parse(fs.readFileSync(d.file, "utf8")); } catch (_) { return null; } };
  d.put = (o) => W.C.plant(d.file, JSON.stringify(Object.assign({ id: "earlier", name: "Earlier", asked: false, at: 1, kind: "summary" }, o)));
  d.ends = (u) => from(u, d, { env: d.env });
  return d;
}
const holds = (d, name, asked) => {
  const p = d.pending();
  assert.ok(p, "no record");
  assert.deepStrictEqual({ name: p.name, asked: p.asked, kind: p.kind }, { name, asked, kind: "resume" });
  assert.ok(typeof p.id === "string" && p.id && Number.isFinite(p.at), JSON.stringify(p));
  return p;
};

function means() {
  for (const host of Object.keys(CALLS)) {
    it(`${host}: a user title is recorded as the user's`, () => {
      const d = here(host);
      assert.deepStrictEqual(d.ends(mine()), CALLS[host]("mine"));
      holds(d, "mine", true);
    });
    it(`${host}: the hook's title is recorded as the hook's, with this session's sid`, () => {
      const d = here(host);
      assert.deepStrictEqual(d.ends(upstream(work)), CALLS[host](work(d.sfx)));
      holds(d, work(d.sfx), false);
    });
  }
  it("VS Code: the tool says who asked, so nothing is recorded", () => {
    for (const [u, nameOf, asked] of [[mine(), () => "mine", true], [upstream(work), work, false]]) {
      const d = here("vscode");
      W.is(d.ends(u), nameOf(d.sfx), asked);
      assert.strictEqual(d.pending(), null);
    }
  });
  it("no means to rename: neither a call nor a record", () => {
    const quiet = here("cli");
    quiet.env = Object.assign({}, quiet.env, { CLAUDE_CODE_SESSION_ATTENDED: "0" });
    for (const d of [here("print"), quiet]) {
      assert.strictEqual(d.ends(mine()), undefined);
      assert.strictEqual(d.pending(), null);
    }
  });
  it("a title that is refused is neither recorded nor returned", () => {
    for (const host of ["desktop", "cli"]) {
      const u = upstream((sfx) => `r${sfx}`, { own: { started_at: 1, emitted_at: 1, summary_noted_at: 1 } });
      u.rename(BAD + u.sfx);
      const d = here(host);
      assert.strictEqual(d.ends(u), undefined);
      assert.strictEqual(d.pending(), null);
    }
  });
  // The session-upstream was renamed with the Desktop tool, and its hook has not run since.
  for (const [label, recorded] of [["a run after its record is the hook's", true], ["a run without a record is the user's", false]]) {
    it(`a session-upstream renamed with the Desktop tool: ${label}`, () => {
      for (const host of ["desktop", "cli", "vscode"]) {
        const u = upstream((sfx) => `r${sfx}`, { own: { started_at: 1, emitted_at: 1, summary_noted_at: 1 } });
        const title = `Fix login${u.sfx}`;
        if (recorded) W.C.plant(W.control(u.sid, PENDING), JSON.stringify({ id: "of-upstream", name: title, asked: false, at: W.tick(), kind: "summary" }));
        u.rename(title, { tool: DESKTOP_TOOL, input: { session_id: "self", title } });
        const d = here(host);
        const got = d.ends(u);
        const name = `Fix login${d.sfx}`;
        if (host === "vscode") { W.is(got, name, !recorded); continue; }
        assert.deepStrictEqual(got, CALLS[host](name));
        holds(d, name, !recorded);
      }
    });
  }
  it("a terminal: the next prompt shows the recorded title, and the user's title stays after it", () => {
    const d = here("cli");
    W.hook(d, W.RESUME, d.env);
    d.ends(mine());
    assert.strictEqual(W.hook(d, "hello", d.env).title, "mine");
    d.title("mine");
    assert.strictEqual(W.hook(d, "/wf-init #12", d.env).title, null);
  });
}

function once() {
  for (const host of Object.keys(CALLS)) {
    it(`${host}: --from again with the same title records nothing new and gives no call`, () => {
      const d = here(host);
      const u = mine();
      d.ends(u);
      const first = holds(d, "mine", true);
      assert.strictEqual(d.ends(u), undefined);
      assert.deepStrictEqual(d.pending(), first);
    });
  }
  it("--from again after the title changed records the new one", () => {
    const d = here("desktop");
    const u = mine();
    d.ends(u);
    const first = holds(d, "mine", true);
    u.typed("renamed since");
    assert.deepStrictEqual(d.ends(u), desktopCall("renamed since"));
    assert.notStrictEqual(holds(d, "renamed since", true).id, first.id);
  });
  it("an equal name of another origin, or one the hook has finished with, is recorded again", () => {
    for (const [plant, own] of [[{ kind: "resume", name: "mine", asked: false }, {}], [{ kind: "resume", name: "mine", asked: true }, { pending_done: "earlier" }]]) {
      const d = here("cli");
      d.put(plant);
      W.putOwn(d.sid, own);
      d.ends(mine());
      assert.notStrictEqual(holds(d, "mine", true).id, "earlier");
    }
  });
  for (const kind of ["summary", "noted"]) {
    it(`the title replaces a ${kind} record the hook has not taken`, () => {
      const d = here("cli");
      d.put({ kind });
      d.ends(mine());
      holds(d, "mine", true);
    });
  }
}

function failures() {
  // A folder in the place of the record: it cannot be replaced by a file.
  it("the record cannot be written: no rename, and the rest of the answer and the exit code are the same", () => {
    for (const host of ["desktop", "cli"]) {
      const good = here(host);
      const bad = here(host);
      fs.mkdirSync(path.join(bad.file, "x"), { recursive: true });
      // Each run has its own upstream; only that run's own upstream id is masked, so any other id still differs.
      const [a, b] = [good, bad].map((d) => {
        const u = mine();
        return JSON.parse(JSON.stringify(W.spawn(d, ["--from", u.sid], d.env)).replaceAll(u.sid, "<upstream>"));
      });
      holds(good, "mine", true);
      assert.strictEqual(b.rename, undefined);
      assert.deepStrictEqual(Object.keys(b).sort(), Object.keys(a).filter((k) => k !== "rename").sort());
      for (const k of ["type", "availability", "inherit_result"]) assert.deepStrictEqual(b[k], a[k], k);
    }
  });
  test("at the same time as a summary: the inherited title is what stays recorded", async () => {
    const CLI = path.join(W.C.ROOT, "bin", "record-session-title");
    assert.ok(fs.existsSync(CLI), "bin/record-session-title does not exist");
    const { d, runs } = pinned(() => {
      const session = here("cli");
      const u = mine();
      const env = Object.assign({}, process.env, W.CAPABLE, session.env, { CLAUDE_CODE_SESSION_ID: session.sid, CLAUDE_TRANSCRIPT_BASE_DIR: W.C.TBASE });
      const start = (args) => new Promise((resolve, reject) => {
        const p = cp.spawn(process.execPath, args, { cwd: W.C.SCRATCH, env, stdio: "ignore" });
        p.on("error", reject);
        p.on("exit", resolve);
      });
      return { d: session, runs: [start([W.C.CLI, "--from", u.sid]), ...["one", "two"].map((t) => start([CLI, "--summary", t]))] };
    });
    assert.strictEqual((await Promise.all(runs))[0], 0);
    holds(d, "mine", true);
  });
}

module.exports = { means, once, failures, cleanup: W.C.cleanup };

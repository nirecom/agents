"use strict";
// #3326: `resume-session-detect --from` returns rename {tool, input}: the title this session takes over. A run
// without --from returns none. No case markers; each export registers its tests.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { HOSTS, PENDING } = require("../../hooks/feature-3326-session-title/hosts");
const W = require("./rename-title-world");

const { upstream, downstream, pmValue, from, is } = W;
const work = (sfx) => `#9 Old${sfx}`;
const user = { by: "user" };
const none = (got, msg) => assert.strictEqual(got, undefined, msg);

function order() {
  for (const [label, env, entry] of [
    ["ENTRYPOINT cli", { CLAUDE_CODE_ENTRYPOINT: "cli" }],
    ["SESSION_ATTENDED 0", { CLAUDE_CODE_SESSION_ATTENDED: "0" }],
    ["no sessions entry", {}, false],
  ]) {
    test(`order 1: ${label} -> no rename for a work and a PM session`, () => {
      none(from(upstream(work), downstream({ entry }), { env }));
      none(from(upstream(work), downstream({ entry, pm: pmValue() }), { env }));
      const d = downstream();
      is(from(upstream(work), d), work(d.sfx), false);
    });
  }
  test("order 2: this session's title is the user's -> no rename, for a work and a PM session", () => {
    for (const pm of [undefined, pmValue()]) {
      const d = downstream({ pm });
      d.title("picked here");
      none(from(upstream(work), d));
    }
  });
  test("order 2: a title of the hook's here does not stop the rename", () => {
    const d = downstream();
    W.hook(d, "hello");
    d.title(`r${d.sfx}`);
    is(from(upstream(work), d), work(d.sfx), false);
  });
  test("order 3: a failed inheritance -> no rename, for a work and a PM session", () => {
    for (const pm of [undefined, pmValue()]) {
      const d = downstream({ pm });
      W.C.mod("hooks/workflow-state").markStep(d.sid, "workflow_init", "complete");
      none(from(upstream(() => "mine", user), d, { inherit: "failed" }));
    }
  });
  test("order 4: an inheritance that was not attempted has not failed -> the title is returned", () => {
    const d = downstream({ stateless: true });
    is(from(upstream(work), d, { inherit: "unattempted" }), work(d.sfx), false);
    is(from(upstream(() => "mine", user), downstream({ stateless: true }), { inherit: "unattempted" }), "mine", true);
  });
  test("a run without --from answers the detection only, in a session that can rename", () => {
    const idle = downstream();
    W.hook(idle, "hello");
    idle.title(`r${idle.sfx}`);
    assert.deepStrictEqual(W.plain(idle), { type: "none", reason: "no_in_progress" });
    const busy = downstream({ pm: pmValue() });
    W.C.mod("hooks/workflow-state").markStep(busy.sid, "workflow_init", "in_progress");
    assert.deepStrictEqual(W.plain(busy), { type: "skill", step: "workflow_init", skill: "workflow-init" });
  });
}

function choice() {
  test("a user title of the session-upstream -> true, for a work and a PM session", () => {
    for (const pm of [undefined, pmValue()]) is(from(upstream(() => "mine", user), downstream({ pm })), "mine", true);
  });
  test("a title the user asked the LLM for -> true, even when it is the last name of a record without a history", () => {
    const u = upstream(work, { own: { emitted_at: 1 } });
    u.rename(u.name, { asked: true });
    const d = downstream();
    is(from(u, d), work(d.sfx), true);
  });
  test("a PM session -> the hook's PM name, false", () => {
    const d = downstream({ pm: pmValue("PM-down") });
    is(from(upstream(work), d), `[PM] PM-down: theme${d.sfx}`, false);
  });
  for (const [label, titleOf] of [["work name", work], ["none name", (sfx) => `r${sfx}`]]) {
    test(`the hook's ${label} -> false, with this session's sid`, () => {
      const d = downstream();
      is(from(upstream(titleOf), d), titleOf(d.sfx), false);
    });
  }
  test("a summary title the hook has not taken in yet -> false", () => {
    const u = upstream((sfx) => `r${sfx}`, { own: { emitted_at: 1 } });
    u.rename(`Fix login${u.sfx}`);
    const d = downstream();
    is(from(u, d), `Fix login${d.sfx}`, false);
  });
  test("the session-upstream is judged by its own record, not by a different shared one", () => {
    const d = downstream();
    is(from(upstream(work, { shared: { last_emitted: "another name" } }), d), work(d.sfx), false);
    is(from(upstream(() => "mine", { by: "user", shared: { last_emitted: "mine" } }), downstream()), "mine", true);
  });
  test("a PM session-upstream with the hook's name, and no PM here -> no rename; with a user title -> true", () => {
    none(from(upstream((sfx) => `[PM] PM-up: theme${sfx}`, { pm: pmValue("PM-up") }), downstream()));
    is(from(upstream(() => "mine", { by: "user", pm: pmValue("PM-up2") }), downstream()), "mine", true);
  });
  test("no title in either session -> no rename, though the session-upstream's records keep an old name", () => {
    none(from(upstream(work, { untitled: true }), downstream()));
    const d = downstream();
    is(from(upstream(work), d), work(d.sfx), false);
  });
  test("the session-upstream's transcript is found by sid when the recorded path is gone", () => {
    is(from(upstream(() => "mine", { by: "user", located: true }), downstream()), "mine", true);
  });
  test("a readable recorded transcript wins over another one found by sid", () => {
    const u = upstream(() => "mine", user);
    W.C.plant(W.located(u.sid), W.R.text([W.R.titleRow(u.sid, "stale copy")]));
    is(from(u, downstream()), "mine", true);
  });
  // renamed() -> this session after the hook replaced its title with the PM name, which no transcript row shows yet.
  const renamed = () => {
    const d = downstream();
    d.old = `r${d.sfx}`;
    assert.strictEqual(W.hook(d, "hello").title, d.old);
    d.title(d.old);
    d.patch((st) => { st.pm = pmValue("PM-same"); });
    d.now = `[PM] PM-same: theme${d.sfx}`;
    assert.strictEqual(W.hook(d, W.RESUME).title, d.now);
    return d;
  };
  test("the hook's name of the same prompt is not in the transcript yet -> still returned", () => {
    const d = renamed();
    is(from(upstream(work), d), d.now, false);
  });
  test("the replaced hook title set again by the rename tool is the hook's, though asked for -> still returned", () => {
    const d = renamed();
    d.rename(d.old, { asked: true });
    is(from(upstream(work), d), d.now, false);
  });
  test("the replaced title given again by a typed /rename is the user's -> no rename", () => {
    const d = renamed();
    d.typed(d.old);
    none(from(upstream(work), d));
  });
  // One custom-title row is one change of the name, so replaced_turns is 1 there.
  for (const [label, fields, returned] of [
    ["is still returned when the name changed no more after it", { replaced_turns: 1 }, true],
    ["is the user's when user_base shows it", { replaced_turns: 1, user_base: { name: "mine", shown: "mine" } }, false],
    ["is the user's when replaced_turns is missing", {}, false],
    ["is the user's when the hook replaced another title", { replaced: "else", replaced_turns: 1 }, false],
  ]) {
    test(`the replaced title ${label} -> ${returned ? "a" : "no"} rename`, () => {
      const d = downstream();
      d.title("mine");
      W.putOwn(d.sid, Object.assign({ last_emitted: `r${d.sfx}`, emitted_at: 1, replaced: "mine" }, fields));
      const got = from(upstream(work), d);
      if (returned) is(got, work(d.sfx), false); else none(got);
    });
  }
  // Right after a /clear: a title copied from the clear origin is not this session's own, any other one is the user's.
  // row: whether the transcript names the clear origin; origin: that session's title (null: it has none).
  for (const [label, { row = true, origin, title, returned }] of [
    ["the clear origin's title", { origin: () => "old work", title: () => "old work", returned: true }],
    ["the clear origin's title with its sid", { origin: (sfx) => `Old${sfx}`, title: (sfx) => `Old${sfx}`, returned: true }],
    ["another title with the clear origin's sid", { origin: (sfx) => `Old${sfx}`, title: (sfx) => `Older${sfx}`, returned: true }],
    ["a name other than the clear origin's", { origin: () => "old work", title: () => "picked here", returned: false }],
    ["a name with a third session's sid", { origin: () => "old work", title: () => "picked sid-0badc0de", returned: false }],
    ["a name, with no clear origin", { row: false, origin: () => "old work", title: () => "old work", returned: false }],
    ["a name, with an untitled clear origin", { origin: null, title: () => "picked here", returned: false }],
    ["a third session's sid, with no clear origin", { row: false, origin: () => "old work", title: () => "Old sid-0badc0de", returned: true }],
    ["a third session's sid, with an untitled clear origin", { origin: null, title: () => "Old sid-0badc0de", returned: true }],
  ]) {
    test(`right after a /clear: ${label} -> ${returned ? "a" : "no"} rename, seen by the hook or only after it`, () => {
      for (const seen of [true, false]) {
        const old = upstream(origin || (() => "x"), { untitled: !origin });
        const d = downstream();
        if (row) d.append([W.R.clearOriginRow(d.sid, old.sid)]);
        if (seen) d.title(title(old.sfx));
        assert.ok(W.SN.armResumeMark(d.sid, "clear"));
        W.hook(d, W.RESUME);
        if (!seen) d.title(title(old.sfx));
        const got = from(upstream(() => "mine", user), d);
        if (returned) is(got, "mine", true); else none(got, `seen by the hook: ${seen}`);
      }
    });
  }
  test("--from again: a false title comes back the same, a true one that was applied does not", () => {
    const u = upstream(work);
    const d = downstream();
    W.hook(d, W.RESUME); // in a real session the hook runs before the CLI: its first run starts the count of the renames
    for (let i = 0; i < 2; i += 1) {
      is(from(u, d), work(d.sfx), false);
      d.rename(work(d.sfx));
    }
    const mine = upstream(() => "mine", user);
    const e = downstream();
    W.hook(e, W.RESUME);
    is(from(mine, e), "mine", true);
    e.rename("mine", { asked: true });
    none(from(mine, e));
  });
}

function assembly() {
  test("the session-upstream's wait decoration goes: the hook's name and the user's", () => {
    const d = downstream();
    is(from(upstream((sfx) => `-#9 wait #7600 Old${sfx}`), d), work(d.sfx), false);
    const u = upstream(() => "-wait #7600 mine", { own: { user_base: { name: "mine", shown: "-wait #7600 mine" } } });
    is(from(u, downstream()), "mine", true);
  });
  test("a wait of this session decorates the title, within NAME_MAX and with the sid kept", () => {
    const here = { waits: true, cwd: W.homeRepo() };
    for (const lead of ["#9", "-#9 wait #7600"]) {
      const d = downstream();
      is(from(upstream((sfx) => `${lead} Old${sfx}`, { wait: true }), d, here), `-#9 wait #7600 Old${d.sfx}`, false);
    }
    const e = downstream();
    const r = from(upstream((sfx) => "m".repeat(200 - sfx.length) + sfx, { by: "user", wait: true }), e, here);
    assert.ok(r && r.input, `no rename call: ${JSON.stringify(r)}`);
    const { name, isAskedFor } = r.input;
    assert.ok(name.length > 195 && name.length <= 200, `${name.length}: ${name}`);
    assert.ok(/^-wait #7600 m+…? sid-/.test(name) && name.endsWith(e.sfx), name);
    assert.strictEqual(isAskedFor, true);
  });
  for (const [head, want] of [["[PM]", "[PM] mine"], ["[PML2]", "[PML2] mine"], ["[PM]-obsolete", "[PM] mine"], ["[PM-retired]", "mine"], ["[PML2-retired]", "mine"]]) {
    test(`a user title with the head ${head} -> "${want}", in a session without a PM and in a PM session`, () => {
      is(from(upstream(() => `${head} mine`, user), downstream()), want, true);
      is(from(upstream(() => `${head} mine`, user), downstream({ pm: pmValue() })), want, true);
    });
  }
  test("a user title keeps its retired head in a retired PM session", () => {
    const pm = pmValue("PM-gone", { archived_at: "2026-11-05T00:00:00.000Z" });
    is(from(upstream(() => "[PM-retired] mine", user), downstream({ pm })), "[PM-retired] mine", true);
  });
  test("a level head goes from the hook's title and from a user's retired one", () => {
    const d = downstream();
    is(from(upstream((sfx) => `[PM-retired] Old theme${sfx}`), d), `Old theme${d.sfx}`, false);
    const u = upstream(() => "[PM-retired] mine", { own: { user_base: { name: "mine", shown: "[PM-retired] mine" } } });
    is(from(u, downstream()), "mine", true);
  });
  test("another session's sid stays, and a title without a sid gets none", () => {
    is(from(upstream(() => "mine sid-0badc0de", user), downstream()), "mine sid-0badc0de", true);
    is(from(upstream(() => "#9 Old sid-0badc0de"), downstream()), "#9 Old sid-0badc0de", false);
    is(from(upstream(() => "#9 Old"), downstream()), "#9 Old", false);
  });
  test("newlines, tabs and control characters: the name is one line", () => {
    const d = downstream();
    is(from(upstream((sfx) => `my\nown\tname\u0007here${sfx}`, user), d), `my own name here${d.sfx}`, true);
  });
  test("the title records of both sessions are left as they were", () => {
    const u = upstream(work);
    const d = downstream();
    W.hook(d, "hello");
    d.title(`r${d.sfx}`);
    const before = W.recordsOf(u.sid, d.sid);
    assert.ok(before.every(Boolean), "fixture: a record is missing");
    is(from(u, d), work(d.sfx), false);
    assert.deepStrictEqual(W.recordsOf(u.sid, d.sid), before);
  });
}

// A -> B -> C in terminals (#3396): B gets A's title from the hook, so only B's records tell C whose title it is.
function chain() {
  const { env, entry } = HOSTS.cli;
  const recordOf = (d) => {
    const file = W.control(d.sid, PENDING);
    assert.ok(fs.existsSync(file), "no record");
    const { name, asked, kind } = JSON.parse(fs.readFileSync(file, "utf8"));
    return { name, asked, kind };
  };
  const summary = () => {
    const a = upstream((sfx) => `r${sfx}`, { own: { emitted_at: 1 } });
    a.rename(`Fix login${a.sfx}`);
    return a;
  };
  for (const [label, up, nameOf, asked] of [
    ["the user's title", () => upstream(() => "mine", user), () => "mine", true],
    ["an applied summary", summary, (sfx) => `Fix login${sfx}`, false],
  ]) {
    for (const later of [false, true]) {
      test(`A -> B -> C: ${label} keeps its origin in C's record${later ? ", also after one more prompt in B" : ""}`, () => {
        const b = downstream({ entry });
        W.hook(b, W.RESUME, env);
        none(from(up(), b, { env }));
        const name = nameOf(b.sfx);
        assert.deepStrictEqual(recordOf(b), { name, asked, kind: "resume" });
        assert.strictEqual(W.hook(b, "hello", env).title, name);
        b.title(name);
        if (later) assert.strictEqual(W.hook(b, "hello", env).title, null);
        const c = downstream({ entry });
        none(from(b, c, { env }));
        assert.deepStrictEqual(recordOf(c), { name: nameOf(c.sfx), asked, kind: "resume" });
      });
    }
  }
}

module.exports = { order, choice, assembly, chain };

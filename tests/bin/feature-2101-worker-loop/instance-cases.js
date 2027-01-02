"use strict";
// Instance cases of ../feature-2101-worker-loop.js: selection, calls, context, compactions, blocks, models.
// No case markers: the entry wraps each exported function.

const assert = require("node:assert/strict");
const { test } = require("node:test");
const W = require("./world");

const { log, sub, session, world, measure, total, group, instances, has, cost, shift, SINCE, UNTIL, MID } = W;

// calls(n, u): a log of n equal calls. one(...logs): a world of one session with these test-writers.
function calls(n, u = { input: 10 }, options) {
  const l = log(options);
  for (let i = 0; i < n; i++) l.call(u);
  return l;
}
const one = (...logs) => world(session({ main: calls(1), subs: logs.map((l) => sub("test-writer", l)) }));

function selection() {
  test("an instance is selected by its start, both ends of the period included, in every project", () => {
    const starts = [shift(SINCE, -1000), SINCE, UNTIL, shift(UNTIL, 1000)];
    const base = world(...starts.map((at, i) => session({ project: `C--proj-${i}`, subs: [sub("test-writer", calls(1, { input: i + 1 }, { at }))] })));
    const m = measure(base);
    assert.deepEqual(instances(m).map((r) => r.weighted).sort(), [cost({ input: 2 }), cost({ input: 3 })]);
    has(total(m), { instances: 2, weighted: cost({ input: 5 }) });
  });
  test("a record after --until is not used; one without a time has the time of the record before it", () => {
    const l = log({ at: shift(UNTIL, -1000) });
    l.call({ input: 100 });
    l.call({ input: 200 }, { more: { timestamp: undefined } });
    l.jump(UNTIL).call({ input: 300 });
    l.call({ input: 4000 });
    l.call({ input: 50000 }, { more: { timestamp: undefined } });
    l.compact();
    has(instances(measure(one(l)))[0], { calls: 3, compactions: 0, weighted: cost({ input: 600 }) });
  });
  test("a record copied by a resume counts once, in the instance that started first", () => {
    const first = log();
    first.call({ input: 100 });
    const copied = first.call({ input: 200 });
    const second = log({ at: shift(MID, 60000) });
    second.lines.push(copied);
    second.call({ input: 300 });
    // The later instance has the file name that sorts first.
    const base = world(session({ subs: [sub("test-writer", second, "agent-a"), sub("test-writer", first, "agent-b")] }));
    const rows = instances(measure(base)).map((r) => [r.calls, r.weighted]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(rows, [[1, cost({ input: 300 })], [2, cost({ input: 300 })]]);
  });
  test("the writers are measured by default, and --agent names others", () => {
    const base = world(session({ subs: ["test-writer", "code-writer", "test-reviewer"].map((t) => sub(t, calls(1))) }));
    const types = (args) => [...new Set(measure(base, args).tables.aggregate.map((r) => r.agent))].sort();
    assert.deepEqual(types(), ["code-writer", "test-writer"]);
    assert.deepEqual(types([...W.PERIOD, "--agent", "test-reviewer"]), ["test-reviewer"]);
    assert.deepEqual(types([...W.PERIOD, "--agent", "test-reviewer", "--agent", "code-writer"]), ["code-writer", "test-reviewer"]);
  });
  test("a subagent whose .meta.json is missing or broken is left out and counted", () => {
    const m = measure(world(session({ subs: [sub("test-writer", calls(1)), sub(null, calls(1)), sub("{broken", calls(1))] })));
    has(total(m), { instances: 1 });
    assert.equal(m.excluded.subagent_without_meta, 2);
  });
}

function callCounts() {
  test("a message id is one call with the usage of its first record", () => {
    const l = log();
    l.call({ input: 100, write: 200, read: 1000, output: 10 }, { id: "msg-same" });
    l.call({ input: 900, write: 900, read: 9000, output: 90 }, { id: "msg-same" });
    l.call({ output: 7 });
    has(instances(measure(one(l)))[0], { calls: 2, weighted: cost({ input: 100, write: 200, read: 1000, output: 17 }) });
  });
  test("a <synthetic> record and a compact summary are not calls", () => {
    const l = calls(1);
    l.call({ input: 5000 }, { model: "<synthetic>" });
    l.call({ input: 5000 }, { more: { isCompactSummary: true } });
    l.compact("summary");
    has(instances(measure(one(l)))[0], { calls: 1, weighted: cost({ input: 10 }), instance_model: "m-one" });
  });
  test("the aggregate has the median, the third quartile and the maximum of the calls", () => {
    has(total(measure(one(...[10, 1, 4, 2, 3].map((n) => calls(n))))), { instances: 5, calls_median: 3, calls_p75: 4, calls_max: 10 });
  });
  test("an instance is long from 100 calls on, with its share of the calls and of the consumption", () => {
    const row = total(measure(one(calls(100, { input: 10 }), calls(99, { input: 20 }))));
    has(row, { long_instances: 1, long_calls_share: 100 / 199, long_weighted_share: 1000 / 2980 });
  });
}

function compactions() {
  // contexts(...parts): calls with these context sizes, a compaction between the parts.
  const contexts = (...parts) => {
    const l = log();
    parts.forEach((sizes, i) => {
      if (i > 0) l.compact("summary");
      for (const n of sizes) l.call({ input: 10, write: 20, read: n - 30, output: 999 });
    });
    return l;
  };
  test("the context is read at the start of an instance and on both sides of each compaction", () => {
    const m = measure(one(contexts([100, 200], [50, 300], [60]), contexts([400], [80]), contexts([500, 500, 450], [70]), contexts([550, 550, 550, 550])));
    has(total(m), {
      ctx_start: 450, ctx_before: 350, ctx_after: 65, first_compaction: 2, compaction_interval: 11 / 4, compactions: 4, compacted_instances: 3,
    });
    assert.deepEqual(instances(m).map((r) => [r.ctx_start, r.compactions]).sort((a, b) => a[0] - b[0]), [[100, 2], [400, 1], [500, 1], [550, 0]]);
  });
  test("three compactions make an instance heavy, two do not", () => {
    const row = total(measure(one(contexts([100], [100], [100], [100]), contexts([300], [300], [300]))));
    const weigh = (n) => cost({ input: 10, write: 20, read: n - 30, output: 999 });
    has(row, { heavy_instances: 1, heavy_weighted_share: (4 * weigh(100)) / (4 * weigh(100) + 3 * weigh(300)) });
  });
}

function blocks() {
  const MARKER = "[block-case-markers]";
  const COMMENT = "Comment-block size:";
  const SIZE = "File size: ";
  const blocked = (...results) => {
    const l = log();
    for (const [text, error = true] of results) l.tool("Edit", { file_path: "/f.js" }, text, { error });
    return instances(measure(one(l)))[0];
  };
  test("a blocked tool counts once, as the first kind it matches", () => {
    has(blocked([`${MARKER} x`], [`${SIZE}9, ${COMMENT} 12, ${MARKER}`], [`${SIZE}900 ${COMMENT} 12`], [`hook: ${SIZE}900`],
      [[{ type: "text", text: `hook: ${SIZE}700` }]], [`${SIZE}501`]), { block_case_marker: 2, block_comment: 1, block_file_size: 3 });
  });
  test("a failed command, a result that is no error, another block and a late match are not counted", () => {
    has(blocked([`Exit code 1\n${MARKER}`], [`${COMMENT} 12`, false], ["[enforce-worktree] not in a worktree"], [`${"x".repeat(600)}${SIZE}900`]),
      { block_case_marker: 0, block_comment: 0, block_file_size: 0 });
  });
}

function models() {
  const mixed = (costs) => {
    const l = log();
    for (const [model, input] of costs) l.call({ input }, { model });
    return l;
  };
  const base = world(
    session({
      sid: "sid-big", main: mixed([["m-small", 1], ["m-small", 1], ["m-big", 100]]),
      subs: [sub("test-writer", mixed([["m-mid", 10], ["m-mid", 10], ["m-high", 30]])), sub("test-writer", mixed([["m-mid", 40]])), sub("code-writer", mixed([["m-mid", 7]]))],
    }),
    session({ sid: "sid-orphan", subs: [sub("test-writer", mixed([["m-mid", 60]]))] }),
    session({ sid: "sid-idle", main: mixed([["m-small", 1]]), subs: [sub("test-writer", (() => { const l = log(); l.user("prompt"); return l; })())] }),
  );
  test("the key is the agent type, the top model of the session and the top model of the instance", () => {
    const m = measure(base);
    has(group(m, "test-writer", "m-big", "m-high"), { instances: 1, weighted: cost({ input: 50 }) });
    has(group(m, "test-writer", "m-big", "m-mid"), { instances: 1, weighted: cost({ input: 40 }) });
    has(group(m, "test-writer", "unknown", "m-mid"), { instances: 1, weighted: cost({ input: 60 }) });
    has(group(m, "test-writer", "m-small", "none"), { instances: 1, weighted: 0 });
    has(group(m, "code-writer", "m-big", "m-mid"), { instances: 1 });
    has(total(m), { instances: 4, weighted: cost({ input: 150 }) });
    has(total(m, "code-writer"), { instances: 1, weighted: cost({ input: 7 }) });
  });
  test("an instance row names the session model and the instance model apart", () => {
    const pairs = instances(measure(base)).map((r) => `${r.session_model}/${r.instance_model}`).sort();
    assert.deepEqual(pairs, ["m-big/m-high", "m-big/m-mid", "m-small/none", "unknown/m-mid"]);
  });
}

function sums() {
  test("the aggregate adds up the blocks and the cat output of every instance", () => {
    // busy(markers, comments, sizes, chars): one cat per entry of chars, all of the same file.
    const busy = (markers, comments, sizes, chars) => {
      const l = log();
      const texts = [[markers, "[block-case-markers] x"], [comments, "Comment-block size: 12"], [sizes, "File size: 900"]];
      for (const [n, text] of texts) for (let i = 0; i < n; i++) l.tool("Edit", { file_path: "/f.js" }, text, { error: true });
      for (const n of chars) l.bash(`cat "${W.REPO}/a.txt"`, "c".repeat(n));
      return l;
    };
    const m = measure(one(busy(1, 2, 3, [100, 20]), busy(4, 6, 8, [1000, 300, 5])));
    const columns = ["block_case_marker", "block_comment", "block_file_size", "cat_chars", "cat_rereads", "cat_reread_chars"];
    const rows = instances(m).sort((a, b) => a.cat_chars - b.cat_chars).map((r) => columns.map((c) => r[c]));
    assert.deepEqual(rows, [[1, 2, 3, 120, 1, 20], [4, 6, 8, 1305, 2, 305]]);
    has(total(m), { block_case_marker: 5, block_comment: 8, block_file_size: 11, cat_chars: 1425, cat_rereads: 3, cat_reread_chars: 325 });
  });
}

module.exports = { selection, callCounts, compactions, blocks, models, sums };

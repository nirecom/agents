"use strict";
// Read, cat and context-growth cases of ../feature-2101-worker-loop.js. No case markers: the entry wraps each
// exported function.

const { test } = require("node:test");
const W = require("./world");

const { REPO, log, sub, session, world, measure, total, instances, has } = W;
const one = (...logs) => world(session({ subs: logs.map((l) => sub("test-writer", l)) }));
const row = (l) => instances(measure(one(l)))[0];
const file = (name) => `${REPO}/src/${name}`;
const ALL = {};
const range = (offset, limit) => ({ offset, limit });

function reads() {
  test("whole Reads, long results and the Read part of the tool results; a failed Read counts nowhere", () => {
    const l = log();
    l.read(file("a.js"), 20000);
    l.read(file("b.js"), 20001);
    l.read(file("c.js"), 100, { limit: 10 });
    l.read(file("d.js"), 50, { offset: 7 });
    l.tool("Read", { file_path: file("e.js") }, "x".repeat(30000), { error: true });
    l.tool("Grep", { pattern: "x" }, [{ type: "text", text: "g".repeat(3000) }, { type: "text", text: "g".repeat(2000) }]);
    const want = {
      reads: 4, reads_whole: 2, whole_share: 0.5, read_chars: 40151, read_chars_large: 20001, large_share: 20001 / 40151,
      result_chars: 45151, read_share: 40151 / 45151,
    };
    const m = measure(one(l));
    has(instances(m)[0], want);
    has(total(m), want);
  });
  test("the shares of the aggregate divide the sums, not the instances", () => {
    const small = log();
    small.read(file("a.js"), 10);
    const big = log();
    for (let i = 0; i < 3; i++) big.read(file(`${i}.js`), 10, range(1, 5));
    has(total(measure(one(small, big))), { reads: 4, reads_whole: 1, whole_share: 0.25 });
  });
}

function rereads() {
  const counts = (reread_compaction, reread_edit, reread_none, read_new_range) => ({ reread_compaction, reread_edit, reread_none, read_new_range });
  test("without compaction or edit, a range already read has no reason and any other is new", () => {
    const l = log();
    const f = file("a.js");
    l.read(f, 9, range(1, 100));
    l.read(f, 9, range(10, 11)); // none
    l.read(f, 9, range(101, 50)); // new
    l.read(f, 9, range(90, 31)); // none: inside the two ranges together
    l.read(f, 9, range(140, 20)); // new: lines 151 to 159
    l.read(f, 9, ALL); // new
    l.read(f.replace(/\//g, "\\").toUpperCase(), 9, range(500, 10)); // none: the same file to its end
    l.read(f, 9, { limit: 5 }); // none: starts at line 1
    l.read(file("other.js"), 9); // the first Read of a file is none of them
    has(row(l), counts(0, 0, 4, 3));
  });
  test("an own Edit or Write after the last Read is the reason, and the range starts over", () => {
    const l = log();
    for (const write of [(f) => l.edit(f), (f) => l.tool("Write", { file_path: f, content: "x" })]) {
      const f = file(`w${l.lines.length}.js`);
      l.read(f, 9);
      write(f);
      l.read(f, 9, range(1, 10)); // edit
      l.read(f, 9, range(20, 10)); // new
      l.read(f, 9, range(2, 3)); // none
    }
    l.read(file("quiet.js"), 9);
    l.read(file("quiet.js"), 9); // none: the edits were in other files
    has(row(l), counts(0, 2, 3, 2));
  });
  test("a compaction outranks an edit, and an edit from before it still counts as edited", () => {
    const l = log();
    l.read(file("both.js"), 9);
    l.edit(file("both.js"));
    l.read(file("plain.js"), 9);
    l.tool("Write", { file_path: file("made.js"), content: "x" });
    l.read(file("made.js"), 9);
    l.compact("summary");
    l.read(file("both.js"), 9); // compaction, edited
    l.read(file("plain.js"), 9, range(1, 10)); // compaction, not edited
    l.read(file("plain.js"), 9, range(50, 10)); // new: the range started over
    l.read(file("plain.js"), 9, range(1, 10)); // none
    l.compact("summary");
    l.read(file("both.js"), 9); // compaction, edited before the first one
    l.read(file("made.js"), 9); // compaction, edited
    l.read(file("plain.js"), 9); // compaction, not edited
    l.edit(file("plain.js")); // too late for the Reads above
    const m = measure(one(l));
    for (const r of [instances(m)[0], total(m)]) {
      has(r, { ...counts(5, 0, 1, 1), reread_compaction_unedited: 2, unedited_share: 0.4 });
    }
  });
}

function cats() {
  const q = (name) => `"${file(name)}"`;
  test("cat is counted after a leading cd, and a file read or shown before is a reread", () => {
    const l = log();
    const show = (command, chars) => l.bash(command, "c".repeat(chars));
    show(`cat ${q("a.txt")}`, 100);
    show(`cd ${REPO}/src && cat b.txt`, 200);
    show(`cat ${q("b.txt")}`, 30); // reread
    show(`cd ${REPO}/src; cat b.txt`, 40); // reread
    l.read(file("c.txt"), 9);
    show(`cat ${q("c.txt")}`, 50); // reread
    show("cat src/rel.txt", 60);
    show(`cat ${q("rel.txt")} | head -5`, 11); // reread
    show(`cat -n ${q("rel.txt")} 2>/dev/null`, 20); // reread
    show(`cat ${q("new.txt")}; echo ${q("a.txt")}`, 5);
    has(row(l), { cat_chars: 516, cat_rereads: 5, cat_reread_chars: 151 });
  });
  test("a cat that writes, a heredoc and a cat after another command are not counted", () => {
    const l = log();
    l.bash(`cat ${q("a.txt")}`, "c".repeat(10));
    l.bash(`cat > ${q("a.txt")}`, "c".repeat(100));
    l.bash("cat <<'EOF'\nx\nEOF", "c".repeat(200));
    l.bash(`echo x && cat ${q("a.txt")}`, "c".repeat(400));
    l.bash(`catalog ${q("a.txt")}`, "c".repeat(800));
    has(row(l), { cat_chars: 10, cat_rereads: 0, cat_reread_chars: 0 });
  });
  test("a cat does not make the next Read a reread", () => {
    const l = log();
    l.bash(`cat ${q("a.txt")}`, "c".repeat(10));
    l.read(file("a.txt"), 9);
    has(row(l), { reread_compaction: 0, reread_edit: 0, reread_none: 0, read_new_range: 0 });
  });
}

function growth() {
  const shares = (sums) => {
    const all = Object.values(sums).reduce((a, b) => a + b, 0);
    return Object.fromEntries(Object.entries(sums).map(([k, v]) => [`growth_${k}`, v / all]));
  };
  const text = (n) => "t".repeat(n);
  const textBlock = (n) => ({ type: "text", text: text(n) });
  // An attachment record has the injected wording in `rendered`; the size of its `attachment` object says nothing.
  const attach = (l, ...contents) => l.push({
    type: "attachment", attachment: { type: "file", content: text(7000) },
    ...(contents.length > 0 ? { rendered: contents.map((content) => ({ content })) } : {}),
  });
  test("the growth is the output of the call before and the items between, by their characters", () => {
    const l = log();
    // The output of a call is the largest of its records: 100, not 5.
    l.call({ input: 1000, output: 5 }, { id: "msg-two-records" });
    l.call({ input: 1000, output: 100 }, { id: "msg-two-records" });
    l.tools([["Read", { file_path: file("a.js") }, text(100)], ["Bash", { command: "ls" }, text(200)], ["Grep", { pattern: "x" }, text(300)]],
      { input: 1100, output: 50 });
    l.user(text(150));
    attach(l, text(150), [textBlock(60), textBlock(40)]); // 250 rendered characters: 400 injected with the prompt
    l.call({ input: 1650, output: 50 }); // +550: 50 output, 500 over 1000 characters
    l.compact(text(5000));
    l.call({ input: 300, output: 30 }); // after a compaction: no pair
    l.read(file("b.js"), 5000);
    l.call({ input: 290, output: 20 });
    l.lines[l.lines.length - 3].message.usage.input_tokens = 300; // the Read call: no growth before it or after it
    l.call({ input: 300 }); // +10: less than the output of 20
    attach(l, text(50));
    l.call({ input: 400 }); // +100: only a rendered attachment in between
    // An instance without a compaction is left out.
    const quiet = log();
    quiet.read(file("a.js"), 900, {});
    quiet.call({ input: 90000 });
    const m = measure(one(l, quiet));
    has(total(m), shares({ read: 50, bash: 100, tool: 150, output: 160, thinking: 0, injected: 300 }));
  });
  test("an attachment without rendered wording is not injected, however large it is", () => {
    const l = log();
    l.tool("Grep", { pattern: "x" }, text(100), { input: 1000, output: 50 });
    attach(l);
    l.call({ input: 1250 }); // +250: 50 output, 200 for the Grep result alone
    l.compact("summary");
    l.call({ input: 100 });
    has(total(measure(one(l))), shares({ read: 0, bash: 0, tool: 200, output: 50, thinking: 0, injected: 0 }));
  });
  test("the output of a thinking call is split by the characters per token of the calls without thinking", () => {
    const l = log();
    l.call({ input: 1000, output: 100 }, { content: [textBlock(400)] }); // 4 characters per token
    l.call({ input: 1100, output: 120 }, { content: [{ type: "thinking", thinking: "", signature: "s" }, textBlock(80)] });
    l.call({ input: 1220, output: 40 }, { content: [textBlock(40)] }); // 200 characters or less do not set the ratio
    l.compact("summary");
    l.call({ input: 100 });
    has(total(measure(one(l))), shares({ read: 0, bash: 0, tool: 0, output: 120, thinking: 100, injected: 0 }));
  });
}

module.exports = { reads, rereads, cats, growth };

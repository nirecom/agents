"use strict";
// Tests: bin/peer-msg, bin/peer-msg.d/remarks.js, skills/_shared/pm-pre-pr-contact.md
// Tags: TL2, scope:issue-specific, issue-3171, peer-msg, cross-session, pm-session, privacy
// lang-check: ignore -- the Japanese reply bodies are the input under test.
// #3171 PM condition 1: `peer-msg remarks --ack-file <path>` prints every non-marker line of the reply, above
// and below the first ack line, with message wrapper tags, the PM tag, the signature, session ids, msg-ids and
// local paths removed, so PPC-4 can quote them in the PR's `## PM remarks` section. Assumed contract: stdout is
// only those lines (no prefix); no ack line -> exit 3 with REASON=no-ack and no text; a reply of only marker,
// wrapper and blank lines -> exit 0, empty; unreadable file or no --ack-file -> exit 2. Replacements:
// ids -> <id>, local paths -> <path>.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("./feature-3171-peer-msg-ack/fixtures");

// TL3 gap: a real PR body carrying the section is not built here; the CLI output and the PPC-4 pointer to it
// are what this file fixes. Whether the requesting model pastes the output verbatim stays a review check.

const restore = isolate();
const tmp = X.tmpRoot();
const H = X.make(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const { PM, MSG, THIRD } = X.IDS;
const ACK = `[peer-ack v1] ack-of=${MSG} session=${PM}`;
const rem = (text) => H.remarks(H.ackFile(text));
const body = (r) => r.out.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
const one = (line) => { const r = rem(`${ACK}\n${line}\n`); assert.strictEqual(r.code, 0, X.brief(r)); return body(r).join("\n"); };

const HEADING_LINE = `[peer-ack-heading v1] ack-of=${MSG} heading=Before user verification`;
const MSG_LINE = `[peer-msg v1] from-session=${PM} msg-id=${THIRD} reply-to=from reply-kind=from`;
const OPEN_TAG = `<cross-session-message from="uds:\\\\.\\pipe\\LOCAL\\cc-msg-${"0".repeat(32)}" from-name="[PM] PM-alpha: ${X.REPO}#4101 sid-${PM.slice(0, 8)}" from-mode="prompting">`;
const CLOSE_TAG = "</cross-session-message>";

caseBegin("remarks prints every non-marker line of the reply, above and below the ack", "bin/peer-msg.d/remarks.js");
test("remarks: prose above and below the ack is printed in order; the ack and marker lines are not", () => {
  const r = rem(`前置きの文です。\n${ACK}\n${HEADING_LINE}\n条件 1: test を足す\n${MSG_LINE}\n条件 2: docs は不要\n`);
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual(body(r), ["前置きの文です。", "条件 1: test を足す", "条件 2: docs は不要"], X.brief(r));
  assert.ok(!/^[A-Z_]+=/m.test(r.out), `a KEY= line in the body: ${X.brief(r)}`);
});
test("remarks: an objection written above the ack is printed, in order", () => {
  const r = rem(`反対です。PR は待ってください。\n理由は範囲外です。\n${ACK}\n`);
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual(body(r), ["反対です。PR は待ってください。", "理由は範囲外です。"], X.brief(r));
});
test("remarks: ids, the signature and a local path above the ack are scrubbed too", () => {
  const above = [
    `sid-${THIRD.slice(0, 8)} の件で反対`,
    `msg ${THIRD} を見た`,
    "D:\\work\\notes\\plan.md を読んだ",
    `${MSG.slice(0, 8)} への返信です`,
    `${PM.slice(0, 8)} から送ります`,
    `待ってください。 — [PM] PM-alpha: ${X.REPO}#4101 sid-${PM.slice(0, 8)} [42d2bd]`,
  ];
  const r = rem(`${above.join("\n")}\n${ACK}\n`);
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual(body(r), ["<id> の件で反対", "msg <id> を見た", "<path> を読んだ", "<id> への返信です",
    "<id> から送ります", "待ってください。"], X.brief(r));
});
test("remarks: a second ack line is a marker too and is not printed", () => {
  const r = rem(`${ACK}\n反対です\n${ACK}\n理由は範囲外\n`);
  assert.deepStrictEqual(body(r), ["反対です", "理由は範囲外"], X.brief(r));
});
test("remarks: only marker, wrapper and blank lines -> exit 0 and an empty body", () => {
  const r = rem(`${OPEN_TAG}\n\n${ACK}\n${HEADING_LINE}\n${MSG_LINE}\n\n${CLOSE_TAG}\n`);
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual(body(r), [], X.brief(r));
});
for (const [label, text] of [
  ["on their own lines", `${OPEN_TAG}\n反対です\n${ACK}\n条件: test を足す\n${CLOSE_TAG}\n`],
  ["sharing a line with text", `${OPEN_TAG}反対です\n${ACK}\n条件: test を足す${CLOSE_TAG}\n`],
]) {
  test(`remarks: wrapper tags ${label} leave no tag, [PM] or sid; the text stays`, () => {
    const r = rem(text);
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.deepStrictEqual(body(r), ["反対です", "条件: test を足す"], X.brief(r));
    for (const g of ["cross-session-message", "from-name", "[PM]", "PM-alpha", "sid-", PM.slice(0, 8)]) {
      assert.ok(!r.out.includes(g), `gone ${JSON.stringify(g)}: ${X.brief(r)}`);
    }
  });
}
test("remarks: no ack line -> exit 3, REASON=no-ack, and none of the text", () => {
  const r = rem("反対です。PR は待ってください。\n[peer-ack v1] msg-id=" + MSG + "\n");
  assert.strictEqual(r.code, 3, X.brief(r));
  assert.deepStrictEqual(body(r), ["REASON=no-ack"], X.brief(r));
});
test("remarks: CRLF input gives the same body as LF input", () => {
  const lf = `前置き\n${ACK}\n条件: test を先に書く\nPM-alpha sid-${PM.slice(0, 8)} より\n`;
  assert.deepStrictEqual(body(rem(lf.replace(/\n/g, "\r\n"))), body(rem(lf)));
});
test("remarks: the same file twice gives the same output, and its output run again is unchanged", () => {
  const text = `${ACK}\n[PM] PM-alpha: ${X.REPO}#4101 sid-${PM.slice(0, 8)} [42d2bd] 反対: "D:\\work dir\\plan.md" の 3 行目\n${PM} と ${MSG.slice(0, 8)} を参照\n`;
  const a = rem(text);
  assert.strictEqual(a.out, rem(text).out);
  assert.deepStrictEqual(body(rem(`${ACK}\n${body(a).join("\n")}\n`)), body(a));
});
caseEnd();

caseBegin("remarks removes PM tags, signatures, ids and local paths", "bin/peer-msg.d/remarks.js");
const SIG = `[PM] PM-alpha: ${X.REPO}#4101 ${X.REPO}#4102 Group: fixture issues sid-${PM.slice(0, 8)}`;
// [label, a reply line, text that must stay, text that must be gone]
for (const [label, line, keep, gone] of [
  ["the signature span with a [ref6]", `反対です。 — ${SIG} [42d2bd]`, ["反対です。"], ["[PM]", "PM-alpha", "Group:", "sid-", PM.slice(0, 8), "42d2bd"]],
  ["the signature span without a [ref6]", `条件つきで OK — ${SIG}`, ["条件つきで OK"], ["[PM]", "PM-alpha", "sid-", PM.slice(0, 8)]],
  ["a leftover [PM] token (the content stays)", "[PM] 条件: test を追加する", ["条件: test を追加する"], ["[PM]"]],
  ["PM-<name> becomes PM; PML1 and PML2 stay", "PM-alpha は PML1 と PML2 の判断に従う", ["PM は PML1 と PML2 の判断に従う"], ["PM-alpha", "alpha"]],
  ["a full UUID", `msg ${THIRD} を見た`, ["msg <id> を見た"], [THIRD, THIRD.slice(0, 8)]],
  ["a sid-<8hex>", `相手は sid-${THIRD.slice(0, 8)} です`, ["相手は", "<id>", "です"], [THIRD.slice(0, 8)]],
  ["a [<6hex>] ref", "別の session [42d2bd] に聞く", ["別の session", "<id>", "に聞く"], ["42d2bd"]],
  ["the 8-hex prefix of the ack-of", `${MSG.slice(0, 8)} への返信です`, ["<id> への返信です"], [MSG.slice(0, 8)]],
  ["the 8-hex prefix of the ack session", `${PM.slice(0, 8)} から送ります`, ["<id> から送ります"], [PM.slice(0, 8)]],
  ["a Windows drive path", "D:\\work\\notes\\plan.md を読んだ", ["<path>", "を読んだ"], ["work", "notes", "plan.md", "D:\\"]],
  ["a Windows path with forward slashes", "D:/work/notes/plan.md を読んだ", ["<path>", "を読んだ"], ["work", "notes", "plan.md"]],
  ["an MSYS /c/ path", "/c/work/notes/plan.md を読んだ", ["<path>", "を読んだ"], ["work", "notes", "plan.md"]],
  ["a /home path", "参照: /home/someone/notes/plan.md", ["参照:", "<path>"], ["someone", "notes", "plan.md"]],
  ["a /Users path", "参照: /Users/someone/notes/plan.md", ["参照:", "<path>"], ["someone", "notes", "plan.md"]],
  ["a ~/ path", "参照: ~/notes/plan.md", ["参照:", "<path>"], ["notes", "plan.md", "~/"]],
  ["a UNC path", "参照: \\\\host-a\\share\\plan.md", ["参照:", "<path>"], ["host-a", "share", "plan.md"]],
  ["a file:// URL", "参照: file:///D:/work/plan.md", ["参照:", "<path>"], ["file:", "work", "plan.md"]],
  ["a double-quoted path with spaces", "反対: \"D:\\My Docs\\plan v2.md\" の 3 行目", ["反対:", "<path>", "の 3 行目"], ["My", "Docs", "plan", "v2.md"]],
  ["a backticked path with spaces", "反対: `/home/someone/my dir/plan v2.md` の通り", ["反対:", "<path>", "の通り"], ["someone", "my dir", "plan", "v2.md"]],
  ["a single-quoted path with spaces", "反対: '/Users/someone/my dir/x.md' の通り", ["反対:", "<path>", "の通り"], ["someone", "my dir", "x.md"]],
  ["an unquoted Windows path with a spaced directory", "D:\\My Docs\\plan.md を読んだ", ["<path> を読んだ"], ["D:\\", "My", "Docs", "plan", ".md"]],
  ["an unquoted Windows path with a spaced directory and file name", "D:\\My Docs\\plan v2.md を読んだ", ["<path> を読んだ"], ["D:\\", "My", "Docs", "plan", "v2", ".md"]],
  ["an unquoted /home path with a spaced directory", "参照: /home/someone/my dir/plan.md", ["参照: <path>"], ["home", "someone", "my", "dir", "plan", ".md"]],
  ["an unquoted /Users path with a spaced directory and file name", "資料は /Users/someone/My Documents/plan v2.md です", ["資料は <path> です"], ["Users", "someone", "My", "Documents", "plan", "v2", ".md"]],
  ["an unquoted Windows home path with a spaced user name", "C:\\" + "Users\\First Last を読んだ", ["<path> を読んだ"], ["C:\\", "Users", "First", "Last"]],
  ["an unquoted /Users path ending at a spaced user name", "/Users/First Last を読んだ", ["<path> を読んだ"], ["Users", "First", "Last"]],
  ["an unquoted /home path ending at a spaced lowercase user name", "/home/first last を読んだ", ["<path> を読んだ"], ["home", "first", "last"]],
  ["an unquoted path with a capitalized spaced tail", "D:\\work\\My Notes を読んだ", ["<path> を読んだ"], ["D:\\", "work", "My", "Notes"]],
]) {
  test(`remarks removes ${label}`, () => {
    const out = one(line);
    for (const k of keep) assert.ok(out.includes(k), `kept ${JSON.stringify(k)}: ${JSON.stringify(out)}`);
    for (const g of gone) assert.ok(!out.includes(g), `gone ${JSON.stringify(g)}: ${JSON.stringify(out)}`);
    assert.strictEqual(one(out), out, "the output run again changed");
  });
}
// [label, a reply line, the exact output]: the text after a path is not part of it.
for (const [label, line, want] of [
  ["words after a path that ends in an extension", "D:\\work\\plan.md and fix bin/peer-msg", "<path> and fix bin/peer-msg"],
  ["words after a spaced path that ends in an extension", "D:\\My Docs\\plan v2.md and fix bin/peer-msg", "<path> and fix bin/peer-msg"],
  ["words after a /home path that ends in an extension", "参照: /home/someone/my dir/plan.md and fix bin/peer-msg を頼む", "参照: <path> and fix bin/peer-msg を頼む"],
  ["plain words after a path, no separator or extension", "D:\\work\\notes and then run the tests", "<path> and then run the tests"],
  ["plain words after a /home path, no separator or extension", "参照: /home/someone/notes has the old plan", "参照: <path> has the old plan"],
  ["a capitalized word after a path that ends in an extension", "D:\\work\\plan.md README を直す", "<path> README を直す"],
  ["a capitalized word after a spaced path that ends in an extension", "D:\\My Docs\\plan v2.md README を直す", "<path> README を直す"],
  ["a capitalized word after a /home path that ends in an extension", "参照: /home/someone/my dir/plan.md README を直す", "参照: <path> README を直す"],
  ["a fourth word after a home directory's user name", "/home/someone one two three four を読んだ", "<path> four を読んだ"],
  ["a URL after a home directory's user name", `/home/someone https://github.com/${X.REPO}/pull/4101 を見た`, `<path> https://github.com/${X.REPO}/pull/4101 を見た`],
  ["hiragana prose after a path that ends at a user name", "/home/someone の設定を直す", "<path> の設定を直す"],
]) {
  test(`remarks keeps ${label}`, () => {
    assert.strictEqual(one(line), want);
    assert.strictEqual(one(want), want, "the output run again changed");
  });
}
// A home path goes with its home prefix, so no part of the user name stays, spaced, non-ASCII or not.
for (const [label, line, want] of [
  ["a WSL home path", "/mnt/c/Users/someone/notes/plan.md を読んだ", "<path> を読んだ"],
  ["a WSL path ending at a spaced user name", "/mnt/c/Users/First Last を読んだ", "<path> を読んだ"],
  ["a Cygwin home path", "/cygdrive/c/Users/someone/plan.md を読んだ", "<path> を読んだ"],
  ["a drive-less backslash home path", "\\" + "Users\\someone\\notes\\plan.md を読んだ", "<path> を読んだ"],
  ["a Windows path ending at a spaced non-ASCII user name", "C:\\Users\\山田 太郎 を読んだ", "<path> を読んだ"],
  ["a /home path ending at a spaced non-ASCII user name", "/home/山田 太郎 を読んだ", "<path> を読んだ"],
  ["a /Users path ending at a spaced accented user name", "/Users/José Núñez を読んだ", "<path> を読んだ"],
  ["a Windows home path with a spaced non-ASCII user name and subdirectories", "C:\\Users\\山田 太郎\\Documents\\plan.md を読んだ", "<path> を読んだ"],
  ["a /home path with a spaced non-ASCII user name and subdirectories", "/home/山田 太郎/notes/plan.md を読んだ", "<path> を読んだ"],
  ["a Windows home path with a spaced ASCII user name and subdirectories", "C:\\" + "Users\\First Last\\notes\\plan.md を読んだ", "<path> を読んだ"],
  ["a WSL path ending at a spaced non-ASCII user name", "/mnt/c/Users/山田 太郎 を読んだ", "<path> を読んだ"],
  ["a WSL home path with a spaced non-ASCII user name and subdirectories", "/mnt/c/Users/山田 太郎/notes/plan.md を読んだ", "<path> を読んだ"],
  ["a Cygwin path ending at a spaced user name", "/cygdrive/c/Users/First Last を読んだ", "<path> を読んだ"],
  ["a Cygwin home path with a spaced non-ASCII user name and a file", "/cygdrive/c/Users/山田 太郎/plan.md を読んだ", "<path> を読んだ"],
]) {
  test(`remarks removes ${label} with its user name`, () => {
    assert.strictEqual(one(line), want);
    assert.strictEqual(one(want), want, "the output run again changed");
  });
}
for (const [label, line] of [
  ["plain text", "範囲はこの issue だけにしてください。"],
  ["and/or", "test and/or docs を足す"],
  ["a repo-relative path", "bin/peer-msg と skills/_shared/pm-pre-pr-contact.md を直す"],
  ["a GitHub URL", `https://github.com/${X.REPO}/pull/4101 を見た`],
  ["an unrelated 8-hex value (a commit SHA)", "commit deadbeef の後で"],
  ["an issue reference", `${X.REPO}#4101 の範囲`],
  ["a repo-relative path with a Users directory", "docs\\" + "Users\\guide.md を見る"],
  ["a repo-relative path with a home directory", "docs/home/guide.md を見る"],
]) {
  test(`remarks keeps ${label} as is`, () => assert.strictEqual(one(line), line));
}
// #3056: every displayed head (active, retired, obsolete; each level) goes as a signature and as a bare tag.
for (const head of ["[PM]", "[PML2]", "[PM-retired]", "[PML2-retired]", "[PM]-obsolete", "[PML2]-obsolete"]) {
  test(`remarks removes the signature span led by the head ${head}`, () => {
    const out = one(`反対です。 — ${head} PM-alpha: ${X.REPO}#4101 sid-${PM.slice(0, 8)} [42d2bd]`);
    assert.strictEqual(out, "反対です。");
  });
  test(`remarks removes the bare head tag ${head}, the content stays`, () => {
    const out = one(`${head} 条件: test を追加する`);
    assert.strictEqual(out, "条件: test を追加する");
    assert.strictEqual(one(out), out, "the output run again changed");
  });
}
for (const [label, line, keep, gone] of [
  ["[PM-old] (not a displayed head)", "[PM-old] 条件: test を追加する", ["条件: test を追加する", "["], []],
  ["[PML2]x (head glued to a word)", "[PML2]x 条件: test を追加する", ["条件: test を追加する"], []],
]) {
  test(`remarks near-miss ${label}: not treated as a head signature`, () => {
    const out = one(line);
    for (const k of keep) assert.ok(out.includes(k), `kept ${JSON.stringify(k)}: ${JSON.stringify(out)}`);
    for (const g of gone) assert.ok(!out.includes(g), `gone ${JSON.stringify(g)}: ${JSON.stringify(out)}`);
    assert.notStrictEqual(out, "条件: test を追加する", `the near-miss was removed like a head: ${JSON.stringify(out)}`);
  });
}
caseEnd();

// PM review round 1 (#3171): the output goes into a PR body, so text it would act on is neutralized there.
// [label, a reply line, the exact output]; the output run through remarks again must stay the same.
caseBegin("remarks neutralizes what the PR body would act on", "bin/peer-msg.d/remarks.js");
for (const [label, line, want] of [
  ["a closing keyword before an issue number", "Closes #123 を直す", "Closes # 123 を直す"],
  ["a lowercase fixes keyword", "fixes #45", "fixes # 45"],
  ["a resolved keyword with a colon", "resolved: #7", "resolved: # 7"],
  ["a closing keyword before an owner/repo issue", `closes ${X.REPO}#9`, `closes ${X.REPO}# 9`],
  ["an HTML comment opener", "<!-- issue-close-pr-of: 9 -->", "&lt;!-- issue-close-pr-of: 9 -->"],
  ["a heading line", "### 見出し", "\\### 見出し"],
  ["a one-hash heading line", "# title", "\\# title"],
  ["an @mention", "@someone に聞く", "`@someone` に聞く"],
  ["an @mention inside a sentence", "ask @team/leads now", "ask `@team/leads` now"],
]) {
  test(`remarks neutralizes ${label}, and a second pass changes nothing`, () => {
    assert.strictEqual(one(line), want);
    assert.strictEqual(one(want), want);
  });
}
for (const [label, line] of [
  ["a plain issue reference", "see #123 for details"],
  ["a hash inside a line", "C# and F# notes"],
  ["an email address", "mail a" + "@b.example please"],
  ["an already backticked mention", "ask `@someone` now"],
]) {
  test(`remarks keeps ${label} as is`, () => assert.strictEqual(one(line), line));
}
caseEnd();

caseBegin("remarks usage errors exit 2", "bin/peer-msg.d/remarks.js");
test("remarks with no --ack-file -> 2", () => assert.strictEqual(H.remarks().code, 2));
test("remarks with a file that cannot be read -> 2 and no body", () => {
  const r = H.remarks(H.missingFile());
  assert.strictEqual(r.code, 2, X.brief(r));
  assert.ok(!r.out.includes("[peer-ack"), X.brief(r));
});
test("remarks with an unknown flag -> 2", () => assert.strictEqual(H.cli(["remarks", "--ack-file", H.ackFile(`${ACK}\n`), "--raw", "1"]).code, 2));
caseEnd();

caseBegin("PPC-4 points the PR's PM remarks section at peer-msg remarks", "skills/_shared/pm-pre-pr-contact.md");
test("PPC-4 of pm-pre-pr-contact.md names `peer-msg\" remarks` and `## PM remarks`", () => {
  const md = fs.readFileSync(path.join(X.ROOT, "skills", "_shared", "pm-pre-pr-contact.md"), "utf8").split(/\r?\n/);
  const i = md.findIndex((l) => /^## PPC-4\b/.test(l));
  assert.ok(i >= 0, "no ## PPC-4 heading");
  const end = md.findIndex((l, j) => j > i && /^#{1,2} /.test(l));
  const seg = md.slice(i, end < 0 ? md.length : end).join("\n");
  assert.ok(seg.includes('peer-msg" remarks'), seg);
  assert.ok(seg.includes("## PM remarks"), seg);
});
caseEnd();

caseBegin("pm-pre-pr-contact.md sends with --request and follows resend-decision", "skills/_shared/pm-pre-pr-contact.md");
// The unit is one directive: a top-level bullet plus its indented sub-bullets, so a token that sits in another
// step's line never satisfies this one. Only the required tokens and the DECISION branches are fixed.
const CONTACT = fs.readFileSync(path.join(X.ROOT, "skills", "_shared", "pm-pre-pr-contact.md"), "utf8").split(/\r?\n/);
function directives(ls) {
  const out = [];
  for (const l of ls) {
    if (/^- /.test(l)) out.push(l);
    else if (/^\s+\S/.test(l) && out.length) out[out.length - 1] += `\n${l}`;
  }
  return out;
}
function ppc(n) {
  const i = CONTACT.findIndex((l) => new RegExp(`^## PPC-${n}\\b`).test(l));
  assert.ok(i >= 0, `no ## PPC-${n} heading`);
  const end = CONTACT.findIndex((l, j) => j > i && /^#{1,2} /.test(l));
  return directives(CONTACT.slice(i + 1, end < 0 ? CONTACT.length : end));
}
function rr(n) {
  const ds = directives(CONTACT).filter((d) => d.startsWith(`- **RR-${n}.**`));
  assert.strictEqual(ds.length, 1, `RR-${n} directives: ${ds.length}`);
  return ds[0];
}
// word(t) -> t as a whole token: `resend` is not matched inside resend-decision or resend-cap.
const word = (t) => new RegExp(`(^|[^\\w-])${t}(?![\\w-])`);
const BRANCHES = ["DECISION", "ok", "resend", "ask"];
const branchesOf = (d) => BRANCHES.filter((t) => word(t).test(d));
// branchOf(d, b) -> the one sub-bullet of d that starts with `b`.
function branchOf(d, b) {
  const ls = d.split("\n").filter((l) => new RegExp(`^\\s+- \`${b}\``).test(l));
  assert.strictEqual(ls.length, 1, `\`${b}\` branches: ${ls.length}\n${d}`);
  return ls[0];
}
// The resend branch: what it sends, in order, to whom, and the restart on the new msg-id.
const RESEND_SENDS = ["HEADER", "NOTICE", "ACK_COMMAND", "PR summary"];
function resendBranchChecks(b) {
  const at = RESEND_SENDS.map((t) => { const m = word(t).exec(b); return m ? m.index : -1; });
  assert.ok(at.every((i) => i >= 0), `missing ${RESEND_SENDS.filter((_t, k) => at[k] < 0).join(", ")}: ${b}`);
  assert.deepStrictEqual([...at].sort((p, q) => p - q), at, `not in the order ${RESEND_SENDS.join(", ")}: ${b}`);
  for (const t of ["SendMessage", "PPC-3", "DESTINATION", "MSG_ID"]) assert.ok(word(t).test(b), `${t}: ${b}`);
}
test("PPC-3: the header line carries --request pre-pr:<sha>, and the send carries ACK_COMMAND", () => {
  const ds = ppc(3);
  assert.ok(ds.some((d) => d.split("\n").some((l) => /\bheader\b/.test(l) && /--request[\s`]*pre-pr:/.test(l))), ds.join("\n"));
  assert.ok(ds.some((d) => d.includes("ACK_COMMAND")), ds.join("\n"));
});
test("PPC-4: one directive runs resend-decision and branches on DECISION ok / resend / ask, restarting on MSG_ID", () => {
  const ds = ppc(4);
  const d = ds.find((x) => x.includes("resend-decision"));
  assert.ok(d, `no PPC-4 directive names resend-decision:\n${ds.join("\n")}`);
  assert.deepStrictEqual(branchesOf(d), BRANCHES, d);
  assert.ok(d.includes("MSG_ID"), d);
  resendBranchChecks(branchOf(d, "resend"));
});
test("PPC-4: the resend-decision directive runs on any non-zero `verify` exit, not only exits 3 or 4", () => {
  const d = ppc(4).find((x) => x.includes("resend-decision"));
  assert.ok(d, ppc(4).join("\n"));
  const first = d.split("\n")[0];
  assert.match(first, /timer ends first or `verify` exits non-zero, run [^\n]*resend-decision/, first);
  assert.ok(!/exits?\s+3\s+or\s+4/i.test(d), d);
});
test("pm-pre-pr-contact.md no longer says Never resend automatically", () => {
  assert.ok(!CONTACT.some((l) => /never resend automatically/i.test(l)), CONTACT.filter((l) => /resend/i.test(l)).join("\n"));
});
test("RR-2: --request names plan-review:<run> and pr-review:<PR>-r<round>", () => {
  const ls = rr(2).split("\n").filter((l) => /--request\b/.test(l) && !/review-rounds/.test(l));
  for (const k of ["plan-review:", "pr-review:"]) assert.ok(ls.some((l) => l.includes(k)), `${k}\n${rr(2)}`);
});
test("RR-3: no answer runs resend-decision", () => {
  assert.ok(rr(3).includes("resend-decision"), rr(3));
});
test("RR-3: a recorded verdict with a verified ack also runs resend-decision", () => {
  const tokens = [/\bverdict\b/, /\brecorded\b/, /passed\s+`?verify|verified\s+ack/, /resend-decision/];
  assert.ok(rr(3).split(/(?<=\.)\s+/).some((s) => tokens.every((t) => t.test(s))), rr(3));
});
test("RR-4: follows DECISION ok / resend / ask after any resend-decision run, not only on no answer", () => {
  assert.deepStrictEqual(branchesOf(rr(4)), BRANCHES, rr(4));
  assert.ok(!/no answer/i.test(rr(4)), rr(4));
});
caseEnd();

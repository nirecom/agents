"use strict";
// Everything the user reads in the sweep: the comment to post, the approval screen, the questions and
// the survey report (#2708). Pure functions. Free text is always indented on the screen, so that no
// line of it can pass for a protocol line (`ACTION=`, `QUESTION:`) of pipeline.js.
// lang-check: ignore (user-facing text)

const { describeCheckout } = require("./checkout-state");
const { UPDATED_NOTE } = require("./rewrite-paths");

const SCOPE_DONE_HEADING = "## 済";
const SCOPE_REMAINING_HEADING = "## 残";

const CATEGORIES = {
  1: { name: "対応済み", because: "対応が完了していることを確かめたため、close します。" },
  2: { name: "報告されたテストは成功する", because: "報告されたテストが現在は成功することを確かめたため、close します。" },
  3: { name: "対象がなくなった", because: "対象がなくなったことを確かめたため、close します。" },
  4: { name: "重複", because: "内容がほかの issue に含まれているため、統合して close します。" },
  5: { name: "一部だけ残っている", because: "一部が対応済みであることを確かめました。残りの作業のため、open のままにします。" },
  6: { name: "path の移動", because: "" },
  7: { name: "ダミー", because: "試しに作られた issue であることを確かめたため、close します。" },
  "tier-1": { name: "子がすべて closed の親", because: "子の issue がすべて closed になっているため、close します。" },
};
const CATEGORY_ORDER = ["1", "2", "3", "4", "5", "6", "7", "tier-1"];

const OPERATIONS = {
  completed: "管理用の comment を足し、completed として close",
  cancelled: "status:cancelled の label と定型の comment を足し、cancelled として close",
  migrated: "status:migrated の label と定型の comment を足し、migrated として close",
  "scope-reduce": "comment を投稿し、open のままにする",
  "rewrite-paths": "タイトルと本文の path を書き換え、open のままにする",
};

const DISPLAY_ONLY = {
  "not-current-main": "checkout が現行の main ではないため、根拠を確かめられません。",
  "user-block": "<user> block があるため、本文とタイトルを書き換えません。",
  "no-rewritable-path": "書き換えられる path がありません。",
  "test-not-runnable": "報告されたテストの成功を機械で判定できません。",
  "guard-refused": "投稿する文が guard に拒否されました。誤検知なら .private-info-allowlist に追記し、文面が原因なら `pipeline.js reverify <N>` で調べ直してください。",
  "confidence-medium": "確度が中のため、承認の対象にしません。",
};

const REMAINING = {
  gone: "削除済み", "never-existed": "履歴にない", ambiguous: "移動先の候補が複数ある",
  unknown: "履歴が不完全で判定できない", "not-independent": "より長い文字列の一部",
};
const PARENT_KEPT = { meta: "meta issue のため", "user-block": "<user> block があるため" };

const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();
const indent = (text) => text.split(/\r?\n/).map((line) => (line === "" ? "" : `    ${line}`));
const byCategory = (a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.number - b.number;

function evidenceText({ prs = [], commits = [], issues = [], files = [], tests = [], paths = [], children = [] }) {
  return [
    ...prs.map((p) => `PR #${p.number}`),
    ...commits.map((c) => `コミット ${c.sha.slice(0, 12)}`),
    ...issues.map((i) => `#${i.number}`),
    ...files.map((f) => `${f.path}:${f.line}`),
    ...tests.map((t) => t.path),
    ...paths.filter((p) => p.state === "gone").map((p) => `${p.path}(削除済み)`),
    ...children.map((c) => `子 #${c.number}`),
  ].join("、");
}

function scopeComment({ done, remaining, evidence }) {
  const bullets = (items) => items.map((item) => `- ${oneLine(item)}`);
  return [
    CATEGORIES[5].because, "", `根拠: ${evidenceText(evidence)}`, "",
    SCOPE_DONE_HEADING, ...bullets(done), "", SCOPE_REMAINING_HEADING, ...bullets(remaining),
  ].join("\n");
}

// buildComment(candidate) -> the comment to post; "" for a path move, which posts none. The headings
// of a scope reduction are always built here: verify-evidence.js finds the earlier comment by them.
function buildComment(candidate) {
  const { category, operation, comment, reason, evidence, merge_into: mergeInto } = candidate;
  if (operation === "rewrite-paths") return "";
  if (operation === "scope-reduce") return scopeComment(candidate);
  if (comment && comment.trim() !== "") return comment;
  const facts = [
    mergeInto ? `- 統合先: #${mergeInto.number}(${oneLine(mergeInto.explanation)})` : "",
    reason ? `- 理由: ${oneLine(reason)}` : "",
    evidenceText(evidence) ? `- 根拠: ${evidenceText(evidence)}` : "",
  ].filter((line) => line !== "");
  return [CATEGORIES[category].because, ...(facts.length > 0 ? ["", ...facts] : [])].join("\n");
}

function parentLines({ operation }, parent) {
  if (operation !== "completed" || !parent || parent.parent === null) return [];
  const effect = parent.update ? "checkbox を更新する" : `親の checkbox は更新されない: ${PARENT_KEPT[parent.reason] || parent.reason}`;
  return [`  親: #${parent.parent}(${effect})`];
}

function rewriteLines({ title, evidence }, post) {
  const moves = evidence.paths.filter((p) => p.state === "moved").map((p) => `    ${p.path} → ${p.target}`);
  const kept = post ? post.remaining.map((r) => `    ${r.path}(${REMAINING[r.reason] || r.reason})`) : [];
  return [
    ...(moves.length > 0 ? ["  書き換える path:", ...moves, `  本文の末尾に 1 行足す(すでにあれば足さない): ${UPDATED_NOTE}`] : []),
    ...(post && post.title !== title ? [`  書き換え後のタイトル: ${oneLine(post.title)}`] : []),
    ...(kept.length > 0 ? ["  残る path:", ...kept] : []),
  ];
}

function candidateLines({ candidate, recheck }) {
  const { number, title, confidence, verification_level: level, operation, evidence, last_failure: failure } = candidate;
  const confidenceText = `  確度: ${confidence === "high" ? "高" : "中"}`;
  const basis = evidenceText(evidence);
  const comment = buildComment(candidate);
  return [
    `#${number} ${oneLine(title)}`,
    level ? `${confidenceText} / verification level: ${level}` : confidenceText,
    `  操作: ${operation}(${OPERATIONS[operation]})`,
    ...(basis ? [`  根拠: ${basis}`] : []),
    ...(evidence.body_quote && !recheck.userBlock ? [`  本文の引用: ${oneLine(evidence.body_quote)}`] : []),
    ...(recheck.userBlock ? ["  <user> block あり"] : []),
    ...parentLines(candidate, recheck.parent),
    ...(failure && failure.count > 0 ? [`  前回の失敗: ${oneLine(failure.reason)}(${failure.count} 回)`] : []),
    ...(operation === "rewrite-paths" ? rewriteLines(candidate, recheck.post) : ["  投稿する comment:", ...indent(comment)]),
  ];
}

const displayOnlyLines = (entry) => {
  const [head, ...rest] = candidateLines(entry);
  const { reason } = entry.recheck;
  return [head, `  承認できない理由: ${DISPLAY_ONLY[reason] || reason}`, ...rest];
};

function partialLines({ candidate: { number, title, operation, execution }, current }) {
  return [
    `#${number} ${oneLine(title)}`,
    `  操作: ${operation}(${OPERATIONS[operation]})`,
    `  最後に済んだ手順: ${(execution && execution.last_step) || "記録なし"}`,
    `  GitHub の現在の状態: ${current ? current.state : "取得できませんでした"}`,
    `  GitHub の状態を直した後に \`pipeline.js resolve ${number}\` で候補を消します。調べ直すなら \`--reverify\` を付けます。`,
  ];
}

const section = (heading, entries, linesOf) => (entries.length === 0 ? []
  : [`## ${heading}(${entries.length} 件)`, "", ...entries.flatMap((entry) => [...linesOf(entry), ""])]);

// renderPresentation({checkout, boardAvailable, approvable, displayOnly, partial}) -> the approval
// screen. approvable and displayOnly hold {candidate, recheck}, recheck being the return of
// recheckCandidate; partial holds {candidate, current: Issue | null}.
function renderPresentation({ checkout, boardAvailable, approvable, displayOnly, partial }) {
  const sorted = (entries) => [...entries].sort((a, b) => byCategory(a.candidate, b.candidate));
  const groups = CATEGORY_ORDER.flatMap((category) => section(
    `承認できる候補 — カテゴリー ${category}: ${CATEGORIES[category].name}`,
    sorted(approvable).filter((entry) => entry.candidate.category === category), candidateLines,
  ));
  return [
    ...(checkout.ok ? [] : ["現行の main ではない checkout で実行しています。checkout を読む候補は承認できません。", ...indent(describeCheckout(checkout)), ""]),
    ...(boardAvailable ? [] : ["作業中かどうかは WIP で確かめられていません(project board を使えません)。", ""]),
    ...groups,
    ...section("表示だけの候補", sorted(displayOnly), displayOnlyLines),
    ...section("途中で止まった候補", sorted(partial), partialLines),
  ].join("\n");
}

// buildQuestions(candidates) -> [{category, question, numbers}], one per category that has a candidate
function buildQuestions(candidates) {
  return CATEGORY_ORDER.flatMap((category) => {
    const numbers = candidates.filter((c) => c.category === category).map((c) => c.number).sort((a, b) => a - b);
    if (numbers.length === 0) return [];
    const list = numbers.map((n) => `#${n}`).join(" ");
    return [{ category, question: `カテゴリー ${category}(${CATEGORIES[category].name})の ${numbers.length} 件を承認しますか? ${list}`, numbers }];
  });
}

// A deep result counts as failed when its note is none of the words a good deep result can carry.
function countKey({ level, note, ingested }) {
  if (!ingested) return "not-ingested";
  if (level === "screened" || level === "skipped") return level;
  return !note || note === "-" || note === "tier-1-kept" || DISPLAY_ONLY[note] ? "deep" : "failed";
}

// renderSurveyReport(rows) -> one REPORT: line per row {number, category, confidence, level, note,
// ingested}, then the COUNTS: line
function renderSurveyReport(rows) {
  const counts = { deep: 0, screened: 0, skipped: 0, failed: 0, "not-ingested": 0 };
  for (const row of rows) counts[countKey(row)] += 1;
  return [
    ...rows.map((r) => `REPORT: issue=${r.number} category=${r.category || "-"} confidence=${r.confidence || "-"} level=${r.level || "-"} note=${r.note || "-"}`),
    `COUNTS: ${Object.entries(counts).map(([key, n]) => `${key}=${n}`).join(" ")}`,
  ].join("\n");
}

module.exports = {
  SCOPE_DONE_HEADING, SCOPE_REMAINING_HEADING, buildComment, renderPresentation, buildQuestions, renderSurveyReport,
};

"use strict";
// The text of the PM dashboard (#2944), a pure function of the stored sequence and what read.js found out:
// one lead line, one table per wave number, then the closed issues and the reasons a source could not be read.

const path = require("node:path");
const { refKey, refDisplay } = require(path.join(__dirname, "..", "..", "..", "hooks", "lib", "issue-identity"));

const TITLE_MAX = 60;

// lang-check: ignore -- the JA strings are user-facing text shown when CONV_LANG is Japanese.
const TEXTS = {
  japanese: {
    lead: "同じ wave の issue は並行して進められます。別 group の wave は互いに待ちません。待つ相手は「待ち」列だけです。",
    header: ["issue", "meta", "状態", "内容", "待ち"],
    status: { running: "▶ 進行中", "not-started": "未着手", unknown: "不明" },
    none: "なし",
    closed: "close 済み（着手順の更新待ち）:",
  },
  english: {
    lead: "Issues of one wave can run in parallel. Waves of different groups do not wait for each other; only the \"waits for\" column does.",
    header: ["issue", "meta", "status", "title", "waits for"],
    status: { running: "▶ in progress", "not-started": "not started", unknown: "unknown" },
    none: "none",
    closed: "Closed, waiting for a sequence update:",
  },
};

// oneLine(text) -> text from outside on one line, control characters gone.
const oneLine = (text) => String(text == null ? "" : text).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();

// safe(text) -> oneLine that cannot open a table cell; backslashes before a pipe are doubled so they stay text.
const safe = (text) => oneLine(text).replace(/(\\*)\|/g, "$1$1\\|");

function safeTitle(title) {
  const chars = [...oneLine(title)];
  return safe(chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX).join("")}…` : chars.join(""));
}

// renderDashboard({tables, homeRepo, lang, issues, unreadable}) -> the text, without a newline at its end.
// issues: {"owner/repo#N" (lower case): {state: "OPEN"|"CLOSED"|null, title, status: {kind, number?, repo?}}}.
function renderDashboard({ tables, homeRepo, lang, issues, unreadable }) {
  const t = TEXTS[lang] || TEXTS.english;
  const known = (ref) => issues[refKey(ref, homeRepo)] || {};
  const isClosed = (ref) => known(ref).state === "CLOSED";
  const nameOf = (ref) => safe(refDisplay(ref, homeRepo));

  const statusOf = (s) => (s && s.kind === "pr" ? `PR ${nameOf(s)}` : t.status[s && s.kind] || t.status.unknown);
  const waitsOf = (row) => {
    const open = row.blocked_by.filter((ref) => !isClosed(ref));
    return open.length > 0 ? `← ${open.map(nameOf).join(" ")}` : t.none;
  };

  const waves = [];
  const closed = [];
  for (const table of tables) {
    table.waves.forEach((wave, i) => {
      waves[i] = waves[i] || [];
      for (const row of wave.issues) {
        if (isClosed(row)) { closed.push(nameOf(row)); continue; }
        const { title, status } = known(row);
        waves[i].push([nameOf(row), safe(table.meta || table.title), statusOf(status), safeTitle(title), waitsOf(row)]);
      }
    });
  }

  const line = (cells) => `| ${cells.join(" | ")} |`;
  const blocks = [t.lead];
  waves.forEach((rows, i) => {
    if (rows.length === 0) return;
    blocks.push(`## wave ${i + 1}`, [line(t.header), line(t.header.map(() => "---")), ...rows.map(line)].join("\n"));
  });
  if (closed.length > 0) blocks.push(`${t.closed} ${closed.join(" ")}`);
  if (unreadable.length > 0) blocks.push(unreadable.map((reason) => `- ${safe(reason)}`).join("\n"));
  return blocks.join("\n\n");
}

module.exports = { renderDashboard };

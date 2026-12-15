"use strict";
// hooks/lib/pr-link.js — the release PR's URL line `pr: <url> (#<N> <headSha7>)` and its presentation
// record (#2935 S9), shared by bin/pr-link (the GA-3 dispatcher path) and hooks/pr-created-link.js
// (writer pr-create). The head SHA is read from the forge once (mergeStateForBranch); the record's
// identity is {headSha}, so USER_VERIFIED can tell a PR head that moved after it was presented.
// Forge and command text are untrusted: only a URL matching SAFE_URL_RE and a numeric PR number reach
// the line, so no control character or extra line passes through, and nothing reaches a shell.

const PREC = require("./presentation-record");

const MEMBER = "user_verification";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_URL_RE = /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~%/-]+\/(?:pull|-\/merge_requests)\/\d+$/;
const URL_IN_TEXT_RE = /https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~%/-]+\/(?:pull|-\/merge_requests)\/\d+/;
const SHA_RE = /^[0-9a-f]{7,64}$/;

const isUuid = (sid) => typeof sid === "string" && UUID_RE.test(sid);
// untrustedText(x) -> one printable line of at most 200 chars with no bracket or angle character, so
// forge text inside a reason can forge neither a marker such as `[user-verified]` nor a `<<...>>` sentinel.
const untrustedText = (x) => String(x).replace(/[^\x20-\x7e]+/g, " ").replace(/[[\]<>]+/g, " ").slice(0, 200);
const safeUrl = (u) => (typeof u === "string" && SAFE_URL_RE.test(u) ? u : null);

// urlInText(text) -> the first PR/MR URL in untrusted text (e.g. `gh pr create` stdout), or null.
function urlInText(text) {
  const m = typeof text === "string" ? URL_IN_TEXT_RE.exec(text) : null;
  return m ? m[0] : null;
}

// prLine(url, number, headSha) -> the URL line the model closes its turn on.
function prLine(url, number, headSha) {
  return `pr: ${url} (#${number} ${headSha.slice(0, 7)})`;
}

// awaitsSentinel(sid) -> true when user_verification is the session's current member (S3).
function awaitsSentinel(sid) {
  try {
    return require("./presentation-members").currentMember(sid) === MEMBER;
  } catch (_) {
    return false;
  }
}

// readHead(cwd) -> {ok:true, url, number, headSha} | {ok:false, reason}: one forge read.
function readHead(cwd, url) {
  const ms = require("./forge/merge-state").mergeStateForBranch(cwd);
  if (!ms || ms.state !== "OPEN") {
    const why = untrustedText(ms && ms.error ? ms.error : `PR state ${ms ? ms.state : "UNKNOWN"}`);
    return { ok: false, reason: `no open PR readable for this branch (${why})` };
  }
  const headSha = typeof ms.headSha === "string" ? ms.headSha.toLowerCase() : "";
  const number = String(ms.number);
  const shown = safeUrl(ms.url) || safeUrl(url);
  if (!SHA_RE.test(headSha)) return { ok: false, reason: "the PR head commit could not be read" };
  if (!/^\d+$/.test(number)) return { ok: false, reason: "the PR number could not be read" };
  if (!shown) return { ok: false, reason: "the PR URL could not be read" };
  return { ok: true, url: shown, number, headSha };
}

// presentPr({sid, cwd, url, writer}) -> {ok:true, line, record} | {ok:false, reason}: reads the PR
// head, writes the user_verification record (identity {headSha}) and returns the URL line. A sid that
// is not a UUID writes nothing (R7). Never throws.
function presentPr({ sid, cwd, url, writer } = {}) {
  try {
    if (!isUuid(sid)) return { ok: false, reason: "no session id (pass --session <uuid>); the PR presentation was not recorded" };
    const dir = require("./branch-diff").toWindowsPath(require("./resolve-cwd").resolveInputCwd(cwd));
    const head = readHead(dir, url);
    if (!head.ok) return head;
    const line = prLine(head.url, head.number, head.headSha);
    const record = PREC.writeRecord(sid, MEMBER, {
      link: { url: head.url, number: head.number }, identity: { headSha: head.headSha }, writer: writer || "pr-link", awaitsSentinel: awaitsSentinel(sid),
    });
    if (!record) return { ok: false, reason: "the PR presentation could not be recorded" };
    return { ok: true, line, record, headSha: head.headSha, url: head.url, number: head.number };
  } catch (e) {
    return { ok: false, reason: `the PR could not be presented (${untrustedText((e && e.message) || e)})` };
  }
}

module.exports = { MEMBER, UUID_RE, isUuid, safeUrl, urlInText, prLine, readHead, presentPr };

"use strict";
// The stale-name notice (#3056 p3 S4): a route that moves a PM role away from a session (--from, /clear, the promote
// loser, /pm-demote, /pm-remove) tells the user when that session's last shown name still carries an active head
// its state role no longer matches, or when that name cannot be read at all (R3, whatever the role).
// Only the session itself can fix its name, on its next prompt.
// The last name is read for display only; the role comes from role.js. Fail-open: any error gives no notice.
//   noticeFor({oldSid, role?}) -> the notice, or null.
//   withStaleNotice(r, sids) -> r with each sid's notice joined to r.notice (r unchanged on a block or none).

const { parseHead } = require("../lib/session-name");

// lastNameOf(sid) -> the latest custom-title of sid's own transcript, or null.
function lastNameOf(sid) {
  const st = require("../workflow-state/state-io").readRawState(sid);
  const tp = st && st.session_start_context && st.session_start_context.transcript_path;
  if (typeof tp !== "string" || !tp) return null;
  const { toWindowsPath } = require("../lib/branch-diff");
  return require("../user-prompt-submit-issue-title/custom-title").latestCustomTitleCached({}, toWindowsPath(tp));
}

function noticeFor(o) {
  try {
    const oldSid = o && o.oldSid;
    if (typeof oldSid !== "string" || !oldSid) return null;
    const R = require("./role");
    const role = o.role !== undefined ? o.role : R.roleOf(oldSid);
    const now = R.roleText(role);
    let name = null;
    try { name = lastNameOf(oldSid); } catch (_) { name = null; }
    if (typeof name !== "string" || name === "") {
      return `[pm-session] session ${oldSid}: its last name cannot be read, so it may still show an active [PM]/[PML2] head that no longer matches its role (${now}). `
        + "The name is fixed on that session's next prompt; if that session will not be used again, close it.";
    }
    const head = parseHead(name);
    if (!head || head.state !== "active") return null;
    if ((now === "pml1" || now === "pml2") && head.level === now) return null;
    return `[pm-session] session ${oldSid} still shows the name "${name}", which no longer matches its role (${now}). `
      + "The name is fixed on that session's next prompt; if that session will not be used again, close it.";
  } catch (_) {
    return null;
  }
}

function withStaleNotice(r, sids) {
  if (!r || r.block) return r;
  const lines = [...new Set((sids || []).filter(Boolean))].map((oldSid) => noticeFor({ oldSid })).filter(Boolean);
  if (lines.length === 0) return r;
  return Object.assign({}, r, { notice: [r.notice].concat(lines).filter(Boolean).join("\n") });
}

module.exports = { noticeFor, withStaleNotice };

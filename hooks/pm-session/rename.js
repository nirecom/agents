"use strict";
// `/pm-rename <new name>` for the pm key writer (#2942, #3205), run inside the PM lock. Only the PM name
// changes: the PM id, the mailbox and every reference by id stay as they are, so one state write finishes it.

const io = require("../workflow-state/state-io");
const S = require("./schema");
const scan = require("./scan");
const C = require("./writer-common");

const { refuse } = C;

function rename(sid, args, now, ctx) {
  const to = String(args || "").trim().split(/\s+/)[0] || "";
  if (!S.isValidPmName(to)) refuse("usage: /pm-rename <new name>; the PM name is 1 to 40 characters of letters, digits and - only");
  const entries = C.readablePmEntries();
  const own = C.rawOf(sid);
  if (!S.hasPmMark(own)) refuse("/pm-rename needs a PM session; start one with /pm-init.");
  const from = S.nameOf(own.pm);
  if (!S.isActivePm(own)) refuse(`the PM ${from} is archived; an archived PM takes no change.`);
  if (!scan.isCurrentGeneration(sid, entries)) {
    const cur = scan.currentOf(S.pmKeyOf(own.pm), entries);
    refuse(`this session is an old generation of ${from}; the current one is session ${cur ? cur.session_id : "(unknown)"}. Rename there.`);
  }
  if (typeof own.pm.id !== "string" || !own.pm.id) {
    refuse(`the PM ${from} has no PM id yet; run \`node bin/pm-state migrate-ids\`, then retry.`);
  }
  const warns = C.assertNameFree(to, entries, { exceptKey: own.pm.id, done: ctx.migrationDone });
  let pm = null;
  io.updateTopLevel(sid, (rec) => {
    if (!S.isActivePm(rec) || rec.pm.id !== own.pm.id) refuse("the PM changed while this command ran; retry.");
    const next = Object.assign({}, rec.pm, { name: to });
    // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
    // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
    delete next.tag;
    delete next.retired_tags;
    delete next.rename_pending;
    // --- END temporary: pm.tag → pm.id migration ---
    rec.pm = next;
    pm = next;
  });
  const notice = `[pm-session] /pm-rename ${from} -> ${to}${warns.length ? ` ${warns.join(" ")}` : ""}`;
  return { context: C.note("rename", pm, [`renamed_from=${from}`].concat(warns), ctx.home), notice };
}

module.exports = { rename };

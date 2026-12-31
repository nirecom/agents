"use strict";
// Writes what one prompt decided about the session's name to the shared and the own record (./record.js).

const SN = require("../lib/session-name");
const { writeRecord, writeOwn } = require("./record");

const NOTHING = Object.freeze({ title: null, note: null });
const NAME_FIELDS = ["last_emitted", "adopted", "wait_base", "work_user_name"];

// putBack(target, old, keys) — gives target the keys of old again; a key old does not have goes.
function putBack(target, old, keys) {
  for (const k of keys) {
    if (k in old) target[k] = old[k];
    else delete target[k];
  }
}

// keepClear(sid, cleared) — a /clear this session could not record is told again on the next prompt; its mark is gone
// by then, and the copied title would read as the user's.
const keepClear = (sid, cleared) => { if (cleared) SN.armResumeMark(sid, "clear"); };

// saveRecords({recSid, sid, rec, own, before, ownBefore, cleared}) -> NOTHING: a prompt that gives no name writes each
// record only when it changed.
function saveRecords({ recSid, sid, rec, own, before, ownBefore, cleared }) {
  if (JSON.stringify(rec) !== before) writeRecord(recSid, rec);
  if (JSON.stringify(own) !== ownBefore && !writeOwn(sid, own)) keepClear(sid, cleared);
  return NOTHING;
}

// publishName({recSid, sid, rec, own, before, cleared, name, adopted, pendingId, userBase, seen, now, needsOwn,
// note:{text, marks}|null}) -> {title, note} after both records hold the name. adopted: the hook did not make the name;
// pendingId: the record (./pending-name.js) it came from. Shared first: an own record must not remember a name (or the
// one retired emit) that was never given. When the own record fails and only it could tell the name from the user's
// (needsOwn), the shared one is put back.
function publishName({ recSid, sid, rec, own, before, cleared, name, adopted, pendingId, userBase, seen, now, needsOwn, note }) {
  for (const r of [own, rec]) {
    r.last_emitted = name;
    if (adopted) r.adopted = true;
    else delete r.adopted;
  }
  if (own.given && own.given.name !== name) delete own.given;
  if (pendingId) own.pending_out = pendingId;
  Object.assign(own, {
    emitted_at: now, copied: null, replaced: seen.title, replaced_turns: seen.renames.turns, user_base: userBase ? { name: userBase, shown: name } : null,
  }, note && note.marks);
  delete own.copy_pending;
  if (!writeRecord(recSid, rec)) {
    keepClear(sid, cleared);
    return NOTHING;
  }
  if (writeOwn(sid, own)) return { title: name, note: note && note.text };
  keepClear(sid, cleared);
  if (!needsOwn) return { title: name, note: null };
  putBack(rec, JSON.parse(before), NAME_FIELDS);
  writeRecord(recSid, rec);
  return NOTHING;
}

module.exports = { NOTHING, NAME_FIELDS, putBack, saveRecords, publishName };

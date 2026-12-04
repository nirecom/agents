"use strict";
// tests/hooks/feature-3205-pm-id-migration.js
// Tests: hooks/lib/temporary-migrations/pm-id-split/index.js, hooks/lib/temporary-migrations/pm-id-split/local.js, hooks/lib/temporary-migrations/pm-id-split/notes.js, hooks/lib/temporary-migrations/pm-id-split/record.js, hooks/lib/temporary-migrations/pm-id-split/alias.js, hooks/lib/temporary-migrations/pm-id-split/command.js, hooks/pm-session/pm-lock.js, hooks/workflow-state/state-io/state-lock.js, hooks/workflow-state/state-io/core.js, bin/pm-state
// Tags: TL2, scope:issue-specific, issue-3205, pm-session, pm-id, temporary-migration, workflow-state
// #3205: the temporary PM id migration (phase A PM states + mailboxes, phase B other sessions' notes), its
// lock and time limits, the completion record, migrate-ids / migration-status. Dispatcher only; cases in ./feature-3205-pm-id-migration/.
// TL3 gap: a migration racing a real second Claude Code process (old code writing an old tag) is reproduced
// in process only; the real cross-process interleaving and a real clock past LOCAL_MIGRATION_MS are not observed.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-id-mig-cwd-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const DIR = path.join(__dirname, "feature-3205-pm-id-migration");
const local = require(path.join(DIR, "local-cases.js"));
const lock = require(path.join(DIR, "lock-cases.js"));
const command = require(path.join(DIR, "command-cases.js"));
const unreadable = require(path.join(DIR, "unreadable-cases.js"));

caseBegin("pm-id-migration-phase-a", "hooks/lib/temporary-migrations/pm-id-split/local.js");
local.phaseA();
caseEnd();

caseBegin("pm-id-migration-phase-b-notes", "hooks/lib/temporary-migrations/pm-id-split/notes.js");
local.phaseB();
caseEnd();

caseBegin("pm-id-migration-locks", "hooks/pm-session/pm-lock.js");
lock.locks();
caseEnd();

caseBegin("pm-id-migration-deadline", "hooks/lib/temporary-migrations/pm-id-split/index.js");
lock.deadline();
caseEnd();

caseBegin("pm-id-migrate-ids-command", "hooks/lib/temporary-migrations/pm-id-split/command.js");
command.migrateIds();
caseEnd();

caseBegin("pm-id-no-alias-after-done", "hooks/lib/temporary-migrations/pm-id-split/alias.js");
command.afterDone();
caseEnd();

caseBegin("pm-id-migrate-ids-after-done", "hooks/lib/temporary-migrations/pm-id-split/command.js");
command.rerun();
caseEnd();

caseBegin("pm-id-first-add-after-merge", "hooks/pm-session/writer.js");
command.afterMerge();
caseEnd();

caseBegin("pm-id-unreadable-state-file", "hooks/lib/temporary-migrations/pm-id-split/command.js");
unreadable.unreadable();
caseEnd();

caseBegin("pm-id-phase-b-waits-for-unreadable", "hooks/lib/temporary-migrations/pm-id-split/notes.js");
unreadable.notesWait();
caseEnd();

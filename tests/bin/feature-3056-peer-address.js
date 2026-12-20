"use strict";
// Tests: hooks/lib/peer-address.js, hooks/session-start-peer-address.js, hooks/post-tool-use-peer-ref.js, hooks/user-prompt-submit-issue-title.js, hooks/conv-lang-reinject.js, bin/find-peer.d/main.js, bin/find-peer.d/agents-list.js, bin/find-peer.d/staged.js, hooks/lib/peer-address/address-record.js, hooks/lib/peer-address/listing-parser.js, hooks/lib/peer-address/name-match.js, hooks/lib/peer-address/policy.js, hooks/lib/peer-address/probe.js, hooks/lib/peer-address/records.js, hooks/lib/peer-address/ref-ledger.js, hooks/lib/peer-address/resolve.js, hooks/lib/peer-address/address-index.js
// Tags: TL2, scope:issue-specific, issue-3056, peer-address, find-peer, cross-session, sendmessage, address-index, superseded
// #3056 p3 S5-S7: the destination of a peer is resolved stage by stage — (0) address record, (1) ref ledger newer
// than the session epoch, (2) sessions entry, (3) probe, (4) sid- suffix, (5) stop — by a pure resolver; the records
// are written by a SessionStart and a PostToolUse(ListAgents) hook; a probe is recorded and swallowed in front of the
// title hook; find-peer prints the stage, the send-failure retry, the probes and the stop reason.
// TL3 gap: a real CLAUDE_CODE_MESSAGING_SOCKET, a real ListAgents tool_response and a real SendMessage of a probe are
// not exercised (model tools; no claude -p here); every input is a hand-built fixture in the observed shapes.
// Split: ./feature-3056-peer-address/{world,resolve-cases,writer-cases,probe-cases,find-peer-cases}.js.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const W = require("./feature-3056-peer-address/world");
const RC = require("./feature-3056-peer-address/resolve-cases");
const WC = require("./feature-3056-peer-address/writer-cases");
const PC = require("./feature-3056-peer-address/probe-cases");
const FC = require("./feature-3056-peer-address/find-peer-cases");

const restore = isolate();
const world = W.makeWorld();
after(() => { world.cleanup(); restore(); });

caseBegin("S5 resolver stage 0: the address record, --failed 0 and STAGE0_ENABLED", "hooks/lib/peer-address.js");
RC.stage0();
caseEnd();

caseBegin("S5 resolver stage 1: the ref ledger and the session epoch", "hooks/lib/peer-address.js");
RC.stage1();
caseEnd();

caseBegin("S5 resolver stage 2: the sessions entry", "hooks/lib/peer-address.js");
RC.stage2();
caseEnd();

caseBegin("S5 resolver stage 3: probes, answers, busy rows and pending nonces", "hooks/lib/peer-address.js");
RC.stage3();
caseEnd();

caseBegin("S5 resolver stages 4 and 5: the suffix, then stop", "hooks/lib/peer-address.js");
RC.stage45();
caseEnd();

caseBegin("R1 resolver: a superseded session stops before stage 0", "hooks/lib/peer-address/resolve.js");
RC.superseded();
caseEnd();

caseBegin("S6 the address record writer","hooks/session-start-peer-address.js");
WC.addressRecord(world);
caseEnd();

caseBegin("S6 the session epoch writer", "hooks/session-start-peer-address.js");
WC.epoch(world);
caseEnd();

caseBegin("R1 the address index writer", "hooks/lib/peer-address/address-index.js");
WC.addressIndex(world);
caseEnd();

caseBegin("S6 the ref ledger writer","hooks/post-tool-use-peer-ref.js");
WC.ledger(world);
caseEnd();

caseBegin("S6 isProbe", "hooks/lib/peer-address.js");
PC.isProbe();
caseEnd();

caseBegin("S6 the probe receiver in front of the title hook", "hooks/user-prompt-submit-issue-title.js");
PC.receiver(world);
caseEnd();

caseBegin("S6 the reinject hook ignores a probe prompt", "hooks/conv-lang-reinject.js");
PC.reinject(world);
caseEnd();

caseBegin("S7 find-peer destinations, the send-failure retry and stop", "bin/find-peer.d/main.js");
FC.destinations(world);
caseEnd();

caseBegin("S7 find-peer probes and --probe-wait", "bin/find-peer.d/main.js");
FC.probes(world);
caseEnd();

caseBegin("R1 find-peer stops a superseded session (exit 6, SUPERSEDED_BY)", "bin/find-peer.d/staged.js");
FC.superseded(world);
caseEnd();

caseBegin("S7 agents-list.js re-exports the listing parser", "bin/find-peer.d/agents-list.js");
FC.reexport();
caseEnd();

caseBegin("R3a the listing parser reads a cut-off ListAgents dump", "hooks/lib/peer-address/listing-parser.js");
RC.truncatedParser();
caseEnd();

caseBegin("R3a resolver: a cut-off dump never decides by the sessions entry", "hooks/lib/peer-address/resolve.js");
RC.truncatedResolve();
caseEnd();

caseBegin("R3a find-peer over a cut-off dump", "hooks/lib/peer-address/resolve.js");
FC.truncated(world);
caseEnd();

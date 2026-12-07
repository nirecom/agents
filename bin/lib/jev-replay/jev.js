"use strict";
// bin/lib/jev-replay/jev.js — the replay's Jev calls (#2985 D5): the broker's parts without the
// broker. The adapter of the given registry entry builds the questions and maps the answers;
// provider-core sends them. The circuit breaker, the liveness marker and the decision log are
// never touched, so a replay cannot open a breaker or add a record for a live session.

const path = require("path");

const REPO = path.resolve(__dirname, "..", "..", "..");
const provider = require(path.join(REPO, "hooks", "lib", "jev", "provider-core.js"));

// A replay is not under the hook budget: one query may take this long.
const QUERY_TIMEOUT_MS = 60000;
const SESSION_ID = "jev-replay";

// jevClient(overrides) -> {check() -> {ok, status}, ask(entry, adapter, state) -> {status, p}}.
// overrides: the test overrides captured before .env was loaded (loopback JEV_BASE_URL only).
function jevClient(overrides) {
  const ctx = provider.jevCoreInit({ sessionId: SESSION_ID, overrides, pointTimeouts: { queryTimeoutMs: QUERY_TIMEOUT_MS } });
  let checked = null;
  return {
    check() {
      if (!checked) checked = provider.jevCoreCheck(ctx);
      return checked;
    },
    // p: {key: p|null} over adapter.keys(entry); status "ok" only when Jev answered.
    async ask(entry, adapter, state) {
      if (!this.check().ok) return { status: "no-key", p: null };
      let questions;
      try { questions = adapter.buildQuestions(entry); } catch (_e) { return { status: "unmappable", p: null }; }
      const r = await provider.jevCoreRun(ctx, { state, questions });
      if (r.status !== "ok") return { status: r.status, p: null };
      const m = adapter.mapAnswers(r.response, entry);
      const items = (m && m.items) || {};
      const p = {};
      for (const k of adapter.keys(entry)) p[k] = items[k] && typeof items[k].p === "number" ? items[k].p : null;
      const answered = Object.values(p).some((v) => v !== null);
      return { status: answered ? "ok" : "unmappable", p: answered ? p : null, model: r.model };
    },
  };
}

module.exports = { QUERY_TIMEOUT_MS, jevClient };

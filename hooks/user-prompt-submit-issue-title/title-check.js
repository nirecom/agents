"use strict";
// The check of a title the LLM gave after the hook's summary note (#3326): one that looks like a secret is not kept.
// Only an unasked run is checked, so a typed /rename and a rename the user asks for are the two ways past it.

const SN = require("../lib/session-name");
const { secretHits } = require("../lib/output-sanitize");
const { boundRun, askedOf } = require("./rename-log");

const DIGIT_OR_SYMBOL_RE = /[0-9!-/:-@[-`{-~]/;

// looksSecret(title) -> whether it holds a credential shape, or a secret-ish word whose value has an ASCII digit or
// symbol (without the quotes around it): "Password: reset flow" is an ordinary summary.
function looksSecret(title) {
  const { shaped, values } = secretHits(title.replace(SN.SESSION_NAME_SUFFIX_RE, ""));
  return shaped || values.some((v) => DIGIT_OR_SYMBOL_RE.test(v.replace(/^["']|["']$/g, "")));
}

// refusedAt({title, renames, own, isHookMade()}) -> ms of the run that gave the refused title, or null. The bound is the
// summary note, not the last emit: a title the model leaves in place must stay refused after the hook named again.
function refusedAt({ title, renames, own, isHookMade }) {
  const run = boundRun(renames, title, own.summary_noted_at);
  return run && !askedOf(run, own) && looksSecret(title) && !isHookMade() ? run.at : null;
}

module.exports = { looksSecret, refusedAt };

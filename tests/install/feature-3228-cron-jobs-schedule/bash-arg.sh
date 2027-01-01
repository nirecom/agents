#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# Bash resolution (#2488): without --bash, register asks `node bin/cron-jobs resolve-bash` (CRON_JOBS_BASH first) before
# it touches any scheduler, and bakes the answer after --bash. release never resolves bash.

body_bash_arg_baked_into_every_scheduler() {
  local k n
  for k in $KINDS; do
    n="$(name_on "$k")"
    D="$(branch "bash-$k")"
    reg_own "$k" "$D"; ck "$k: register exits 0" "0" "$?"
    timers_on "$k" "$D" >/dev/null
    ck "$k: the job ends with --bash CRON_JOBS_BASH" "1" "$(same "$(command_of "$D" "$k:$n" | sed 's/.* --bash //')" "$BASH_PIN")"
  done
}

# A bash path holding a quote and a space reaches the job whole: the crontab line is run as cron would, the systemd
# ExecStart is read back between its double quotes. The path need not exist: the stub CLI answers as given.
body_bash_path_with_a_quote_and_a_space() {
  local q="$ROOT/bash-quote-agents" weird
  weird="$(pmform "$ROOT")/it's git/bin/ba sh"
  copy_checkout "$q"
  D="$(branch bash-quote-cron)"
  CRON_JOBS_BASH="$weird" SCHED_RUN="$q/$SCHED_REL" reg_own crontab "$D"; ck "crontab: register with a quoted bash path exits 0" "0" "$?"
  cron_run "$D"; ck "crontab: the registered command finishes (rc 0)" "0" "$?"
  ck "crontab: the job receives the whole bash path after --bash" "$weird" "$(awk 'f{print;exit} $0=="--bash"{f=1}' "$D/ran" 2>/dev/null)"
  D="$(branch bash-quote-systemd)"
  CRON_JOBS_BASH="$weird" SCHED_RUN="$q/$SCHED_REL" reg_own systemd "$D"; ck "systemd: register with a quoted bash path exits 0" "0" "$?"
  ck "systemd: ExecStart double-quotes the whole bash path" "$weird" "$(sed -n 's/^ExecStart=.*--bash "\(.*\)"[[:space:]]*$/\1/p' "$(service_of "$D")" 2>/dev/null)"
}

# launchd: & < > in the bash path and in the checkout path are XML-escaped, and unescaping gives the values back. A
# literal `&amp;` in the bash path catches a missing or a doubled escape. The checkout holds < > where the file system
# allows them; on Windows it holds `&` and a literal `&lt;`. plist-check.js prints WF (1 = well-formed, every & an
# entity, no raw < > in text), the unescaped ProgramArguments as ARG lines, and WorkingDirectory as WD.
body_launchd_plist_escapes_xml_specials() {
  local x="$ROOT/x<&>-agents" weird out ck_js="$ROOT/plist-check.js"
  weird="$(pmform "$ROOT")/a&b <c> &amp; d/bin/bash"
  copy_checkout "$x" 2>/dev/null || { x="$ROOT/x&lt;&-agents"; copy_checkout "$x"; }
  cat >"$ck_js" <<'EOF'
const t = require("fs").readFileSync(process.argv[2], "utf8");
const body = t.replace(/^<\?xml[^>]*\?>\s*/, "").replace(/<!DOCTYPE[^>]*>\s*/, "");
let wf = !/&(?!(amp|lt|gt|quot|apos);)/.test(body);
const stack = [];
for (const p of body.split(/(<[^<>]*>)/)) {
  if (p.startsWith("<") && p.endsWith(">")) {
    const m = /^<(\/?)([A-Za-z][\w.-]*)(\s[^<>]*)?(\/?)>$/.exec(p);
    if (!m) { wf = false; break; }
    if (m[4]) continue;
    if (!m[1]) stack.push(m[2]); else if (stack.pop() !== m[2]) { wf = false; break; }
  } else if (/[<>]/.test(p)) { wf = false; break; }
}
if (stack.length) wf = false;
const un = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const pa = (/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(t) || ["", ""])[1];
const wd = (/<key>WorkingDirectory<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(t) || ["", ""])[1];
console.log([`WF=${wf ? 1 : 0}`, ...[...pa.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => `ARG=${un(m[1])}`), `WD=${un(wd)}`].join("\n"));
EOF
  D="$(branch bash-xml-launchd)"
  CRON_JOBS_BASH="$weird" SCHED_RUN="$x/$SCHED_REL" reg_own launchd "$D"; ck "launchd: register with & < > in the paths exits 0" "0" "$?"
  out="$("$NODE_REAL" "$(pmform "$ck_js")" "$(pmform "$(plist_of "$D")")" 2>&1)"
  arg() { sed -n 's/^ARG=//p' <<<"$out" | sed -n "$1p"; }
  ck "launchd: the plist is well-formed XML with every & < > escaped" "1" "$(sed -n 's/^WF=//p' <<<"$out")"
  ck "launchd: the first argument is node, the second the checkout's bin/cron-jobs" "1 1" "$(same "$(arg 1)" "$NODE_REAL") $(same "$(arg 2)" "$x/bin/cron-jobs")"
  ck "launchd: then run, its own name and --bash" "run --timer cron-jobs.a --bash" "$(arg 3,6 | tr '\n' ' ' | sed 's/ $//')"
  ck "launchd: the unescaped bash is CRON_JOBS_BASH, and it is the last one" "$weird" "$(arg '7,$')"
  ck "launchd: the unescaped WorkingDirectory is the checkout" "1" "$(same "$(sed -n 's/^WD=//p' <<<"$out")" "$x")"
}

body_unresolvable_bash_touches_no_scheduler() {
  local k
  for k in $KINDS; do
    D="$(branch "bash-bad-$k")"
    CRON_JOBS_BASH="$ROOT/no-such-bash" try_reg "$k" "$D"
    refused "$k: a CRON_JOBS_BASH that is not there" "$k" "$D" "$?" 'CRON_JOBS_BASH'
  done
}

body_release_does_not_resolve_bash() {
  D="$(branch bash-release)"
  reg_own crontab "$D"; ck "fixture: register exits 0" "0" "$?"
  CRON_JOBS_BASH="$ROOT/no-such-bash" on crontab "$D" release; ck "release with a bad CRON_JOBS_BASH exits 0" "0" "$?"
  ck "release removes the timer" "" "$(timers_on crontab "$D")"
}

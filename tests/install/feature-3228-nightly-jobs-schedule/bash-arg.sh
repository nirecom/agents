# tests/install/feature-3228-nightly-jobs-schedule/bash-arg.sh — #2488 bash-resolution case bodies, sourced by
# the dispatcher after lib.sh and node-lib.sh (no_writes, marker_file). Assumed interface (#2488 detail plan,
# installer step): install mode resolves bash with `node bin/nightly-jobs --resolve-bash` (NIGHTLY_JOBS_BASH
# first) before it touches any scheduler; a failure dies with exit 1 and changes nothing. The resolved path is
# baked as `--bash <path>` into the launchd ProgramArguments, the systemd ExecStart and the cron line.
# --uninstall never resolves bash. SCHED_BASH (lib.sh sched) sets NIGHTLY_JOBS_BASH for one run.

# after_bash <text> — the argument right after `--bash`: a quoted one whole (Windows paths hold spaces), else
# the next bare word.
after_bash() {
  local q
  q="$(printf '%s\n' "$1" | sed -n -E "s/.*--bash[[:space:]]+[\"']([^\"']*)[\"'].*/\1/p")"
  if [ -n "$q" ]; then printf '%s' "$q"; else printf '%s\n' "$1" | sed -n -E 's/.*--bash[[:space:]]+([^[:space:]]+).*/\1/p'; fi
}

body_bash_arg_baked_into_every_scheduler() {
  local D PA ARGS EXEC LINE
  D="$(branch bash-launchd)"
  sched "$D" Darwin 1; ck "launchd: register exits 0" "0" "$?"
  PA="$(sed -n '/<key>ProgramArguments<\/key>/,/<\/array>/p' "$D/home/Library/LaunchAgents"/*$NEW*.plist 2>/dev/null)"
  ARGS="$(printf '%s\n' "$PA" | sed -n 's|.*<string>\(.*\)</string>.*|\1|p')"
  ck "launchd: the element after --bash is NIGHTLY_JOBS_BASH" "1" "$(same "$(printf '%s\n' "$ARGS" | awk 'f{print;exit} $0=="--bash"{f=1}')" "$BASH_PIN")"
  D="$(branch bash-systemd)"
  sched "$D" Linux 0; ck "systemd: register exits 0" "0" "$?"
  EXEC="$(grep -h '^ExecStart=' "$D/home/.config/systemd/user"/*$NEW*.service 2>/dev/null)"
  ck "systemd: ExecStart passes --bash NIGHTLY_JOBS_BASH" "1" "$(same "$(after_bash "$EXEC")" "$BASH_PIN")"
  D="$(branch bash-cron)"
  sched "$D" Linux 1; ck "cron: register exits 0" "0" "$?"
  LINE="$(grep "# agents:$NEW" "$D/crontab" 2>/dev/null)"
  ck "cron: the line passes --bash NIGHTLY_JOBS_BASH" "1" "$(same "$(after_bash "$LINE")" "$BASH_PIN")"
}

# A bash path holding a quote and a space survives both quotings: the cron line's sq_escape (the job, run as cron
# would, receives it whole after --bash) and the systemd ExecStart double quotes. The checkout is a copy of the
# script beside a bash/JS polyglot bin/nightly-jobs: node answers --resolve-bash with NIGHTLY_JOBS_BASH as given
# (the path need not exist), bash writes each argument it got on its own line to CRON_RUN_MARK.
polyglot_checkout() {
  mkdir -p "$1/bin" "$1/install/linux" || return 1
  printf '#!/usr/bin/env bash\ntrue //; printf "%%s\\n" "$@" >"$CRON_RUN_MARK"; exit 0\nif (process.argv.includes("--resolve-bash")) console.log(process.env.NIGHTLY_JOBS_BASH);\n' >"$1/bin/nightly-jobs"
  chmod +x "$1/bin/nightly-jobs"
  cp "$SCHED" "$1/$SCHED_REL"
}

body_bash_path_with_a_quote_and_a_space() {
  local QB="$ROOT/bash-quote-agents" WEIRD="/opt/it's git/bin/ba sh" D GOT EXEC
  polyglot_checkout "$QB"
  D="$(branch bash-quote-cron)"
  SCHED_BASH="$WEIRD" SCHED_RUN="$QB/$SCHED_REL" sched "$D" Linux 1; ck "cron: register with a quoted bash path exits 0" "0" "$?"
  cron_run "$D"; ck "cron: the registered command finishes (rc 0)" "0" "$?"
  GOT="$(awk 'f{print;exit} $0=="--bash"{f=1}' "$D/ran" 2>/dev/null)"
  ck "cron: the job receives the whole bash path after --bash" "$WEIRD" "$GOT"
  D="$(branch bash-quote-systemd)"
  SCHED_BASH="$WEIRD" SCHED_RUN="$QB/$SCHED_REL" sched "$D" Linux 0; ck "systemd: register with a quoted bash path exits 0" "0" "$?"
  EXEC="$(grep -h '^ExecStart=' "$D/home/.config/systemd/user"/*$NEW*.service 2>/dev/null)"
  GOT="$(printf '%s\n' "$EXEC" | sed -n 's/.*--bash "\(.*\)"[[:space:]]*$/\1/p')"
  ck "systemd: ExecStart double-quotes the whole bash path" "$WEIRD" "$GOT"
}

# launchd: & < > in NIGHTLY_JOBS_BASH and in the checkout path are XML-escaped in the plist's <string>s, the plist
# stays well-formed, and unescaping gives the original values back. A literal `&amp;` in the bash path catches a
# missing or a doubled escape. The checkout holds < > where the file system allows them (not on Windows: there it
# holds `&` and a literal `&lt;`). plist-check.js prints WF (1 = well-formed, every & an entity, no raw < > in
# text) and the unescaped ProgramArguments (CLI, FLAG, BASH) and WorkingDirectory (WD).
body_launchd_plist_escapes_xml_specials() {
  local QX="$ROOT/x<&>-agents" WEIRD="/opt/a&b <c> &amp; d/bin/bash" D OUT CK="$ROOT/plist-check.js"
  polyglot_checkout "$QX" 2>/dev/null || { QX="$ROOT/x&lt;&-agents"; polyglot_checkout "$QX"; }
  cat >"$CK" <<'EOF'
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
const args = [...pa.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => un(m[1]));
const wd = (/<key>WorkingDirectory<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(t) || ["", ""])[1];
console.log(`WF=${wf ? 1 : 0}\nCLI=${args[0] || ""}\nFLAG=${args[1] || ""}\nBASH=${args[2] || ""}\nWD=${un(wd)}`);
EOF
  D="$(branch bash-xml-launchd)"
  SCHED_BASH="$WEIRD" SCHED_RUN="$QX/$SCHED_REL" sched "$D" Darwin 1; ck "launchd: register with & < > in the paths exits 0" "0" "$?"
  OUT="$("$NODE_REAL" "$(pmform "$CK")" "$(pmform "$D/home/Library/LaunchAgents/agents.$NEW.plist")" 2>&1)"
  pv() { printf '%s\n' "$OUT" | sed -n "s/^$1=//p"; }
  ck "launchd: the plist is well-formed XML with every & < > escaped" "1" "$(pv WF)"
  ck "launchd: ProgramArguments[1] is --bash" "--bash" "$(pv FLAG)"
  ck "launchd: the unescaped bash after --bash is NIGHTLY_JOBS_BASH" "$WEIRD" "$(pv BASH)"
  ck "launchd: the unescaped ProgramArguments[0] is the checkout's bin/nightly-jobs" "1" "$(same "$(pv CLI)" "$QX/bin/nightly-jobs")"
  ck "launchd: the unescaped WorkingDirectory is the checkout" "1" "$(same "$(pv WD)" "$QX")"
}

body_unresolvable_bash_touches_no_scheduler() {
  local BAD="$ROOT/no-such-bash" D
  D="$(branch bash-bad-cron)"
  seed_old_cron "$D"
  SCHED_BASH="$BAD" sched "$D" Linux 1; ck "cron: a bad NIGHTLY_JOBS_BASH exits 1" "1" "$?"
  ck "cron: the old line is left" "1" "$(old_cron_lines "$D/crontab")"
  ck "cron: no nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "cron: no crontab write at all" "1" "$(no_writes "$D")"
  ck "cron: the output names NIGHTLY_JOBS_BASH" "1" "$(has "$D/out" 'NIGHTLY_JOBS_BASH')"
  ck "cron: no install marker" "no" "$([ -f "$(marker_file "$D")" ] && echo yes || echo no)"
  D="$(branch bash-bad-systemd)"
  seed_old_systemd "$D"
  SCHED_BASH="$BAD" sched "$D" Linux 0; ck "systemd: a bad NIGHTLY_JOBS_BASH exits 1" "1" "$?"
  ck "systemd: the old unit files are left" "2" "$(count "$D/home/.config/systemd/user" "$OLD.*")"
  ck "systemd: no nightly-jobs unit" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
  ck "systemd: no systemctl enable/disable/daemon-reload" "1" "$(no_writes "$D")"
  D="$(branch bash-bad-launchd)"
  seed_old_launchd "$D"
  SCHED_BASH="$BAD" sched "$D" Darwin 1; ck "launchd: a bad NIGHTLY_JOBS_BASH exits 1" "1" "$?"
  ck "launchd: the old plist is left" "1" "$(count "$D/home/Library/LaunchAgents" "*$OLD*.plist")"
  ck "launchd: no nightly-jobs plist" "0" "$(count "$D/home/Library/LaunchAgents" "*$NEW*.plist")"
  ck "launchd: no launchctl call" "1" "$(no_writes "$D")"
}

body_uninstall_does_not_resolve_bash() {
  local D
  D="$(branch bash-uninstall)"
  sched "$D" Linux 1; ck "fixture: register exits 0" "0" "$?"
  ck "fixture: one nightly-jobs line" "1" "$(lines_with "$NEW" "$D/crontab")"
  SCHED_BASH="$ROOT/no-such-bash" sched "$D" Linux 1 --uninstall; ck "uninstall with a bad NIGHTLY_JOBS_BASH exits 0" "0" "$?"
  ck "uninstall removes the nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
}

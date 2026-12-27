#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "launchers.sh: source only" >&2; exit 1; fi
# launcher-source, launcher-list, and the entry installer that comes before every role.

t_launcher_source() {
  scn; put tools/launch $'#!/usr/bin/env bash\necho two'; judge "launcher source body edit" "$NOT_REQUIRED"
  scn; put tools/launch $'#!/usr/bin/env node\nconsole.log(1)'; judge "launcher source bash to node" "$SOURCE_REASON"
  scn; put tools/launch $'#!/usr/bin/env python3\nprint(1)'; judge "launcher source with an unresolvable interpreter" "$CANNOT_JUDGE"
  scn; put tools/launch 'echo no shebang'; judge "launcher source without a shebang" "$CANNOT_JUDGE"
  scn; del tools/launch; judge "launcher source deleted" "$SOURCE_REASON"
  settle
}

t_launcher_list() {
  local list=install/path-exposed-commands.txt
  scn; put "$list" $'cmd-one\ncmd-two\nunlisted'; judge "the list itself changed" "$INSTALLER_REASON"
  scn; put bin/cmd-one $'#!/usr/bin/env bash\necho two'; judge "listed command body edit" "$NOT_REQUIRED"
  scn; put bin/cmd-two $'#!/usr/bin/env bash\necho 2'; judge "listed command node to bash" "$SOURCE_REASON"
  scn; del bin/cmd-one; judge "listed command deleted" "$SOURCE_REASON"
  scn; put bin/unlisted $'#!/usr/bin/env node\nconsole.log(1)'; judge "unlisted command interpreter change" "$NOT_REQUIRED"
  settle
}

t_entry_installer() {
  scn; put install.ps1; judge "install.ps1 modified" "installer_rerun=required|install.ps1 modified in PR"
  scn; put install.sh; judge "install.sh modified" "installer_rerun=required|install.sh modified in PR"
  scn; put conf/app.conf; put install.sh; judge "install.sh wins over a deployed source" "installer_rerun=required|install.sh modified in PR"
  scn; del install.sh; judge "install.sh deleted" "installer_rerun=required|install.sh modified in PR"
  scn; rm "$WT/install.ps1"; base_commit; add install.ps1; judge "install.ps1 added" "installer_rerun=required|install.ps1 modified in PR"
  settle
}

t_no_entry_installer() {
  scn; rm "$WT/install.sh" "$WT/install.ps1"; base_commit; put install/undeclared.sh; put conf/app.conf
  judge "no entry installer before or after" "$NOT_REQUIRED"
  scn; rm "$WT/install.sh" "$WT/install.ps1" "$WT/$DECL_REL"; base_commit; put notes.md
  judge "no entry installer and no declaration" "$NOT_REQUIRED"
  scn; rm "$WT/install.ps1"; base_commit; put install/undeclared.sh; judge "install.sh alone is an entry installer" "$INSTALLER_REASON"
  scn; rm "$WT/install.sh"; base_commit; put install/undeclared.sh; judge "install.ps1 alone is an entry installer" "$INSTALLER_REASON"
  scn; put install.sh; PR=""; judge "no PR number" "$NOT_REQUIRED"
  settle
}

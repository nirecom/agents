#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "roles.sh: source only" >&2; exit 1; fi
# Classification of one changed path by its declared role, and by the two declarations together.

t_pr_side_declaration_only() {
  # The entry writes a script checkout declaration that says the opposite in both scenarios.
  scn; put conf/app.conf; judge "PR side declares a copy source, script checkout runtime data" "$SOURCE_REASON"
  scn; put notes.md; judge "PR side declares nothing, script checkout a copy source" "$NOT_REQUIRED"
  settle
}

t_no_rerun_categories() {
  scn; put CLAUDE.md; judge "symlink source content edit" "$NOT_REQUIRED"
  scn; put install/win/profile.ps1; judge "symlink source content edit under install/" "$NOT_REQUIRED"
  scn; put install/data/a.json; judge "runtime data under install/ (directory entry)" "$NOT_REQUIRED"
  scn; put install/README.md; judge "docs under install/" "$NOT_REQUIRED"
  scn; put install/tools/probe.js; judge "unreached script under install/" "$NOT_REQUIRED"
  settle
}

t_unclassified_path() {
  scn; put install/undeclared.sh; judge "unclassified edit under install/" "$INSTALLER_REASON"
  scn; add install/brand-new.sh; judge "unclassified new file under install/" "$INSTALLER_REASON"
  scn; put notes.md; judge "unclassified edit outside install/" "$NOT_REQUIRED"
  scn; put notes.md; put install/undeclared.sh; judge "one required path among several wins" "$INSTALLER_REASON"
  settle
}

t_copy_and_unknown_role() {
  scn; put conf/app.conf; judge "copy source outside install/" "$SOURCE_REASON"
  scn; put install/win/template.xml; judge "copy source under install/" "$INSTALLER_REASON"
  scn; decl before "+future-role conf/other.conf required"; put conf/other.conf
  judge "unknown role outside install/" "$SOURCE_REASON"
  # The runtime-data directory row keeps a dropped unknown row from falling back to "undeclared under install/".
  scn; decl before "+future-role install/data/a.json required"; put install/data/a.json
  judge "unknown role under install/" "$INSTALLER_REASON"
  # A source outside install/ whose only role is apply-source.
  scn; write_file "$WT" config/vscode-extensions.txt; decl before "+apply-source config/vscode-extensions.txt required"
  put config/vscode-extensions.txt; judge "apply source outside install/" "$SOURCE_REASON"
  scn; put settings.json '{"a":1}'; judge "settings-base" "$SOURCE_REASON"
  scn; add settings-extension.json '{}'; judge "settings-extension" "$SOURCE_REASON"
  settle
}

t_symlink_source_existence() {
  scn; add extra.conf; judge "symlink source file added" "$SOURCE_REASON"
  scn; del CLAUDE.md; judge "symlink source file deleted" "$SOURCE_REASON"
  scn; ren CLAUDE.md notes-old.md; judge "symlink source file renamed to an undeclared path" "$SOURCE_REASON"
  scn; ren notes.md extra.conf; judge "undeclared file renamed to a symlink source" "$SOURCE_REASON"
  scn; del install/win/profile.ps1; judge "symlink source deleted under install/" "$INSTALLER_REASON"
  settle
}

t_symlink_directory_entry() {
  scn; put skills/a/SKILL.md; judge "edit inside a declared directory" "$NOT_REQUIRED"
  scn; add skills/b/SKILL.md; judge "file added inside an existing declared directory" "$NOT_REQUIRED"
  scn; ren skills/a/SKILL.md skills/b/SKILL.md; judge "rename inside a declared directory" "$NOT_REQUIRED"
  scn; del skills/a/SKILL.md; judge "declared directory removed" "$SOURCE_REASON"
  scn; ren skills/a/SKILL.md talents/a/SKILL.md; judge "declared directory renamed" "$SOURCE_REASON"
  scn; _drop skills/a/SKILL.md; base_commit; add skills/a/SKILL.md; judge "declared directory restored" "$SOURCE_REASON"
  settle
}

t_declarations_differ() {
  local old="+symlink-source old.conf required"
  scn; decl before "$old"; del old.conf; decl after; judge "row removed with its file: the before side decides" "$SOURCE_REASON"
  scn; add fresh.conf; decl after "+symlink-source fresh.conf required"; judge "row added with its file: the after side decides" "$SOURCE_REASON"
  scn; decl after "-conf/app" "+docs conf/app.conf required"; put conf/app.conf; judge "copy source becomes docs, file edited" "$SOURCE_REASON"
  scn; decl before "-conf/app" "+docs conf/app.conf required"; put conf/app.conf; decl after; judge "docs becomes copy source, file edited" "$SOURCE_REASON"
  scn; decl after "+docs install/undeclared.sh required"; put install/undeclared.sh; judge "undeclared install/ file becomes docs, file edited" "$INSTALLER_REASON"
  scn; decl after "$old" "+docs notes.md required"; judge "declaration alone changed" "$NOT_REQUIRED"
  # The side lacking the file must not classify it: there it is undeclared under install/.
  local fresh="+docs install/README-new.md required"
  scn; add install/README-new.md; decl after "$fresh"; judge "docs file and its row added together" "$NOT_REQUIRED"
  scn; write_file "$WT" install/README-new.md; decl before "$fresh"; del install/README-new.md; decl after
  judge "docs file and its row removed together" "$NOT_REQUIRED"
  settle
}

t_overlapping_rows() {
  scn; decl before "+docs conf/ required"; put conf/app.conf; judge "copy source inside a docs directory" "$SOURCE_REASON"
  scn; decl before "+docs conf/ required"; put conf/other.conf; judge "sibling covered by the docs directory only" "$NOT_REQUIRED"
  # An exact docs row must not hide the copy of the directory around it.
  scn; decl before "+copy-source conf/ required" "+docs conf/other.conf required"; put conf/other.conf
  judge "docs file inside a copy source directory" "$SOURCE_REASON"
  scn; decl before "+copy-source CLAUDE.md required"; put CLAUDE.md; judge "one path as symlink and copy source" "$SOURCE_REASON"
  scn; decl before "+symlink-source tools/launch required"; put tools/launch $'#!/usr/bin/env bash\necho two'
  judge "one path as symlink and launcher source, body edit" "$NOT_REQUIRED"
  settle
}

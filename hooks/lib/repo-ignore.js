"use strict";
// Ignore registration of the in-repo worktree base (#3166): dispatch and re-export only.

module.exports = Object.assign({},
  require("./repo-ignore/managed-block"),
  require("./repo-ignore/excludes-target"),
  require("./repo-ignore/global-layer"),
  require("./repo-ignore/exclude"),
  require("./repo-ignore/gitlinks"),
  require("./repo-ignore/command-repos"));

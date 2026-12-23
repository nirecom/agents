"use strict";
// test-diff-scope.js — whether a failing test's dependency set meets the branch diff (#3093).

const path = require("path");
const { scopeRows } = require(path.join(__dirname, "test-diff-scope", "scope"));

module.exports = { scopeRows };

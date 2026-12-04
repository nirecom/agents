"use strict";
// The boards whose user chose to keep the retired pm field (#3205): skills/migrate-tracker/scripts/delete-deprecated.js
// --keep records one; judge.js then reports the field without making the board NEEDED.
//   isKept(board) -> boolean; recordKept(board) -> writes {version:1, boards:{[board]: isoTime}}. board is "<owner>/<number>".

const { stateRootFile, readJsonFile, writeJsonAtomic } = require("../state-root-file");

const KEPT_FILE = "tracker-pm-field-kept.json";

function boardsOf() {
  const v = readJsonFile(stateRootFile(KEPT_FILE));
  return v && v.boards && typeof v.boards === "object" && !Array.isArray(v.boards) ? v.boards : {};
}

const keyOf = (board) => String(board || "").toLowerCase();

const isKept = (board) => Boolean(board) && Object.prototype.hasOwnProperty.call(boardsOf(), keyOf(board));

function recordKept(board) {
  const boards = Object.assign({}, boardsOf(), { [keyOf(board)]: new Date().toISOString() });
  writeJsonAtomic(stateRootFile(KEPT_FILE), { version: 1, boards });
}

module.exports = { KEPT_FILE, isKept, recordKept };

"use strict";
// Path columns of the shadow's TSV files arrive with backslash, TAB, and newline escaped as \\, \t, \n by the shell
// (_rtb_decide_shadow_escape); decodePath undoes that in one left-to-right pass. The one decoder for every reader.
const ESCAPES = { "\\": "\\", t: "\t", n: "\n" };
const decodePath = (s) => String(s).replace(/\\([\\tn])/g, (_, c) => ESCAPES[c]);

module.exports = { decodePath };

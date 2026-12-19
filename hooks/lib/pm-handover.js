"use strict";
// Dispatch + re-export only. Logic lives in ./pm-handover/ (#3056 p3: the PM hand-over to a new sid).
const { MARKER, CURSOR, transfer, continuePending, oldSidsOf } = require("./pm-handover/transfer");
const { scan } = require("./pm-handover/destinations");

module.exports = { MARKER, CURSOR, transfer, continuePending, oldSidsOf, scan };

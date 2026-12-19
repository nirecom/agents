"use strict";
// Peer destination resolution (#3056 p3): dispatch and re-export only (Pattern A). The parts live in ./peer-address/.
// #2943 and bin/find-peer call resolve() directly; the hooks write the records it reads.

const { resolve } = require("./peer-address/resolve");
const { readRecords } = require("./peer-address/records");
const { parseAgentsList, ownRow } = require("./peer-address/listing-parser");
const probe = require("./peer-address/probe");
const addressIndex = require("./peer-address/address-index");

module.exports = { resolve, readRecords, parseAgentsList, ownRow, isProbe: probe.isProbe, probe, addressIndex };

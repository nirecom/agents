"use strict";
// Prints the lines of write-constraints.js as a driver does (#2101). No case markers.
const ROOT = "../../../bin/lib";
const exported = Object.values(require(`${ROOT}/skill-driver/write-constraints`));
if (exported.length !== 1 || typeof exported[0] !== "function") throw new Error("write-constraints.js must export one function");
process.stdout.write(require(`${ROOT}/procedure-steps/lib/render`).renderBody(exported[0]()));

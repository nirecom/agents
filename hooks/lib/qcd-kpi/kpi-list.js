"use strict";
// The KPI list line of the PML2 injection (#3228 p3-9): the kpis[].id of the newest shipped QCD-KPI set, read
// through bin/lib/qcd-kpi/set.js (the set's single source of truth). Null when the sets cannot be read or none
// is shipped; the caller then leaves the line out and goes on.

function kpiListLine() {
  try {
    // Lazy: a hook that never renders the line never loads the measuring side.
    const sets = require("../../../bin/lib/qcd-kpi/set").shippedSets();
    if (!sets.length) return null;
    const newest = sets[sets.length - 1];
    const ids = (newest.kpis || []).map((k) => k.id);
    return `KPIs (v${newest.version}): ${ids.join(" ")} — read with \`bin/qcd-kpi show\``;
  } catch {
    return null;
  }
}

module.exports = { kpiListLine };

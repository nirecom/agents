"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-30 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// The residue point pm-init-driver.js and pm-rename-driver.js share (#3331): the output of `pm-state migrate-ids`
// becomes the question whether to exclude the residue. Delete it with hooks/lib/temporary-migrations/pm-id-split/.
const F = require("./frame");

const ASK_ID = "pm-state.migrate-ids-exclude";

function run(c) {
  const kv = F.parseKv(c.input);
  const lines = F.linesOf(c.input);
  if (kv.MIGRATE_IDS === "done") {
    return c.answer("done", [F.step("Tell the user the migration is done, and ask them to type the refused command again.")]);
  }
  if (["busy", "refused"].includes(kv.MIGRATE_IDS)) {
    const next = kv.NEXT ? `; next: ${kv.NEXT}` : "";
    F.stop(`migrate-ids ${kv.MIGRATE_IDS}: ${kv.REASON || "no reason given"}${next}`);
  }
  F.need(kv.MIGRATE_IDS === "residue", "the --input file is not the output of pm-state migrate-ids");
  const items = lines.filter((l) => l.startsWith("RESIDUE_ITEM="));
  F.need(items.length > 0 && /^[0-9a-f]{16}$/.test(kv.RESIDUE_DIGEST || ""), "the migrate-ids output lacks its RESIDUE_ITEM= lines or its RESIDUE_DIGEST=");
  const shown = items.map(F.raw);
  if (items.some((l) => /^RESIDUE_ITEM=pm-state\s/.test(l))) {
    return c.answer("stop", shown, {
      hint: `Show the user the RESIDUE_ITEM lines. ${F.HALT_HINT}`,
      reason: "a residue of kind pm-state is never excluded; the user fixes or removes that PM state first",
    });
  }
  return c.ask(ASK_ID, {
    question: "Exclude the listed residue from the PM id migration? Each item loses what its loses= names.",
    options: ["Exclude them", "Leave them"],
  }, [shown,
    F.run(F.tool("bin/pm-state", "migrate-ids", { "--approve-residue": kv.RESIDUE_DIGEST })),
    c.then("residue", "--input <file>", "Write its output to a file, then run"),
  ], "Show the user the RESIDUE_ITEM lines with the question. Go on to the RUN line only when the user chose to exclude them; otherwise stop here.");
}

module.exports = { residue: { input: "text", run } };
// --- END temporary: pm.tag → pm.id migration ---

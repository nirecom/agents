"use strict";
// Fakes shared by tests/tests/tl3-claude-helper.js and its fragments (no case markers here).

// redirectClaude(cp, fake, calls) — every "claude" spawn is pushed to calls and run as `node <fake> args…`.
function redirectClaude(cp, fake, calls) {
  for (const fn of ["spawnSync", "spawn"]) {
    const real = cp[fn];
    cp[fn] = (cmd, args, opts) => {
      if (cmd !== "claude") return real(cmd, args, opts);
      calls.push({ fn, cmd, args: [...(args || [])], opts: { ...(opts || {}) } });
      return real(process.execPath, [fake, ...(args || [])], { ...(opts || {}), shell: false });
    };
  }
}

// The source of the fake: records argv / watched env / cwd / stdin / the ledger as it was at start, prints out.
function fakeSource(watched, out) {
  return `"use strict";
const fs = require("fs");
const env = {};
for (const k of ${JSON.stringify(watched)}) if (process.env[k] !== undefined) env[k] = process.env[k];
let stdin = "";
try { stdin = fs.readFileSync(0, "utf8"); } catch (_) { stdin = ""; }
let ledger = "";
try { ledger = fs.readFileSync(process.env.TL3_LAUNCH_LEDGER, "utf8"); } catch (_) { ledger = ""; }
const disableMds = process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS || "";
fs.writeFileSync(process.env.TL3_FAKE_REC, JSON.stringify({ argv: process.argv.slice(2), env, cwd: process.cwd(), stdin, ledger, disableMds }));
process.stdout.write(${JSON.stringify(out)});
process.exit(Number(process.env.TL3_FAKE_RC || 0));
`;
}

const VALUED = { "--model": "model", "--setting-sources": "sources", "--tools": "tools", "--mcp-config": "mcp", "--session-id": "ids" };
const BARE = { "--strict-mcp-config": "strict", "--disable-slash-commands": "noSlash" };

// shape(argv) — the launch flags pulled out of argv (one array entry per occurrence, so a doubled flag shows)
// and `rest`, the remaining arguments in order. The helper's flag order is not a contract.
function shape(argv) {
  const s = { model: [], sources: [], tools: [], mcp: [], ids: [], strict: 0, noSlash: 0, rest: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (VALUED[argv[i]]) s[VALUED[argv[i]]].push(argv[(i += 1)]);
    else if (BARE[argv[i]]) s[BARE[argv[i]]] += 1;
    else s.rest.push(argv[i]);
  }
  return s;
}
// core(argv) — [models, setting sources, rest]: the part no launch option changes.
function core(argv) {
  const s = shape(argv);
  return [s.model, s.sources, s.rest];
}

module.exports = { redirectClaude, fakeSource, shape, core };

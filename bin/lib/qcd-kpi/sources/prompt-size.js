"use strict";
// C-WPS: the characters of the prompt files on origin/main, weighted by how often each file is loaded.
// Judged by `growth`, the % over a base commit. Both commits take high or low from this week's loads, so a change of the
// loads alone is no growth; each commit's own content decides what is always loaded there, so that change is growth.
// The base starts at the merge that brought C-WPS and moves only to a commit that weighs less (track.next_base).

const path = require("node:path");
const { mainWorktreeOf } = require("../../../../hooks/lib/main-worktree");
const { normalizeCwd } = require("../../../../hooks/lib/path-normalize");
const { explicitWorktreeBase } = require("../../../../hooks/lib/worktree-base");
const { promptTexts, renamedFrom } = require("../../prompt-size/sizes");
const { countLoads } = require("../../prompt-size/transcripts");
const { WEIGHTS, HIGH_LOADS_PER_WEEK, isAlwaysLoaded, tierOf } = require("../../prompt-size/tiers");
const { compareVersions } = require("../../prompt-size/growth");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_COMMIT_WITH_KPI = [
  "log", "origin/main", "--first-parent", "--diff-merges=first-parent", "--reverse", "--format=%H",
  '-S"C-WPS"', "--", "bin/lib/qcd-kpi/sets",
];

const trackOf = (row) => (row && row.track) || {};

function snapshot(ref) {
  return ref ? { texts: promptTexts(SCRIPT_CHECKOUT_ROOT, ref), ref } : { texts: new Map(), ref: null };
}

const alwaysIn = ({ texts }, file) => texts.has(file) && isAlwaysLoaded(file, texts.get(file));

// The high or low tier the previous row holds for a file: in base_tiers when the file was always loaded at its commit.
function previousFrequency(prev, file) {
  const { tiers = {}, base_tiers: baseTiers = {} } = trackOf(prev);
  return [tiers, baseTiers].filter((map) => Object.hasOwn(map, file)).map((map) => map[file]).find((tier) => tier !== "always");
}

// -> { tiers, baseTiers }. tiers: { path: tier } of every file of both commits, a renamed file under its new path only
// and a deleted one with the tier of its base version. baseTiers: the base tier of each file where it differs.
function tiersOf(ctx, { base, commit, weekAgo, loads }) {
  const countOf = (files) => [...new Set(files)].reduce((sum, file) => {
    const load = loads.get(file);
    return load === undefined ? sum : sum + load.reads + load.skillStarts + load.agentStarts;
  }, 0);
  const frequencyOf = (files, fullWeek) => (fullWeek ? tierOf({ always: false, loads: countOf(files) }) : "high");
  const oldPathIn = ({ texts, ref }) => {
    const renamed = ref ? renamedFrom(SCRIPT_CHECKOUT_ROOT, ref, commit.ref) : new Map();
    return (file) => (texts.has(renamed.get(file)) ? renamed.get(file) : file);
  };
  const inBase = oldPathIn(base);
  const inWeekAgo = oldPathIn(weekAgo);

  const tiers = {};
  const baseTiers = {};
  const compared = new Set();
  for (const file of commit.texts.keys()) {
    const [baseFile, oldFile] = [inBase(file), inWeekAgo(file)];
    compared.add(baseFile);
    // A file that is new, or was always loaded a week ago, has no full week of loads to be judged by.
    const frequency = frequencyOf([file, baseFile, oldFile], weekAgo.texts.has(oldFile) && !alwaysIn(weekAgo, oldFile));
    tiers[file] = alwaysIn(commit, file) ? "always" : frequency;
    const baseTier = alwaysIn(base, baseFile) ? "always" : frequency;
    if (base.texts.has(baseFile) && baseTier !== tiers[file]) baseTiers[file] = baseTier;
  }
  // The previous row holds a file renamed since the base, and deleted only now, under its new path.
  const prevCommit = trackOf(ctx.prev).commit;
  const renamedByPrev = base.ref && prevCommit ? renamedFrom(SCRIPT_CHECKOUT_ROOT, base.ref, prevCommit) : new Map();
  const prevPathOf = new Map([...renamedByPrev].map(([newPath, oldPath]) => [oldPath, newPath]));
  for (const file of base.texts.keys()) {
    if (compared.has(file) || commit.texts.has(file)) continue;
    tiers[file] = alwaysIn(base, file) ? "always"
      : previousFrequency(ctx.prev, prevPathOf.get(file) || file) || frequencyOf([file], !alwaysIn(weekAgo, file));
  }
  return { tiers, baseTiers };
}

function measure(ctx) {
  ctx.git(["fetch", "--quiet", "origin", "main"]);
  const commitId = ctx.git(["rev-parse", "--verify", "origin/main^{commit}"]).trim();
  const baseId = trackOf(ctx.prev).next_base || ctx.git(FIRST_COMMIT_WITH_KPI).split("\n")[0].trim();
  if (baseId === "") return { unmeasured: "C-WPS is not on origin/main yet" };

  const until = ctx.now.getTime();
  const since = until - ctx.window.days * DAY_MS;
  const weekAgoId = ctx.git(["rev-list", "-1", "--first-parent", `--before=${new Date(since).toISOString()}`, commitId]).trim();
  const [base, commit, weekAgo] = [baseId, commitId, weekAgoId].map(snapshot);

  const { transcriptBase } = ctx.roots;
  const root = mainWorktreeOf(SCRIPT_CHECKOUT_ROOT);
  if (root === null) throw new Error(`no main worktree found from ${SCRIPT_CHECKOUT_ROOT}`);
  const { loads } = countLoads({
    dir: normalizeCwd(transcriptBase) || transcriptBase, root, worktreeBase: explicitWorktreeBase(),
    files: [...new Set([base, commit, weekAgo].flatMap(({ texts }) => [...texts.keys()]))],
    since, until, deadline: ctx.deadline,
  });

  const { tiers, baseTiers } = tiersOf(ctx, { base, commit, weekAgo, loads });
  const { baseTotal, commitTotal } = compareVersions({
    root: SCRIPT_CHECKOUT_ROOT, base: baseId, commit: commitId, tiers, baseTiers, weights: WEIGHTS,
  });
  if (baseTotal === 0) return { unmeasured: `no prompt file in the base commit ${baseId}` };
  return {
    value: commitTotal,
    baseline: baseTotal,
    components: { growth: (100 * (commitTotal - baseTotal)) / baseTotal },
    track: {
      commit: commitId, compared_base: baseId, next_base: commitTotal < baseTotal ? commitId : baseId,
      weights: WEIGHTS, threshold: HIGH_LOADS_PER_WEEK, tiers, base_tiers: baseTiers,
    },
  };
}

module.exports = { measure };

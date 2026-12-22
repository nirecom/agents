"use strict";
// The gh stub of the QCD-KPI source tests, free of load-time side effects so a fake gh child process can load it
// too (tests/bin/feature-3328-qcd-kpi-daily/fake-cli.js). No case markers. sources-world.js re-exports gh().
// The stub answers JSON by subcommand and honors only --state and --label (any --search is ignored):
// repo view -> example-owner/agents; issue list -> issues; issue view <n> -> that issue; pr list -> PRs; api graphql -> the issues under
// data.repository.issues.nodes, data.search.nodes, data.nodes, plus data.repository.issue for a number= arg.

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? String(args[i + 1]) : null;
}
const hasLabel = (it, name) => (Array.isArray(it.labels) ? it.labels : (it.labels && it.labels.nodes) || []).some((l) => l.name === name);

// #3228 p3: a graphql PR search (`... on PullRequest`) answers the merged PRs as one page, commits in
// {pageInfo, nodes {commit}}; `pullRequest(number:)` answers that PR's commits. --slurp wraps the page in an array.
const commitConn = (cs) => ({ pageInfo: { hasNextPage: false, endCursor: null },
  nodes: (cs || []).map((c) => ({ commit: { authoredDate: c.authoredDate, committedDate: c.committedDate } })) });
function prSearch(a, prs) {
  const q = a.join(" ");
  let page;
  if (/pullRequest\s*\(/.test(q)) {
    const m = q.match(/number[:=]\s*(\d+)/);
    const p = m ? prs.find((x) => x.number === Number(m[1])) : null;
    page = { data: { repository: { pullRequest: p ? { number: p.number, commits: commitConn(p.commits) } : null } } };
  } else {
    page = { data: { search: { pageInfo: { hasNextPage: false, endCursor: null },
      nodes: prs.filter((p) => p.mergedAt).map((p) => ({ number: p.number, title: p.title, mergedAt: p.mergedAt, commits: commitConn(p.commits) })) } } };
  }
  return JSON.stringify(a.includes("--slurp") ? [page] : page);
}

// gh({issues, prs, fail}) -> fn(args) returning stdout; fn.calls keeps every args array.
function gh(data = {}) {
  const issues = data.issues || [];
  const prs = data.prs || [];
  const fn = (args) => {
    const a = args.map(String);
    fn.calls.push(a);
    if (data.fail) throw new Error("gh: HTTP 502 (fixture)");
    const state = argValue(a, "--state");
    const label = argValue(a, "--label");
    if (a[0] === "repo" && a[1] === "view") return JSON.stringify({ nameWithOwner: "example-owner/agents" });
    if (a[0] === "issue" && a[1] === "view") return JSON.stringify(issues.find((i) => String(i.number) === a[2].replace("#", "")) || {});
    if (a[0] === "issue" && a[1] === "list") {
      const want = state || "open";
      return JSON.stringify(issues.filter((i) => (want === "all" || i.state.toLowerCase() === want) && (!label || hasLabel(i, label))));
    }
    if (a[0] === "pr" && a[1] === "list") {
      const want = state || "open";
      return JSON.stringify(prs.filter((p) => want === "all" || (want === "merged" ? !!p.mergedAt : !p.mergedAt)));
    }
    if (a[0] === "api" && a[1] === "graphql" && /on\s+PullRequest|pullRequest\s*\(/.test(a.join(" "))) return prSearch(a, prs);
    if (a[0] === "api" && a[1] === "graphql") {
      const m = a.join(" ").match(/number[:=]\s*(\d+)/);
      const one = m ? issues.find((i) => i.number === Number(m[1])) : null;
      return JSON.stringify({ data: { repository: { issues: { nodes: issues }, issue: one }, search: { nodes: issues }, nodes: issues } });
    }
    throw new Error(`gh fixture: unhandled ${a.join(" ")}`);
  };
  fn.calls = [];
  return fn;
}

module.exports = { gh };

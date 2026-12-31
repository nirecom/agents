"use strict";
// `aws-scan cost` (#3331): the five largest services of this month and their trend. Amounts go to the JSON only.
const { ScanError } = require("./aws");
const { safe, table } = require("./report");

const OPERATION = "ce get-cost-and-usage";
const FLAT = 0.05; // a change within 5% is flat
const MAX_PAGES = 50;

const ymd = (year, month, day) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

// periods(now): UTC, End is exclusive. On the first day of a month End is tomorrow, since Cost Explorer refuses Start = End.
function periods(now) {
  const [y, m, d] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  const start = ymd(y, m, 1);
  return { current: { start, end: ymd(y, m, Math.max(d, 2)) }, previous: { start: ymd(y, m - 1, 1), end: start } };
}

const notUsable = (r) => r.reason === "access denied" || r.code === "DataUnavailableException";

// ask(aws, period) -> {pages} | {code}. The CLI does not follow the pages of this operation itself.
function ask(aws, { start, end }) {
  const args = ["--time-period", `Start=${start},End=${end}`, "--granularity", "MONTHLY", "--metrics", "BlendedCost", "--group-by", "Type=DIMENSION,Key=SERVICE"];
  const pages = [];
  let token = null;
  do {
    const r = aws.call(OPERATION, token ? [...args, "--next-page-token", token] : args);
    if (!r.ok && notUsable(r)) return { code: r.code };
    if (!r.ok) throw new ScanError(`the Cost Explorer query failed (${r.code})`);
    pages.push(r.data);
    token = r.data.NextPageToken;
  } while (token && pages.length < MAX_PAGES);
  if (token) throw new ScanError("Cost Explorer returned too many pages");
  return { pages };
}

function amounts(pages) {
  const sums = new Map();
  for (const group of pages.flatMap((p) => p.ResultsByTime || []).flatMap((t) => t.Groups || [])) {
    const amount = Number(group.Metrics?.BlendedCost?.Amount) || 0;
    sums.set(group.Keys[0], (sums.get(group.Keys[0]) || 0) + amount);
  }
  return sums;
}

function trendOf(now, before) {
  if (Math.abs(now - before) <= Math.abs(before) * FLAT) return "flat";
  return now > before ? "up" : "down";
}

function scan(aws, { now }) {
  const range = periods(now);
  const answers = {};
  for (const name of ["current", "previous"]) {
    const r = ask(aws, range[name]);
    if (r.code) return { skipped: `Cost Explorer is not usable (ce:GetCostAndUsage: ${r.code})` };
    answers[name] = { ...range[name], pages: r.pages };
  }
  const before = amounts(answers.previous.pages);
  const top = [...amounts(answers.current.pages)].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([name, amount]) => ({ name: safe(name), trend: trendOf(amount, before.get(name) || 0) }));
  const none = "No charges this month.";
  return {
    data: answers,
    screen: top.length ? top.map((s, i) => `${i + 1}. ${s.name}`) : [none],
    summary: [
      "# AWS cost", "", `Scanned: ${now.toISOString()}`,
      `This month so far: ${range.current.start} to ${range.current.end} (UTC, end excluded), compared with the whole previous month.`, "",
      ...(top.length ? table(["rank", "service", "trend"], top.map((s, i) => [i + 1, s.name, s.trend])) : [none]),
    ],
  };
}

module.exports = { scan };

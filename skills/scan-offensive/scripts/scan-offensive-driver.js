#!/usr/bin/env node
"use strict";
// /scan-offensive as printed directives (#3331). The driver runs the read-only scan and restores the texts;
// every redaction is printed, after its approval. The texts go to files, never to the screen.
//   start [--input <json list: the user's arguments>]
//   confirm --input <json list: the ids the user approved>
//   applied --result ok|stale|failed
//   reconfirm --result yes|no

const fs = require("node:fs");
const { controlPath } = require("../../../hooks/workflow-state/state-io/control-dir");
const F = require("../../../bin/lib/skill-driver/frame");

const { need, stop, blocked, step, line, isObject } = F;
const SCAN = "skills/scan-offensive/scripts/scan-repo.sh";
const SCHEMA = "scan-offensive/skill-manifest/v1";
const ASK_ID = "scan-offensive.redaction-confirm";
const BATCH = 100;
const SCAN_TIMEOUT_MS = 570000;
const OWN_FLAGS = ["--apply", "--confirm-ids", "--canary-skip", "--manifest-path", "--manifest-out"];
const ENVELOPE = /^<item [^\n]*>\n<content>\n([\s\S]*)\n<\/content>\n<\/item>$/;

function store(c, name, text) {
  try {
    const file = controlPath(c.sid, `scan-offensive-${name}`, { forWrite: true });
    if (text === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, text);
    return file.replace(/\\/g, "/");
  } catch (e) {
    return blocked(`${name} of this scan cannot be stored: ${e.message}`);
  }
}

function readList(c, what) {
  const list = F.parseInput(c.input, "the --input file");
  need(Array.isArray(list) && list.every((v) => typeof v === "string"), `the --input file must hold a JSON list of ${what}`);
  return list;
}

// The reverse of formatEnvelope in bin/scan-offensive; &amp; comes last.
function restore(envelope) {
  const m = ENVELOPE.exec(envelope);
  return m && m[1].replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
}

// The reasons name a line number only, since a record holds the scanned text.
function parseManifest(text) {
  const records = F.linesOf(text).map((l, i) => {
    try {
      return JSON.parse(l);
    } catch {
      return stop(`line ${i + 1} of the manifest is not JSON`);
    }
  });
  const [head, ...rest] = records;
  if (!isObject(head) || head.type !== "preamble" || head.schema !== SCHEMA) stop(`the manifest does not begin with a ${SCHEMA} preamble`);
  const repo = isObject(head.scan) ? head.scan.repo : "";
  if (!/^[\w.][\w.-]*\/[\w.-]+$/.test(repo || "")) stop("the manifest names no repository");
  const items = new Map(rest.map((r, i) => {
    const content = isObject(r) && r.type === "item" && typeof r.envelope === "string" ? restore(r.envelope) : null;
    if (content === null || !isObject(r.source) || !/^[\w][\w:.-]*$/.test(r.id || "")) stop(`line ${i + 2} of the manifest is not a scanned item`);
    return [r.id, { id: r.id, url: F.oneLine(r.source.url), keyword_verdict: r.keyword_verdict, text: content }];
  }));
  return { repo, items: [...items.values()] };
}

// scan(c, args): state.items is {<id>: <url>}; a scan that fails leaves no approval and no manifest behind.
function scan(c, args) {
  c.save({ at: "start" });
  const manifest = store(c, "manifest.jsonl", null);
  const r = c.cli(SCAN, [...args, "--manifest-out", manifest], { timeout: SCAN_TIMEOUT_MS });
  if (r.code !== 0) stop(`not scanned: ${F.whyOf(SCAN, r)}`);
  if (!fs.existsSync(manifest)) stop(`nothing was scanned: ${F.oneLine(r.err || r.out) || "no manifest was written"}`);
  const { repo, items } = parseManifest(fs.readFileSync(manifest, "utf8"));
  if (items.length === 0) return c.answer("done", [step("Report that the scanned range holds no text.")]);
  const files = [];
  for (let i = 0; i < items.length; i += BATCH) {
    files.push(line("ITEMS_FILE", store(c, `items-${files.length + 1}.json`, JSON.stringify(items.slice(i, i + BATCH), null, 1))));
  }
  c.save({ at: "confirm", args, repo, manifest, items: Object.fromEntries(items.map((x) => [x.id, x.url])) });
  return c.answer("judge", [files,
    step("Read every ITEMS_FILE, a JSON list of {id, url, keyword_verdict, text}, and judge each text by the rubric of the skill."),
    step("Show the user the id, verdict, reason and url of each item that is not clean, without repeating the offensive words. When there is none, report that and end here."),
    step(`Ask with AskUserQuestion, metadata.source=${ASK_ID}, which ids to redact.`),
    c.then("confirm", "--input <file>", "Write the approved ids to a file as a JSON list of strings, [] for none, then run"),
  ]);
}

function start(c) {
  const args = c.input === undefined ? [] : readList(c, "the user's arguments");
  const own = args.find((a) => OWN_FLAGS.includes(a));
  need(!own, `${own} is not for the user; a redaction comes only after the scan and its approval`);
  return scan(c, args);
}

function stateAt(c, at) {
  const s = c.load();
  need(s.at === at && isObject(s.items), `this scan is not waiting for --at ${at}; begin again at start`);
  return s;
}

function redact(c, s, { ids, rest, flags = {} }) {
  c.save({ ...s, at: "applied", ids, rest });
  return c.answer("run", [
    F.cont(F.tool(SCAN, s.repo, { "--apply": true, "--manifest-path": s.manifest, "--confirm-ids": ids.join(","), ...flags })),
    step("Report every \"redaction skipped\" line verbatim; the user does that one by hand."),
    c.then("applied", "--result <ok on exit 0 | stale on exit 5 | failed on any other>"),
  ]);
}

function confirm(c) {
  const s = stateAt(c, "confirm");
  const ids = readList(c, "the approved ids");
  need(ids.every((id) => Object.hasOwn(s.items, id)), "an approved id is not in this scan");
  need(new Set(ids).size === ids.length, "an id was given twice");
  if (ids.length === 0) {
    c.save({ at: "start" });
    return c.answer("done", [step("Report that nothing was redacted.")]);
  }
  // The first id goes alone, so that the user sees one result before the rest.
  return redact(c, s, { ids: ids.slice(0, 1), rest: ids.slice(1) });
}

function applied(c) {
  const s = stateAt(c, "applied");
  if (c.result === "stale") return scan(c, s.args);
  if (c.result === "failed" || s.rest.length === 0) c.save({ at: "start" });
  if (c.result === "failed") return stop("the redaction failed; nothing more is redacted");
  if (s.rest.length === 0) return c.answer("done", [step("Report the redacted ids.")]);
  c.save({ ...s, at: "reconfirm" });
  return c.ask(ASK_ID, {
    question: `The first redaction ran: ${s.items[s.ids[0]]} . Redact the other ${s.rest.length} approved items too?`,
    options: ["Redact the rest", "Stop here"],
  }, [c.then("reconfirm", "--result <yes|no>")]);
}

function reconfirm(c) {
  const s = stateAt(c, "reconfirm");
  if (c.result === "yes") return redact(c, s, { ids: s.rest, rest: [], flags: { "--canary-skip": true } });
  c.save({ at: "start" });
  return stop("the user declined; the remaining items are not redacted");
}

F.runDriver({
  name: "scan-offensive",
  file: "skills/scan-offensive/scripts/scan-offensive-driver.js",
  points: {
    start: { input: "text?", run: start },
    confirm: { input: "text", run: confirm },
    applied: { results: ["ok", "stale", "failed"], run: applied },
    reconfirm: { results: ["yes", "no"], run: reconfirm },
  },
}, process.argv.slice(2));

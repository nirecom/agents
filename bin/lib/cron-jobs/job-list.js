"use strict";
// What the cron jobs runner may start (#3383): the job list, and its jobs as targets of hooks/lib/cron-jobs/schedule.js.
// A job list is [{name, command: [bin, ...args], cadence, key}] or {jobs: [...]}. The KPI job stands for one target per
// KPI of the shipped set; every other job is one target.

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_JOBS = path.join(__dirname, "jobs.json");
const KPI_JOB = "qcd-kpi";
const CADENCES = ["every-slot", "daily", "weekly"];

// loadJobs(file) -> [job]; throws on anything that is not a list of named jobs of a known cadence.
function loadJobs(file) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const jobs = Array.isArray(raw) ? raw : raw && raw.jobs;
  if (!Array.isArray(jobs)) throw new Error("a job list must be an array or {jobs: [...]}");
  const seen = new Set();
  for (const job of jobs) {
    if (!job || typeof job.name !== "string" || job.name === "") throw new Error("a job has no name");
    if (seen.has(job.name)) throw new Error(`the job ${job.name} is listed twice`);
    if (!CADENCES.includes(job.cadence)) throw new Error(`the job ${job.name} has an unknown cadence: ${job.cadence}`);
    seen.add(job.name);
  }
  return jobs;
}

// kpiTargets(kpis|undefined) -> the targets of the KPI job; throws when the shipped sets are invalid.
function kpiTargets(kpis) {
  const { loadChecked, scheduleTargets } = require("../qcd-kpi/measure");
  if (kpis) return scheduleTargets({ kpis });
  const { set, errors } = loadChecked();
  if (errors) throw new Error(`the KPI set is invalid: ${errors.join("; ")}`);
  return scheduleTargets(set);
}

// loadWork({jobsPath, kpis}) -> {jobs, targets: [{job, id, cadence, key}], errors}. An unusable KPI set costs only the KPI job.
function loadWork({ jobsPath = DEFAULT_JOBS, kpis }) {
  let jobs;
  try {
    jobs = loadJobs(jobsPath);
  } catch (e) {
    return { jobs: [], targets: [], errors: [`cannot read the job list ${jobsPath}: ${e.message}`] };
  }
  const targets = [];
  const errors = [];
  for (const { name, cadence, key } of jobs) {
    try {
      const own = name === KPI_JOB ? kpiTargets(kpis) : [{ job: name, id: name, cadence }];
      targets.push(...own.map((t) => ({ ...t, key })));
    } catch (e) {
      errors.push(`${name} is not started: ${e.message}`);
    }
  }
  return { jobs, targets, errors };
}

module.exports = { KPI_JOB, loadWork };

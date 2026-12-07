"use strict";
// The typed slash commands the PM writer acts on (#2941). A leaf, so the title hook can still tell a PM
// command apart when the writer itself fails to load or throws (#2942 fail-safe).
// PM_STATE_SKILLS (#3056) are the PM skills that change PM state: the model's Skill call is refused for them
// (each SKILL.md sets disable-model-invocation, and hooks/deny-llm-pm-command.js denies the call); after the
// writer has recorded one, the model follows the procedure by reading skillMdPath(name).

const path = require("path");

const PM_STATE_SKILLS = Object.freeze(["pm-init", "pm-add", "pm-remove", "pm-rename", "pm-promote", "pm-demote"]);
const NAMES = Object.freeze(PM_STATE_SKILLS.concat(["resume-session", "wf-init", "workflow-init"]));

// skillMdPath(name) -> the absolute path of skills/<name>/SKILL.md in this checkout, with forward slashes.
const skillMdPath = (name) => path.join(__dirname, "..", "..", "skills", name, "SKILL.md").replace(/\\/g, "/");

module.exports = { NAMES, PM_STATE_SKILLS, skillMdPath };

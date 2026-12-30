"use strict";
// The typed slash commands the PM writer acts on (#2941). A leaf, so the title hook can still tell a PM
// command apart when the writer itself fails to load or throws (#2942 fail-safe).
// PM_STATE_SKILLS (#3056) are the PM skills that change PM state: the model's Skill call is refused for them
// (each SKILL.md sets disable-model-invocation, and hooks/deny-llm-pm-command.js denies the call); after the
// writer has recorded one, the model follows the procedure by reading skillMdPath(name).
// USER_ONLY_SPAWN_SKILLS (#3380) start a session and change no PM state, so they are refused to the model too but
// stay out of NAMES. Every skills/pm-* is in exactly one of the two lists.

const path = require("path");

const PM_STATE_SKILLS = Object.freeze(["pm-init", "pm-add", "pm-remove", "pm-rename", "pm-promote", "pm-demote"]);
const USER_ONLY_SPAWN_SKILLS = Object.freeze(["pm-spawn"]);
const NAMES = Object.freeze(PM_STATE_SKILLS.concat(["resume-session", "wf-init", "workflow-init"]));

// skillMdPath(name) -> the absolute path of skills/<name>/SKILL.md in this checkout, with forward slashes.
const skillMdPath = (name) => path.join(__dirname, "..", "..", "skills", name, "SKILL.md").replace(/\\/g, "/");

module.exports = { NAMES, PM_STATE_SKILLS, USER_ONLY_SPAWN_SKILLS, skillMdPath };

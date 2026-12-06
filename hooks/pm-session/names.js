"use strict";
// The typed slash commands the PM writer acts on (#2941). A leaf, so the title hook can still tell a PM
// command apart when the writer itself fails to load or throws (#2942 fail-safe).
// PM_STATE_SKILLS (#3056) are the PM skills that change PM state: only the user types them, so
// hooks/deny-llm-pm-command.js denies them on the Skill tool and each SKILL.md sets disable-model-invocation.

const PM_STATE_SKILLS = Object.freeze(["pm-init", "pm-add", "pm-remove", "pm-rename", "pm-promote", "pm-demote"]);
const NAMES = Object.freeze(PM_STATE_SKILLS.concat(["resume-session", "wf-init", "workflow-init"]));

module.exports = { NAMES, PM_STATE_SKILLS };

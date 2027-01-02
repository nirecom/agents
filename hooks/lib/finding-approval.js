"use strict";
// hooks/lib/finding-approval.js — the filing-approval record (#2019, #3329), re-exported.
// Contract: docs/architecture/claude-code/filing-approval.md.

const keys = require("./finding-approval/keys");
const store = require("./finding-approval/store");
const issued = require("./finding-approval/issued");
const unreviewed = require("./finding-approval/unreviewed");

module.exports = {
  FINDING_APPROVAL_MARKER_KIND: store.FINDING_APPROVAL_MARKER_KIND,
  APPROVAL_DIALOG_IDS: keys.APPROVAL_DIALOG_IDS,
  BUNDLE_MAX_KEYS: keys.BUNDLE_MAX_KEYS,
  APPROVAL_LABEL_MAX_CHARS: keys.APPROVAL_LABEL_MAX_CHARS,
  KEY_RE: keys.KEY_RE,
  findingKey: keys.findingKey,
  titleKey: keys.titleKey,
  approvalPathFor: store.approvalPathFor,
  readUsable: store.readUsable,
  consumeRecord: store.consumeRecord,
  hasUnreviewedApproval: unreviewed.hasUnreviewedApproval,
  normalizeText: issued.normalizeText,
  appendIssued: issued.appendIssued,
  readIssued: issued.readIssued,
};

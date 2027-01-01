"use strict";
// bin/worker-dispatch/array-limits.js — the limits of one payload array: field.maxItems and
// field.maxCommandLineChars of hooks/lib/worker-dispatch-registry.js. The dispatcher refuses a list by them
// (capability.js), and the run-tests driver splits one by them (#3331).

const DEFAULT_ITEMS_MAX = 256;

const itemsMax = (field) => (typeof field.maxItems === "number" ? field.maxItems : DEFAULT_ITEMS_MAX);
const hasBudget = (field) => typeof field.maxCommandLineChars === "number";

// Upper bound per element incl. its separator: libuv's quote_cmd_arg at worst doubles and wraps it.
const elementCost = (text) => (/[ \t"]/.test(text) ? 2 * text.length + 3 : text.length + 1);

// limitError(list, field) -> why one dispatch cannot hold the list, or null.
function limitError(list, field) {
  if (list.length > itemsMax(field)) return `exceeds the ${itemsMax(field)} item limit`;
  if (hasBudget(field) && list.reduce((sum, s) => sum + elementCost(s), 0) > field.maxCommandLineChars) {
    return `exceeds the ${field.maxCommandLineChars} character command-line budget`;
  }
  return null;
}

// splitByLimits(list, field) -> {groups}: the list in order, each group as long as the limits allow;
// or {tooLong: element} when one element alone is over them.
function splitByLimits(list, field) {
  const groups = [];
  let cost = 0;
  for (const item of list) {
    if (limitError([item], field) !== null) return { tooLong: item };
    const own = hasBudget(field) ? elementCost(item) : 0;
    const last = groups.at(-1);
    if (last === undefined || last.length >= itemsMax(field) || (hasBudget(field) && cost + own > field.maxCommandLineChars)) {
      groups.push([item]);
      cost = own;
    } else {
      last.push(item);
      cost += own;
    }
  }
  return { groups };
}

module.exports = { elementCost, limitError, splitByLimits };

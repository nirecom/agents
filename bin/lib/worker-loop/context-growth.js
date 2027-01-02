"use strict";
// Where the context of an instance grows from, in tokens. An approximation: a transcript has no token count per
// source, so what the worker did not write itself is split by the characters of the items between two calls.
// A call is { context, output, thinking, visible, items, compacted }: output is the largest output_tokens of its
// records, items the characters that came after it, compacted whether a compaction came before the next call.

const SOURCES = ["read", "bash", "tool", "output", "thinking", "injected"];
const MIN_VISIBLE_CHARS = 200;

const newItems = () => ({ read: 0, bash: 0, tool: 0, injected: 0 });

// Characters per token over the calls that show all of their output; null without such a call.
function charsPerToken(calls) {
  const plain = calls.filter((c) => !c.thinking && c.visible > MIN_VISIBLE_CHARS && c.output > 0);
  const sum = (key) => plain.reduce((acc, c) => acc + c[key], 0);
  return plain.length > 0 ? sum("visible") / sum("output") : null;
}

function growthOf(calls, ratio) {
  const growth = Object.fromEntries(SOURCES.map((source) => [source, 0]));
  for (let i = 1; i < calls.length; i++) {
    const before = calls[i - 1];
    const added = calls[i].context - before.context;
    if (before.compacted || added <= 0) continue;
    const written = Math.min(added, before.output);
    const visible = before.thinking && ratio !== null ? Math.min(written, before.visible / ratio) : written;
    growth.output += visible;
    growth.thinking += written - visible;
    const chars = Object.values(before.items).reduce((a, b) => a + b, 0);
    if (chars === 0) continue;
    for (const [source, n] of Object.entries(before.items)) growth[source] += ((added - written) * n) / chars;
  }
  return growth;
}

module.exports = { SOURCES, newItems, charsPerToken, growthOf };

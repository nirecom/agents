// Tests: skills/review-tests/SKILL.md, rules/shell-commands.md
// Parses the `claude -p --output-format stream-json` events (argv[2], one JSON per line) and
// prints the ordered index of the first Read of rules/shell-commands.md and the first Bash
// tool_use, among the assistant's tool_use blocks only. -1 means "not seen".
const fs = require('fs');

const seq = [];
for (const line of fs.readFileSync(process.argv[2], 'utf8').split('\n')) {
    let event;
    try { event = JSON.parse(line); } catch (e) { continue; }
    if (!event || event.type !== 'assistant' || !event.message) continue;
    for (const c of event.message.content || []) {
        if (c.type === 'tool_use') seq.push(c);
    }
}

let readIdx = -1;
let bashIdx = -1;
seq.forEach((t, i) => {
    const p = t.input && (t.input.file_path || t.input.path);
    const normalized = typeof p === 'string' ? p.replace(/\\/g, '/') : '';
    if (readIdx === -1 && t.name === 'Read' && normalized.endsWith('rules/shell-commands.md')) {
        readIdx = i;
    }
    if (bashIdx === -1 && t.name === 'Bash') {
        bashIdx = i;
    }
});

console.log('READ_IDX=' + readIdx + ' BASH_IDX=' + bashIdx + ' TOTAL=' + seq.length);

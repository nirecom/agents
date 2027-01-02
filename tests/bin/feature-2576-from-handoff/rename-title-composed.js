"use strict";
// #3326 reopen: `--from` reads whose the session-upstream's title is from the history of names the hook composed there.
// No case markers.
const { test } = require("node:test");
const W = require("./rename-title-world");

const { upstream, downstream, from, is } = W;
const work = (sfx) => `#9 Old${sfx}`;
// A later name than the title, so only the history tells that the title is the hook's.
const own = (sfx, fields) => Object.assign({ last_emitted: `#10 Newer${sfx}`, emitted_at: 1 }, fields);

function composed() {
  test("a title in the session-upstream's history, set again with isAskedFor true -> false, with this session's sid", () => {
    const u = upstream(work);
    W.putOwn(u.sid, own(u.sfx, { composed: [u.name] }));
    u.rename(u.name, { asked: true });
    const d = downstream();
    is(from(u, d), work(d.sfx), false);
  });
  test("this session's own history and CLI record do not speak for the session-upstream's title -> true", () => {
    const u = upstream(work);
    W.putOwn(u.sid, own(u.sfx));
    u.rename(u.name, { asked: true });
    const d = downstream();
    const names = [u.name, work(d.sfx)];
    W.putOwn(d.sid, { composed: names });
    W.C.plant(W.control(d.sid, "issue-title-composed.json"), JSON.stringify({ names }));
    is(from(u, d), work(d.sfx), true);
  });
}

module.exports = { composed };

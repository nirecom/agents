"use strict";
// The check of a title the LLM gave after the summary note (#3326 decision 13). No case markers.
// A refused title shows in the next prompt: the hook gives its own name again and asks for it with the same-name note.
const assert = require("node:assert");
const { test } = require("node:test");
const { withEnv, OWN } = require("./world");
const { isNote } = require("./note-text");
const { KEY, SHAPED, WORDED, REFUSED, ORDINARY, BAD } = require("./secret-texts");
const S = require("../../../hooks/lib/output-sanitize");

const WF = "/wf-init #12";
const complete = { status: "complete" };
// restored(s, name, prompt, a) — the prompt gives name again with the same-name note, and no record keeps the title.
const restored = (s, name, prompt = "hello", a) => {
  const r = s.ask(prompt, a);
  assert.strictEqual(r.title, name);
  isNote(r, "same");
  for (const rec of [s.own(), s.shared()]) {
    assert.strictEqual(rec.last_emitted, name, JSON.stringify(rec));
    assert.ok(![rec.wait_base, rec.work_user_name].some((v) => String(v).includes(BAD)), JSON.stringify(rec));
  }
  return r;
};
const untouched = (s, prompt = "hello") => { const r = s.ask(prompt); assert.strictEqual(r.title, null); isNote(r, "none"); };

function shapes(W) {
  for (const [label, body] of Object.entries(REFUSED)) {
    test(`${label} in an LLM title: the none name is given again`, () => {
      const s = W.summed(body);
      restored(s, s.none);
    });
  }
  test("a title without a sid is refused as well", () => {
    const s = W.named();
    s.rename(BAD);
    restored(s, s.none);
  });
  for (const [label, text] of Object.entries(SHAPED)) {
    test(`secretHits: ${label} is shaped, on every call`, () => {
      for (let i = 0; i < 3; i += 1) assert.strictEqual(S.secretHits(text).shaped, true);
    });
  }
  for (const [label, [text, value]] of Object.entries(WORDED)) {
    test(`secretHits: ${label} is no shape and its value is listed, on every call`, () => {
      for (let i = 0; i < 3; i += 1) {
        const hits = S.secretHits(text);
        assert.strictEqual(hits.shaped, false);
        assert.ok(hits.values.some((v) => v.replace(/^["']|["']$/g, "") === value), JSON.stringify(hits));
      }
    });
  }
  test("secretHits: a plain text has neither", () => assert.deepStrictEqual(S.secretHits("Fix login"), { shaped: false, values: [] }));
}

function ordinary(W) {
  for (const body of ORDINARY) {
    for (const sid of [true, false]) {
      test(`an ordinary summary is not refused: ${body}${sid ? " sid-…" : ""}`, () => {
        const s = W.named();
        assert.ok(s.own().summary_noted_at, "the summary note's time is not recorded, so the title was not checked at all");
        const title = sid ? body + s.sfx : body;
        s.rename(title);
        untouched(s);
        assert.strictEqual(s.own().last_emitted, title);
        assert.strictEqual(s.ask(WF).title, s.name(12), "the title was not taken for the hook's");
      });
    }
  }
}

function exits(W) {
  const HOW = {
    "a typed /rename": (s, t) => s.typed(t),
    "a rename the user asked for": (s, t) => s.rename(t, { asked: true }),
    "a rename the user asked for after an unasked one": (s, t) => { s.rename(t); s.rename(t, { asked: true }); },
    "a typed /rename after an unasked one": (s, t) => { s.rename(t); s.typed(t); },
  };
  for (const [label, act] of Object.entries(HOW)) {
    for (const body of [BAD, KEY]) {
      test(`${label} is not checked: the user's title stays (${body === BAD ? "word and value" : "shaped"})`, () => {
        const s = W.named();
        assert.ok(s.own().summary_noted_at, "no check is on in this session");
        act(s, body + s.sfx);
        untouched(s);
        untouched(s, WF);
      });
    }
  }
  for (const label of ["a typed /rename", "a rename the user asked for"]) {
    test(`${label} brings the title back after it was refused, and it stays`, () => {
      const s = W.summed(BAD);
      s.title(restored(s, s.none).title);
      HOW[label](s, s.summary);
      untouched(s);
      untouched(s, WF);
    });
  }
}

function exempt(W) {
  test("a run before the summary note is not checked", () => {
    const s = W.session();
    s.ask(W.wrapped("resume-session", ""));
    s.rename(BAD + s.sfx);
    untouched(s);
    assert.strictEqual(s.ask(WF).title, s.name(12), "the title was not taken for the hook's");
  });
  test("a run older than summary_noted_at is not checked; the same run after it is", () => {
    for (const later of [true, false]) {
      const s = W.summed(BAD);
      const own = s.own();
      assert.strictEqual(typeof own.summary_noted_at, "number", JSON.stringify(own));
      if (!later) W.putOwn(s.sid, Object.assign(own, { summary_noted_at: own.summary_noted_at + 3600 * 1000 }));
      if (later) restored(s, s.none); else untouched(s);
    }
  });
  test("the last of two runs of one title decides: asked for first, not asked for last, is checked", () => {
    const s = W.named();
    s.rename(BAD + s.sfx, { asked: true });
    s.rename(BAD + s.sfx);
    restored(s, s.none);
  });
  test("a title equal to the last name is exempt only when the hook made that name, not when it took the name in", () => {
    for (const adopted of [true, false]) {
      const s = W.named();
      const title = BAD + s.sfx;
      W.putShared(s.sid, Object.assign(s.shared(), { last_emitted: title }));
      const own = Object.assign(s.own(), { last_emitted: title });
      assert.strictEqual(typeof own.summary_noted_at, "number", JSON.stringify(own));
      W.putOwn(s.sid, adopted ? Object.assign(own, { adopted }) : own);
      s.rename(title);
      if (adopted) restored(s, s.none); else untouched(s);
    }
  });
  test("a session without its own record is not checked", () => {
    const s = W.session();
    s.rename(BAD + s.sfx);
    untouched(s);
  });
  test("a title equal to a name the hook made is not checked: the work name", () => {
    const s = W.named();
    const { title } = s.shown(WF, { titles: { "#12": BAD } });
    assert.strictEqual(title, s.name(12, BAD));
    s.rename(title);
    untouched(s);
  });
  test("a title equal to a name the hook made is not checked: the none name after another name", () => {
    const s = W.session();
    const input = { __origin: `https://github.com/o/${KEY}.git` };
    const { title } = s.shown("hello", { input });
    assert.strictEqual(title, KEY + s.sfx);
    s.shown(WF);
    s.rename(title);
    assert.strictEqual(s.ask("hello", { input }).title, null);
  });
}

function restores(W) {
  const pmName = (s, name, head = "[PM]") => `${head} ${name}: #5101 Title5101${s.sfx}`;
  // asPm(name) -> a session that got the summary note, then became a PM and shows its PM name.
  const asPm = (name) => {
    const s = W.named();
    s.patchState((st) => { st.pm = W.pmValue({ name }); });
    assert.strictEqual(s.shown("hello").title, pmName(s, name));
    return s;
  };
  const working = () => { const s = W.named(complete); W.F.writeIntent(s.sid, ["- #12"]); return s; };
  test("a work session gets its work name again, though it was the last one noted", () => {
    const s = working();
    s.shown("hello");
    s.rename(BAD + s.sfx);
    restored(s, s.name(12));
  });
  test("a work session whose issue title cannot be read gets the none name", () => {
    const s = working();
    s.rename(BAD + s.sfx);
    restored(s, s.none, "hello", { titles: { "#12": null } });
  });
  test("a PM session gets its PM name again", () => {
    const s = asPm("PM-chk");
    s.rename(BAD + s.sfx);
    restored(s, pmName(s, "PM-chk"));
  });
  test("a retired PM gets its retired name again, though that is given once only", () => {
    const s = asPm("PM-chk2");
    s.patchPm({ archived_at: "2026-11-05T00:00:00.000Z" });
    const { title } = s.shown("hello");
    assert.match(String(title), /^\[PM-retired\] PM-chk2:/);
    s.rename(BAD + s.sfx);
    const r = s.ask("hello");
    assert.strictEqual(r.title, title);
    isNote(r, "same", { other: true });
  });
  test("a refused title with an -obsolete head does not stop the PM name", () => {
    const s = asPm("PM-chk3");
    s.rename(`[PM]-obsolete ${BAD}${s.sfx}`);
    restored(s, pmName(s, "PM-chk3"));
  });
  test("a refused title with a level head gets no retired head", () => {
    const s = W.named();
    s.rename(`[PM] ${BAD}${s.sfx}`);
    restored(s, s.none);
  });
  test("a waiting session gets its decorated name again; the title is in no wait_base, and the clear gives the none name", () => {
    const s = W.named(complete);
    s.wait();
    s.shown("hello");
    s.rename(BAD + s.sfx);
    s.title(restored(s, `-wait #7600 ${s.none}`).title);
    assert.strictEqual(s.shared().wait_base, s.none);
    s.unwait();
    assert.strictEqual(s.ask("hello").title, s.none);
  });
  test("a wait that starts with the refused title in force decorates the none name", () => {
    const s = W.summed(BAD, complete);
    s.wait();
    restored(s, `-wait #7600 ${s.none}`);
  });
  test("a /resume-session prompt restores the name at once", () => {
    const s = W.summed(BAD);
    restored(s, s.none, W.wrapped("resume-session", ""));
  });
  test("a prompt that cannot read the home gives nothing; the next one restores the name", () => {
    const s = W.summed(BAD);
    const r = s.ask("/wf-init o/r#12", { titles: { "o/r#12": "Title12" }, input: W.noOrigin() });
    assert.strictEqual(r.title, null);
    isNote(r, "none");
    restored(s, s.none);
  });
  test("a failed own write does not lose the note: the next prompt still gives name and note", () => {
    const s = W.summed(BAD);
    const f = W.failing(OWN, () => s.ask("hello"));
    assert.ok(f.hits() > 0, "nothing was written");
    isNote(f.r, "none");
    restored(s, s.none);
  });
}

function noteOnce(W) {
  // again(s, n) — n more prompts give the name without the note.
  const again = (s, n) => { for (let i = 0; i < n; i += 1) { const r = s.ask("hello"); assert.strictEqual(r.title, s.none); isNote(r, "none"); } };
  test("the note is not repeated while the LLM leaves the refused title in place", () => {
    const s = W.summed(BAD);
    restored(s, s.none);
    again(s, 3);
  });
  test("the note is not repeated once the restored name is in the transcript, though the LLM never renamed", () => {
    const s = W.summed(BAD);
    s.title(restored(s, s.none).title);
    for (let i = 0; i < 3; i += 1) untouched(s);
  });
  test("another refused run gets the note once more", () => {
    const s = W.summed(BAD);
    restored(s, s.none);
    again(s, 1);
    s.rename(`${KEY}${s.sfx}`);
    restored(s, s.none);
    again(s, 2);
  });
  test("a rename to the name asked for ends it: no name and no note", () => {
    const s = W.summed(BAD);
    restored(s, s.none);
    s.rename(s.none);
    untouched(s);
    untouched(s);
  });
  test("a session that cannot rename gets the name only and no rejected_at; the note comes once it can", () => {
    const s = W.summed(BAD);
    withEnv({ CLAUDE_CODE_SESSION_ATTENDED: "0" }, () => again(s, 2));
    assert.ok(!("rejected_at" in s.own()), JSON.stringify(s.own()));
    restored(s, s.none);
    assert.strictEqual(typeof s.own().rejected_at, "number");
    again(s, 1);
  });
}

module.exports = { shapes, ordinary, exits, exempt, restores, noteOnce };

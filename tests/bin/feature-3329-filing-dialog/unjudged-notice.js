"use strict";
// What the --text-unjudged question must say, for tests/bin/feature-3329-filing-dialog.js.
// unjudged: the text could not be judged. goesOn: one sentence says that answering with an option is
// what makes it go on. asksMore: the user is asked to write something as well; "the text you wrote",
// 入力した文章 and "you need not write anything" are not requests.
// lang-check: ignore -- the Japanese patterns match the user-facing Japanese dialog notice.

const EN_GO = "(continue|proceed|goes? (on|ahead)|moves? on|enough|sufficient|files?|filed)";
const EN_PICK = "(choos(e|ing)|pick(ing)?|select(ing)?|click(ing)?|answer(ing)?( with)?)\\b[^.]*\\b(options?|one (of|below))";

const NOTICE = {
  japanese: {
    unjudged: /(判定|判断|解釈)[^。]{0,10}でき(ず|な|ませ)|読み取れ(ず|な|ませ)/,
    goesOn: /(選(べば|ぶと|ぶだけで|択すれば|択すると|択するだけで)|選択肢(を|で|から|だけで)[^。]{0,14}(ば|と|だけで|だけでも))[^。]{0,30}(進|続|再開|起票(でき|し|され))/,
    asksMore: /(入力|記入|記載|書い|書き|書け|説明|補足)[^。]{0,6}(ください|下さい|お願い|すれば|ば|必要(が|で))|(文章|言葉)で[^。]{0,8}(ください|下さい|お願い)/,
  },
  english: {
    unjudged: /(\b(not|cannot|unable)\b|n't\b)[^.]*\b(judged?|determined?|interpret(ed)?)\b/i,
    goesOn: new RegExp(`\\b${EN_PICK}\\b[^.]*\\b${EN_GO}\\b|\\bto (continue|proceed|go on|file)\\b[^.]*\\b${EN_PICK}\\b|\\boptions? (is|alone is) (enough|sufficient)\\b`, "i"),
    asksMore: /(?<!\b(not|no need)\b[^.]*|n't\b[^.]*)((^|[.,;:]\s*|\b(and|then|also|please|must|should|to)\s+)(type|write|enter|explain|describe|provide|give|add)\b|\b(answer|reply|respond)\b[^.]*\b(in|with) (your own |plain )?(words|text)\b)/i,
  },
};

module.exports = { NOTICE };

'use strict';
// The lines that reach `lines` pass the same screen as `details` (lib/values.js):
// a value that doesn't read as words, a number or a name is withheld there too,
// so a fixture token a test compared doesn't reach the model through a verdict,
// a Rust panic's left:/right:, or the failing step's tail. Readable lines are
// unchanged. Every value here is made at run time: random letters and digits,
// no known secret's shape, never a literal in this file.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const {extractErrors, RULES} = require('../lib/patterns');
const {WITHHELD, LINE_WITHHELD} = require('../lib/values');

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
// (26 characters, letters and digits mixed, drawn at random each run)
const value = () => {
  for (;;) {
    const v = [...crypto.randomBytes(26)].map((b) => ALNUM[b % ALNUM.length]).join('');
    if (/[0-9]/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v)) return v;
  }
};
const run = (lines) => extractErrors([{name: 'test', lines}], 40, null);
const textOf = (out, re) => out.lines.find((l) => re.test(l.text));

test('a Rust panic\'s left: and right: values are withheld in lines', () => {
  const v = value();
  const w = value();
  const out = run([
    'running 1 test',
    "thread 'tests::reads_value' panicked at src/lib.rs:10:5:",
    'assertion `left == right` failed',
    `  left: "${v}"`,
    ` right: "${w}"`,
    'test tests::reads_value ... FAILED',
    'error: test failed, to rerun pass --lib'
  ]);
  const all = out.lines.map((l) => l.text).join('\n');
  assert.ok(!all.includes(v) && !all.includes(w), all);
  assert.match(textOf(out, /left:/).text, new RegExp(`left: "${WITHHELD}"`));
  assert.match(textOf(out, /right:/).text, new RegExp(`right: "${WITHHELD}"`));
});

test('a Node assertion verdict carrying the compared value has it withheld in lines', () => {
  const v = value();
  const out = run([
    '# Subtest: reads the token',
    `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: + actual - expected + '${v}' - 'ok'`,
    '    at TestContext.<anonymous> (/repo/test/a.test.js:5:10)',
    'not ok 1 - reads the token'
  ]);
  const verdict = textOf(out, /AssertionError/);
  assert.ok(verdict != null, JSON.stringify(out.lines));
  assert.ok(!verdict.text.includes(v), verdict.text);
  assert.ok(verdict.text.includes(WITHHELD), verdict.text);
});

test('a value in the failing step\'s tail is withheld in lines', () => {
  const v = value();
  const out = run([
    'npm ERR! code ELIFECYCLE',
    `Error: request rejected for session ${v}`,
    'npm ERR! Test failed.  See above for more details.'
  ]);
  const all = out.lines.map((l) => l.text).join('\n');
  assert.ok(out.lines.length > 0, 'the tail is kept');
  assert.ok(!all.includes(v), all);
});

test('readable lines are unchanged: words, paths with line numbers, a test name, a plain number', () => {
  const lines = [
    "thread 'tests::reads_value' panicked at src/lib.rs:10:5:",
    'assertion `left == right` failed',
    '  left: 3',
    ' right: 4',
    'test tests::reads_value ... FAILED',
    'error: test failed, to rerun pass --lib'
  ];
  const out = run(['running 1 test', ...lines]);
  const kept = out.lines.map((l) => l.text);
  for (const t of kept) assert.ok(lines.includes(t), `changed: ${t}`);
  assert.ok(!kept.some((t) => t.includes(WITHHELD) || t === LINE_WITHHELD), kept.join('\n'));
});

// (the failure signature is made from these lines: a cache keyed on the rules
// is rebuilt)
test('the rules name this version: 10', () => {
  assert.strictEqual(RULES, 10);
  assert.strictEqual(run(['Error: boom']).rules, 10);
});

// (business's choice, 11-28, for lines and details alike: words in any script
// read as words, symbols are kept, and a token mixing letters and digits in a
// script other than ASCII is withheld)
const {screenLine} = require('../lib/values');
// (inside a seededTest below, from its seed)
let draw = null;
const pick = (alphabet, n) => (draw != null ? Array.from({length: n}, () => alphabet[draw(alphabet.length)])
  : [...crypto.randomBytes(n)].map((b) => alphabet[b % alphabet.length])).join('');
const CYRILLIC = '\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u0439\u043a\u043b\u043c\u043d\u043e\u043f\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u0449\u044d\u044e\u044f\u0410\u0411\u0412\u0413\u0414\u0415\u0416\u0417\u0418\u041a\u041b\u041c\u041d\u041e\u041f\u0420\u0421\u0422\u0423\u0424\u0425\u0426\u0427\u0428\u042d\u042e\u042f';

test('a run of one script\'s letters reads as words: Cyrillic, Chinese, Japanese (kana and kanji together)', () => {
  for (const words of ['\u041e\u0448\u0438\u0431\u043a\u0430 \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f \u043a \u0431\u0430\u0437\u0435', '\u6d4b\u8bd5\u5931\u8d25', '\u30c6\u30b9\u30c8\u304c\u5931\u6557\u3057\u307e\u3057\u305f', '\u0394\u03bf\u03ba\u03b9\u03bc\u03ae \u03b1\u03c0\u03ad\u03c4\u03c5\u03c7\u03b5']) {
    assert.strictEqual(screenLine(`Error: ${words}`), `Error: ${words}`, words);
  }
  const out = run(['Error: \u041e\u0448\u0438\u0431\u043a\u0430 \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f \u043a \u0431\u0430\u0437\u0435']);
  assert.ok(out.lines.some((l) => l.text === 'Error: \u041e\u0448\u0438\u0431\u043a\u0430 \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f \u043a \u0431\u0430\u0437\u0435'), JSON.stringify(out.lines));
});

test('a symbol-only token reads: a test runner\'s marks', () => {
  for (const mark of ['\u25cf', '\u2715', '\u2713', '\u00d7', '\u2192']) assert.strictEqual(screenLine(`  ${mark} adds two numbers`), `  ${mark} adds two numbers`, mark);
});

test('a token mixing letters and digits in a script other than ASCII is withheld', () => {
  // (made at run time: Cyrillic letters and digits, interleaved)
  const t = [...pick(CYRILLIC, 8)].map((c, i) => c + String(i % 10)).join('');
  const shown = screenLine(`Error: session ${t} rejected`);
  assert.ok(!shown.includes(t), shown);
  assert.ok(shown.includes(WITHHELD), shown);
});

// (a path segment that looks generated used to be withheld alone, and the
// screen stopped there, so what another segment held passed unjudged: here,
// letters of two scripts in one run, in a token too short for the screen of
// long runs to see)
test('in a path, a segment that looks generated does not stop the screen of the other segments', () => {
  // (two runs of three consonants, no word of code, and a Cyrillic letter
  // with a Greek one, made at run time)
  const CONSONANTS = 'bcdfghjklmnpqrstvwxz';
  // (never one the screen reads as a word of code: its own list)
  const {NO_VOWEL} = require('../lib/values');
  const three = () => { for (;;) { const t = pick(CONSONANTS, 3); if (!NO_VOWEL.has(t)) return t; } };
  const seg = `${three()}-${three()}`;
  const mixed = pick(CYRILLIC, 1) + pick('\u03b1\u03b2\u03b3\u03b4\u03b5\u03b6\u03b7\u03b8', 1);
  const shown = screenLine(`x: ${seg}/${mixed}`);
  assert.ok(!shown.includes(seg), shown);
  assert.ok(!shown.includes(mixed), `the other segment withheld too: ${shown}`);
});

// (the medium on the draft) a kept line is judged with the lines next to it
// in the log, never with one far away: a readable line beside 47 lines left
// out is not withheld for a value before them
test('kept lines far apart in the log are screened apart', () => {
  const v = value();
  const lines = ['FAIL src/a.md:12', `  ${v}`, ...Array.from({length: 47}, (_, i) => `progress ${i}`), '  pqrs', ...Array.from({length: 14}, (_, i) => `more ${i}`)];
  const out = run(lines);
  const far = out.lines.find((l) => l.index === 49);
  assert.ok(far != null, JSON.stringify(out.lines.map((l) => [l.index, l.text])));
  assert.strictEqual(far.text, '  pqrs', JSON.stringify(out.lines.map((l) => [l.index, l.text])));
  assert.ok(!out.lines.some((l) => l.text.includes(v)));
});

test('punctuation outside ASCII does not break a word\'s reading: a Japanese sentence\'s full stop, guillemets, corner brackets', () => {
  for (const t of ['Error: \u30c6\u30b9\u30c8\u304c\u5931\u6557\u3057\u307e\u3057\u305f\u3002',
    'Error: \u00ab\u041e\u0448\u0438\u0431\u043a\u0430\u00bb',
    '\u300c\u30c6\u30b9\u30c8\u300d failed']) {
    assert.strictEqual(screenLine(t), t, t);
  }
});

test('a path under a home folder in another script keeps its readable parts: the letters-with-digits rule is a segment\'s', () => {
  const t = 'at /home/\u0438\u0432\u0430\u043d/proj/test1.js:5';
  assert.strictEqual(screenLine(t), t);
});


// (a test written with seededTest draws its values -- from(), fromSet(), pick()
// and draw() -- from a seed, so a run can be repeated: the seed is fixed,
// named in a failure's message, and can be set with CH_PATTERNS_TEST_SEED.
// Each test draws from a stream of its own, made of the seed and its name, so
// a test run alone draws what it draws in the file. A value a screen keeps by
// chance -- one that happens to read as words -- would otherwise fail a run
// now and then)
const SEED = process.env.CH_PATTERNS_TEST_SEED || 'lines-screened-1';
// (draw: (n) -> an integer below n, from the running test's stream; declared
// above pick(), which uses it)
const seededTest = (name, fn) => test(name, () => {
  let count = 0;
  draw = (n) => crypto.createHash('sha256').update(`${SEED}\0${name}\0${count++}`).digest().readUInt32BE(0) % n;
  try {
    fn();
  } catch (e) {
    // (node --test prints the stack, made with the message before this: both)
    if (e != null && typeof(e.message) === 'string') {
      const old = e.message;
      e.message += ` (seed ${SEED})`;
      const at = typeof(e.stack) === 'string' ? e.stack.indexOf(old) : -1;
      if (at >= 0) e.stack = `${e.stack.slice(0, at)}${e.message}${e.stack.slice(at + old.length)}`;
    }
    throw e;
  } finally {
    draw = null;
  }
});

// (business's hardening, 11-28: what reads outside ASCII is bounded, as an
// ASCII run is; every value drawn from its block of code points)
const from = (lo, hi, n) => Array.from({length: n}, () => String.fromCodePoint(lo + draw(hi - lo + 1))).join('');
const withheld = (line, part) => { const s = screenLine(line); return !s.includes(part) && s.includes(WITHHELD); };
const kept = (line) => screenLine(line) === line;

seededTest('(a) Latin letters outside ASCII are folded and judged as ASCII words: a random run is withheld, an accented word reads', () => {
  const ext = from(0x100, 0x17f, 26);
  assert.ok(withheld(`token: ${ext}`, ext), 'Latin Extended-A, random');
  const full = Array.from({length: 26}, () => from(0xff21, 0xff3a, 1) + from(0xff41, 0xff5a, 1)).join('').slice(0, 26);
  const shownFull = screenLine(`token: ${full}`);
  assert.ok(!shownFull.includes(full) && shownFull.includes(WITHHELD), 'fullwidth Latin, random');
  assert.ok(kept('Error: caf\u00e9 not found'));
  assert.ok(kept('Error: \uff34\uff25\uff33\uff34 failed'), 'a fullwidth word reads');
});

seededTest('(b) never read as symbols: Braille, emoji, marks with no letter, private use; a test runner\'s marks still read', () => {
  for (const [what, v] of [['Braille', from(0x2801, 0x28ff, 32)], ['emoji', from(0x1f600, 0x1f64f, 20)],
    ['marks with no letter', from(0x300, 0x36f, 6)], ['private use', from(0xe000, 0xf8ff, 8)]]) {
    const s = screenLine(`dump ${v}`);
    assert.ok(!s.includes(v), `${what}: ${JSON.stringify(s)}`);
  }
  for (const mark of ['\u25cf', '\u2715', '\u2713', '\u00d7', '\u2192', '\u2714', '\u2716']) assert.ok(kept(`  ${mark} adds two numbers`), mark);
});

seededTest('(c) an alphabetic script\'s run reads up to 24 letters; 25 is withheld', () => {
  assert.ok(kept(`Error: ${from(0x430, 0x44f, 24)}`), 'Cyrillic, 24');
  const long = from(0x430, 0x44f, 25);
  assert.ok(withheld(`Error: ${long}`, long), 'Cyrillic, 25');
});

seededTest('(d) a Han, kana or Hangul run reads up to 32 characters; 33 is withheld; each split point splits it', () => {
  assert.ok(kept(`Error: ${from(0x4e00, 0x9fff, 32)}`), 'Han, 32');
  const han = from(0x4e00, 0x9fff, 33);
  assert.ok(withheld(`Error: ${han}`, han), 'Han, 33');
  assert.ok(kept(`Error: ${from(0xac00, 0xd7a3, 32)}`), 'Hangul, 32');
  const hangul = from(0xac00, 0xd7a3, 33);
  assert.ok(withheld(`Error: ${hangul}`, hangul), 'Hangul, 33');
  // (40 in one run is withheld; split anywhere into two of 20, it reads)
  const a = from(0x4e00, 0x9fff, 20);
  const b = from(0x4e00, 0x9fff, 20);
  assert.ok(withheld(`Error: ${a}${b}`, a + b), 'Han, 40 unsplit');
  for (const sep of ['\u3002', '\u3001', '\u300c', '\u300d', '\u30fb', '\uff0c', '\uff1a', '\uff1b', '\uff01', '\uff1f', '\u3000', ' ', '.', '-', ';', '!', '?']) {
    assert.ok(kept(`Error: ${a}${sep}${b}`), `split at U+${sep.codePointAt(0).toString(16)}`);
  }
});

// (the medium on the draft: a re-cut that would split a withheld mark keeps
// the mark whole, cutting the words before it shorter, so the line still says
// a value was withheld)
seededTest('a withheld mark the bound would split is kept whole', () => {
  // (letters and digits alternating, drawn at run time: a stretch the cut is
  // in always reads as a value, so the mark always lands across the bound)
  const v = Array.from({length: 20}, () => pick('abcdefghjkmnpqrstuvwxyz', 1) + pick('23456789', 1)).join('');
  const out = run([`Error: ${'word '.repeat(97)}${v}`]);
  const t = out.lines[0].text;
  assert.ok(t.length <= 500 && t.endsWith(`${WITHHELD}\u2026`) && !t.includes(v), t.slice(-40));
});

// (the second medium on the draft, its probes made tests: every value drawn
// at run time)
const fromSet = (chars, n) => Array.from({length: n}, () => chars[draw(chars.length)]).join('');

seededTest('Latin letters NFKD cannot fold are bounded too; a word with them reads', () => {
  const ipa = from(0x250, 0x2af, 40);
  assert.ok(withheld(`token: ${ipa}`, ipa), 'IPA, random');
  const odd = fromSet(['\u00f8', '\u00df', '\u00e6', '\u0153', '\u00f0', '\u00fe', '\u0142', '\u0111', '\u0127', '\u0131', '\u014b'], 60);
  assert.ok(withheld(`token: ${odd}`, odd), 'unfoldable Latin letters, random');
  const marks = `\u00f8${from(0x300, 0x36f, 20)}`;
  assert.ok(!screenLine(`token: ${marks}`).includes(marks), 'marks piled on a letter');
  for (const w of ['Stra\u00dfe', '\u0141\u00f3d\u017a', 'K\u00f8benhavn']) assert.ok(kept(`Error: ${w} not found`), w);
});

seededTest('a run of symbols reads up to 4 marks; regional indicators never', () => {
  for (const [what, v] of [['box drawing', from(0x2500, 0x257f, 60)], ['hexagrams', from(0x4dc0, 0x4dff, 60)],
    ['math operators', from(0x2200, 0x22ff, 60)], ['regional indicators', from(0x1f1e6, 0x1f1ff, 6)]]) {
    assert.ok(!screenLine(`dump ${v}`).includes(v), what);
  }
  assert.ok(kept('a \u2192\u2192\u2192\u2192 b'), 'four arrows');
  assert.ok(!kept('a \u2192\u2192\u2192\u2192\u2192 b'), 'five');
});

seededTest('accents written decomposed (NFD) read as the composed ones do', () => {
  const t = 'Expected: cafe\u0301 re\u0301sume\u0301';
  assert.strictEqual(screenLine(t), t.normalize('NFC'));
});

seededTest('more scripts read: Tamil, Telugu, a Thai sentence, Arabic with a tatweel, Persian with a ZWNJ, halfwidth katakana with a voiced mark', () => {
  for (const t of ['\u0baa\u0bbf\u0bb4\u0bc8', '\u0c24\u0c2a\u0c4d\u0c2a\u0c41',
    '\u0e01\u0e32\u0e23\u0e17\u0e14\u0e2a\u0e2d\u0e1a\u0e25\u0e49\u0e21\u0e40\u0e2b\u0e25\u0e27',
    '\u062e\u0640\u0637\u0623', '\u0645\u06cc\u200c\u0634\u0648\u062f', '\uff83\uff9e\uff70\uff80']) {
    assert.ok(kept(`Error: ${t}`), JSON.stringify(t));
  }
  // (any other zero-width character still withholds the line)
  assert.strictEqual(screenLine('Error: a\u200bb'), LINE_WITHHELD);
});

seededTest('a test runner\'s text marks read: node --test\'s summary, a warning, a timer', () => {
  for (const m of ['\u2139', '\u26a0', '\u23f1']) assert.ok(kept(`${m} tests 5`), m);
});

seededTest('a duration in microseconds reads, written with either mu', () => {
  for (const t of ['took 12\u00b5s', 'took 12\u03bcs', 'took 3.5\u00b5s']) assert.ok(kept(t), t);
});

seededTest('the bounds count letters: a 12-syllable Hangul word written decomposed reads', () => {
  const word = from(0xac00, 0xd7a3, 12);
  const nfd = `Error: ${word.normalize('NFD')}`;
  assert.strictEqual(screenLine(nfd), nfd.normalize('NFC'));
});

seededTest('a path\'s spans after the fold land on the right characters (a ligature and an astral Latin letter)', () => {
  const CONSONANTS = 'bcdfghjklmnpqrstvwxz';
  const seg = `${pick(CONSONANTS, 3)}-${pick(CONSONANTS, 3)}`;
  const t = `x: /a/\ufb00${seg}/\u{10781}x`;
  const s = screenLine(t);
  // (the marks' own letters taken out first: "th", "hh", "ld" are inside them)
  assert.ok(!s.replace(/<value line withheld>|<withheld>/g, '').includes(seg.slice(-2)), s);
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s), 'no half of a pair');
});

// (business, 11-28: a token's letters outside ASCII are capped in total, so
// pieces joined by punctuation can't lift the per-run bounds; past the cap,
// the rest of the token goes, its readable start kept)
seededTest('the token cap: an alphabet\'s letters up to 32 in a token, past it the rest withheld', () => {
  const a = from(0x430, 0x44f, 16);
  const b = from(0x430, 0x44f, 16);
  assert.ok(kept(`Error: ${a}-${b}`), '32 in a token');
  const c = from(0x430, 0x44f, 20);
  const d = from(0x430, 0x44f, 20);
  const token = `${c}-${d}`;
  assert.strictEqual(screenLine(`Error: ${token}`), `Error: ${token.slice(0, 33)}${WITHHELD}`, 'the 33rd letter on withheld');
});

seededTest('the token cap: Han, kana or Hangul up to 64 in a token, past it the rest withheld', () => {
  const p = from(0x4e00, 0x9fff, 32);
  const q = from(0x4e00, 0x9fff, 32);
  assert.ok(kept(`Error: ${p}\u3002${q}`), '64 in a token');
  const r = [from(0x4e00, 0x9fff, 30), from(0x4e00, 0x9fff, 30), from(0x4e00, 0x9fff, 30)].join('\u3002');
  assert.strictEqual(screenLine(`Error: ${r}`), `Error: ${r.slice(0, 66)}${WITHHELD}`, 'the 65th on withheld');
});

seededTest('short digit groups inside a Han run read, counted toward its 32; longer groups are withheld', () => {
  // (business's examples: "the 3rd test failed", "expected 3, got 2", "line 12")
  for (const t of ['\u7b2c3\u4e2a\u6d4b\u8bd5\u5931\u8d25', '\u671f\u671b3\u4e2a\uff0c\u5b9e\u96452\u4e2a', '\u7b2c12\u884c']) assert.ok(kept(`Error: ${t}`), t);
  assert.ok(kept('Error: \u7b2c123456\u884c'), 'six digits');
  assert.ok(!kept('Error: \u7b2c1234567\u884c'), 'seven');
  const head = from(0x4e00, 0x9fff, 20);
  assert.ok(kept(`Error: ${head}12345\u884c`), '26 with its digits');
  const longer = from(0x4e00, 0x9fff, 28);
  assert.ok(!kept(`Error: ${longer}12345\u884c`), '34 with its digits');
});

// (the third medium on the draft, its probes made tests: every value drawn at
// run time)
seededTest('a microsecond duration reads only with a plain number: a long digit run before it is withheld', () => {
  const long = Array.from({length: 30}, () => draw(10)).join('');
  assert.ok(!kept(`took ${long}\u00b5s`), 'micro');
  assert.ok(!kept(`took ${long}\u03bcs`), 'mu');
});

seededTest('symbols are capped per token too: short runs repeated within one token are withheld past 4', () => {
  const MARKS = ['\u2190', '\u2191', '\u2192', '\u2193', '\u2022', '\u25c6', '\u25c7', '\u25a0', '\u25a1'];
  const token = Array.from({length: 10}, () => fromSet(MARKS, 4)).join('.');
  assert.ok(!kept(`x ${token}`), JSON.stringify(screenLine(`x ${token}`)));
});

seededTest('marks on Han, kana or Hangul never read; an alphabet\'s letter carries at most one', () => {
  const han = Array.from({length: 10}, () => from(0x4e00, 0x9fff, 1) + from(0x300, 0x36f, 1)).join('');
  assert.ok(!kept(`x ${han}`), 'a mark on each Han');
  const greek = Array.from({length: 10}, () => from(0x3b1, 0x3c9, 1) + from(0x300, 0x36f, 2)).join('');
  assert.ok(!kept(`x ${greek}`), 'two marks on each Greek letter');
});

seededTest('halfwidth sound marks count toward the token cap', () => {
  const token = Array.from({length: 10}, () => fromSet(['\uff9e', '\uff9f'], 30)).join('.');
  assert.ok(!kept(`x ${token}`), 'a long run of halfwidth sound marks');
});

seededTest('digits before a Han run count toward its 32 and the token\'s 64', () => {
  const digits = Array.from({length: 6}, () => draw(10)).join('');
  assert.ok(!kept(`Error: ${digits}${from(0x4e00, 0x9fff, 32)}`), '6 digits then 32 Han: 38 in the run');
  assert.ok(kept(`Error: 3${from(0x4e00, 0x9fff, 20)}`), 'a short count before a short run reads');
});

test('a ZWNJ beside a tatweel or a vowel mark in Arabic is no unreadable character', () => {
  for (const t of ['\u0645\u0640\u200c\u0634\u0648\u062f', '\u0645\u064e\u200c\u0634\u0648\u062f']) assert.ok(kept(`Error: ${t}`), JSON.stringify(t));
});

test('a decomposed line that fits once composed is whole: not cut, its place kept', () => {
  const v = value();
  const words = `${'cafe\u0301 '.repeat(90)}`.trimEnd();
  const out = run([`AssertionError: '${v}' == 'x'`, `+ ${words}`, `- 'x'`]);
  const b = out.details == null ? null : out.details.blocks[0];
  assert.ok(b != null && b.cut === false, JSON.stringify(b && {cut: b.cut, places: b.places}));
});

// (the Fable high on the draft, 1) a line is screened whole, before the JSON
// cut: a key the cut would split is judged as it is, never as the piece left
// -- in the shapes a piece read alone could pass as (hex pairs, a byte list,
// 5-character groups), at each place the cut can land in it
test('a value the JSON cut would split is withheld whole, in any shape and wherever the cut lands; its mark kept', () => {
  const shapes = {
    'hex pairs': (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' '),
    'a byte list': (b) => `[${[...b].join(', ')}]`,
    '5-character groups': (b) => b.toString('hex').match(/.{1,5}/g).join(' '),
  };
  for (const [shape, fmt] of Object.entries(shapes)) {
    for (let before = 5; before <= 50; before += 5) {
      const key = fmt(crypto.randomBytes(32));
      // (the JSON starts at the "{"; its cut keeps 200 characters of it)
      const pad = 'x'.repeat(200 - before - '{"key":"'.length);
      const line = `AssertionError: {"pad":"${pad}","key":"${key}","more":"${'y'.repeat(80)}"}`;
      const text = run([line, '##[error]Process completed with exit code 1.']).lines[0].text;
      assert.ok(!text.includes(key.slice(0, 11)), `${shape}, cut ${before} in: ${text}`);
      assert.ok(!/<w[a-z]*\u2026$/.test(text) && !/<value l[a-z ]*\u2026$/.test(text), `no mark cut in half: ${text}`);
    }
  }
});

// (the Fable high on the draft, 2) a runner's duration reads
test('a runner\'s duration reads: node --test\'s (5.879055ms), mocha\'s Timeout of 2000ms, go\'s (0.00s)', () => {
  for (const line of ['\u2716 parses the header (5.879055ms)', 'Error: Timeout of 2000ms exceeded. For async tests and hooks, ensure "done()" is called', '--- FAIL: TestParse (0.00s)', 'took 120us, then 45ns']) {
    const out = run([line, '##[error]Process completed with exit code 1.']);
    assert.strictEqual(out.lines[0].text, line, JSON.stringify(out.lines));
  }
});

test('node --test\'s suite mark (U+25B6) reads', () => {
  const line = '\u25b6 the parser';
  assert.strictEqual(screenLine(line), line);
});

// (the Fable high on the draft, 4) a failed test's own name, as its runner
// prints it, is a name: kept, so two such tests never share a signature;
// its parameters are screened
test('a failed test\'s identifier-style name is kept, per runner (go, cargo, pytest); its parameters screened', () => {
  const id = () => `Test${crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'Q')}9`;
  const go = id();
  const py = `test_${crypto.randomBytes(5).toString('hex')}x`;
  const cargo = `parse::tests::k${crypto.randomBytes(5).toString('hex')}`;
  const secret = crypto.randomBytes(16).toString('hex');
  const lines = [
    `--- FAIL: ${go} (0.00s)`,
    `--- FAIL: ${go}/case_${secret} (0.00s)`,
    `FAILED tests/test_a.py::${py}[${secret}] - assert 1 == 2`,
    `test ${cargo} ... FAILED`,
    '##[error]Process completed with exit code 1.'
  ];
  const out = run(lines);
  const texts = out.lines.map((l) => l.text);
  for (const name of [`--- FAIL: ${go} (0.00s)`, `test ${cargo} ... FAILED`]) assert.ok(texts.includes(name), `${name}\n${texts.join('\n')}`);
  assert.ok(texts.some((t) => t.startsWith(`FAILED tests/test_a.py::${py}`)), texts.join('\n'));
  assert.ok(!texts.some((t) => t.includes(secret)), `the parameters screened: ${texts.join('\n')}`);
});

// One real failing job's lines, from our own CI (countinghouse's local store
// job, Windows, a metering test's timeout): what the model reads keeps the
// test's name, its timeout and the file, and withholds nothing of them
test('a real CI failure reads whole: mocha\'s numbered failure, its title, its timeout and the file', () => {
  const lines = [
    '  1 failing',
    '',
    '  1) metering 02: the local provider (LM1 B2)',
    '       with --meter: two processes charging one key lose no charge:',
    '     Error: Timeout of 20000ms exceeded. For async tests and hooks, ensure "done()" is called; if returning a Promise, ensure it resolves. (D:\\a\\countinghouse\\countinghouse\\test\\metering\\02-local-provider.js)',
    '##[error]Process completed with exit code 1.'
  ];
  const out = run(lines);
  const all = out.lines.map((l) => l.text).join('\n');
  assert.ok(!all.includes(WITHHELD) && !all.includes(LINE_WITHHELD), all);
  assert.ok(all.includes('Timeout of 20000ms exceeded'), all);
});

// (the re-check of the Fable high, item 4) a kept name is only an identifier
// in its runner's own shape: a value in a node --test title, or shaped into
// another runner's name, is screened as any text
test('a value in a node --test title is withheld: a title is free text, never kept whole', () => {
  const v = value();
  const out = run([`✖ rejects token ${v} (1.234ms)`, '##[error]Process completed with exit code 1.']);
  assert.ok(!out.lines.some((l) => l.text.includes(v)), JSON.stringify(out.lines));
});

test('a value shaped into another runner\'s name is withheld: the name is held to its runner\'s identifier shape', () => {
  // (each starts with a digit or holds a character no identifier has)
  const v = () => `9${value()}`;
  const cases = [
    (x) => `--- FAIL: ${x} (0.00s)`,
    (x) => `test tests::${x} ... FAILED`,
    (x) => `FAILED tests/t.py::${x} - assert 1 == 2`,
    (x) => `FAILED tests/t.py::test_a+${x} - assert 1 == 2`,
  ];
  for (const make of cases) {
    const x = v();
    const out = run([make(x), '##[error]Process completed with exit code 1.']);
    assert.ok(!out.lines.some((l) => l.text.includes(x)), `${make('<v>')}: ${JSON.stringify(out.lines)}`);
  }
});

test('a name whose runner\'s stop character comes first keeps nothing: go\'s --- FAIL: /<value>', () => {
  const x = value();
  const out = run([`--- FAIL: /${x} (0.00s)`, '##[error]Process completed with exit code 1.']);
  assert.ok(!out.lines.some((l) => l.text.includes(x)), JSON.stringify(out.lines));
});

// A name the failure turns on is kept, so two different failures never sign
// alike and the answer can say which: an errno or signal name, and the
// module a known message names, held to its ecosystem's identifier shape
test('an errno or signal name reads as a name: ETXTBSY, EBADMSG, SIGXCPU, SIGXFSZ', () => {
  const lines = ['npm error code ETXTBSY', 'npm error code EBADMSG', 'Killed by signal SIGXCPU', 'process exited with SIGXFSZ'];
  const out = run([...lines, '##[error]Process completed with exit code 1.']);
  for (const l of lines) assert.ok(out.lines.some((x) => x.text === l), `${l}: ${JSON.stringify(out.lines)}`);
});

test('the module a known message names is kept, in its ecosystem\'s shape: python, node, TypeScript\'s TS2307', () => {
  const lines = [
    "ModuleNotFoundError: No module named 'pymysql'",
    "ModuleNotFoundError: No module named 'google.protobuf'",
    "Error: Cannot find module 'kafkajs'",
    "Error: Cannot find module '@grpc/grpc-js'",
    "Error: Cannot find module 'lodash/fp'",
    "src/a.ts(3,20): error TS2307: Cannot find module 'graphql' or its corresponding type declarations.",
  ];
  const out = run([...lines, '##[error]Process completed with exit code 1.']);
  for (const l of lines) assert.ok(out.lines.some((x) => x.text === l), `${l}: ${JSON.stringify(out.lines)}`);
});

test('a value in a known message\'s name position, out of its ecosystem\'s shape, is still withheld', () => {
  const v = value();
  const cases = [
    (x) => `ModuleNotFoundError: No module named '9${x}'`,
    (x) => `Error: Cannot find module '${x}'`,
    (x) => `Error: Cannot find module './${x}'`,
  ];
  for (const make of cases) {
    const out = run([make(v), '##[error]Process completed with exit code 1.']);
    assert.ok(!out.lines.some((l) => l.text.includes(v)), `${make('<v>')}: ${JSON.stringify(out.lines)}`);
    assert.ok(out.lines.some((l) => l.text.includes('<withheld>')), `${make('<v>')}: ${JSON.stringify(out.lines)}`);
  }
});

test('a value in a module name\'s own shape is still withheld: each part must read as a name (a letter first, at most 20 characters, two digits, two case changes)', () => {
  const v = value();
  const lower = v.toLowerCase();
  const cases = [
    (x) => `ModuleNotFoundError: No module named '${x}'`,
    (x) => `ModuleNotFoundError: No module named 'pkg.${x}'`,
    (x) => `Error: Cannot find module '${x.toLowerCase()}'`,
    (x) => `Error: Cannot find module '@scope/${x.toLowerCase()}'`,
    (x) => `Error: Cannot find module 'lodash/../../${x.toLowerCase()}'`,
  ];
  for (const make of cases) {
    const out = run([make(v), '##[error]Process completed with exit code 1.']);
    assert.ok(!out.lines.some((l) => l.text.includes(v) || l.text.includes(lower)), `${make('<v>')}: ${JSON.stringify(out.lines)}`);
    assert.ok(out.lines.some((l) => l.text.includes('<withheld>')), `${make('<v>')}: ${JSON.stringify(out.lines)}`);
  }
  for (const x of ['3f9a1c7e2b8d4f6a0e5c9b1d7a3f8e2c4b6d0a9f', 'f47ac10b-58cc-4372-a567-0e02b2c3d479']) {
    const out = run([`Error: Cannot find module '${x}'`, '##[error]Process completed with exit code 1.']);
    assert.ok(!out.lines.some((l) => l.text.includes(x)), x);
    assert.ok(out.lines.some((l) => l.text.includes('<withheld>')), x);
  }
  // (and a name that reads as one is still kept)
  for (const line of [...['oauth2', 'grpc-js', 'es-abstract', 'v8'].map((x) => `Error: Cannot find module '${x}'`),
    ...['h5py', 'PyQt5', 'google.protobuf'].map((x) => `ModuleNotFoundError: No module named '${x}'`)]) {
    assert.ok(run([line, '##[error]Process completed with exit code 1.']).lines.some((l) => l.text === line), line);
  }
});

// (the privacy review of the PR) each bound, at its edge: kept on one side,
// withheld on the other -- and a withheld one is still shown, as <withheld>
const keptLine = (line) => run([line, '##[error]Process completed with exit code 1.']).lines.some((l) => l.text === line);
const withheldName = (line, name) => {
  const lines = run([line, '##[error]Process completed with exit code 1.']).lines;
  return !lines.some((l) => l.text.includes(name)) && lines.some((l) => l.text.includes('<withheld>'));
};
const npm = (name) => `Error: Cannot find module '${name}'`;
const py = (name) => `ModuleNotFoundError: No module named '${name}'`;
test('a module name\'s part: at most 20 characters, two digits, two changes from lower to upper case (a digit between never hides one), a letter first', () => {
  assert.ok(keptLine(npm('kqzxvbmwplrtzqndhwjm')), '20');
  assert.ok(withheldName(npm('kqzxvbmwplrtzqndhwjmx'), 'kqzxvbmwplrtzqndhwjmx'), '21');
  assert.ok(keptLine(npm('kq1zx2vbm')), 'two digits');
  assert.ok(withheldName(npm('kq1zx2vb3m'), 'kq1zx2vb3m'), 'three digits');
  assert.ok(keptLine(py('kqZxvBmw')), 'two changes');
  assert.ok(withheldName(py('kqZxvBmWp'), 'kqZxvBmWp'), 'three changes');
  assert.ok(withheldName(py('a1Bc1DeF'), 'a1Bc1DeF'), 'three changes, digits between');
  assert.ok(withheldName(npm('9kqzxvbm'), '9kqzxvbm'), 'a digit first');
  assert.ok(withheldName(npm('lodash/../kqzxvbmw'), 'kqzxvbmw'), 'a path through ..');
  assert.ok(withheldName(npm('./kqzxvbmw'), 'kqzxvbmw'), 'a relative path');
  assert.ok(withheldName(npm('Kqzxvbmw'), 'Kqzxvbmw'), 'an npm name in upper case');
  assert.ok(withheldName(py('kqzxvbmw-pymysql'), 'kqzxvbmw-pymysql'), 'not a python name');
  assert.ok(withheldName('npm error code ETXTBSYX', 'ETXTBSYX'), 'not an errno name');
  assert.ok(withheldName('npm error code EKQZXVBMW', 'EKQZXVBMW'), 'an E-word is not an errno name');
});

test('a module name whole: at most 64 characters and four digits, and at most two parts that don\'t read as words', () => {
  assert.ok(keptLine(py('ab1.cd2.ef3.gh4')), 'four digits');
  assert.ok(withheldName(py('ab1.cd2.ef3.gh4.ij5'), 'ab1.cd2.ef3.gh4.ij5'), 'five digits');
  // (one part the screen would withhold, so the bound decides: kept as a
  // name within it, screened past it)
  const at64 = `kqzxvbmw.types${'.core'.repeat(10)}`;
  const at65 = `kqzxvbmw.google${'.core'.repeat(10)}`;
  assert.strictEqual(at64.length, 64);
  assert.strictEqual(at65.length, 65);
  assert.ok(keptLine(py(at64)), '64');
  assert.ok(withheldName(py(at65), at65), '65');
  assert.ok(keptLine(py('pkg.kqzxvbmw.kafkajs')), 'two parts that don\'t read');
  assert.ok(withheldName(py('kqzxvbmw.kafkajs.pymysql'), 'kqzxvbmw.kafkajs.pymysql'), 'three');
  for (const name of ['ab1cd.ef2ab.cd3ef.ab4cd.ef5ab.cd6ef.ab7cd.ef8ab', 'abcde.fghij.klmno.pqrst.uvwxy', Array.from({length: 60}, () => 'ab').join('.')]) {
    assert.ok(withheldName(py(name), name), name.slice(0, 30));
  }
  for (const name of ['abcde-fghij-klmno-pqrst-uvwxy']) assert.ok(withheldName(npm(name), name), name);
  // (real names keep: none of their parts unread, or one)
  for (const name of ['pymysql', 'sqlalchemy', 'google.protobuf', 'h5py']) assert.ok(keptLine(py(name)), name);
  for (const name of ['kafkajs', '@grpc/grpc-js', 'es-abstract', 'lodash/fp']) assert.ok(keptLine(npm(name)), name);
});

// A step's name is the workflow's text -- for a run step, "Run <its command>" -- written by whoever wrote the
// workflow, so a value in a command (one GitHub doesn't mask: not a registered secret) is screened as a line's
// is, everywhere a step is named: failingStep, each line's step, details' step. A run step keeps its own label,
// "Run ", and the three name a step alike.
const MOCHA_ASSERT = ['  1) suite', '       compares:', '     AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '+ actual - expected', '', "+ 'beta-actual'", "- 'alpha-expected'", '', '      at Context.<anonymous> (test/a.js:15:12)'];
test('a step\'s name passes the same screen as its lines: failingStep, each line\'s step and details\' step; a run step keeps "Run "', () => {
  const v = value();
  const name = `Run curl -s -H "X-Upload: ${v}" https://ci.invalid/upload`;
  const steps = [{name: 'Set up job', lines: ['Runner image ready']}, {name, lines: MOCHA_ASSERT}];
  const out = extractErrors(steps, 40, [{name: 'Set up job', conclusion: 'success'}, {name, conclusion: 'failure'}]);
  assert.ok(!JSON.stringify(out).includes(v), JSON.stringify(out));
  assert.ok(out.failingStep.startsWith('Run curl -s -H'), out.failingStep);
  assert.ok(out.failingStep.includes(WITHHELD), out.failingStep);
  assert.ok(out.lines.length > 0 && out.lines.every((l) => l.step === out.failingStep), JSON.stringify(out.lines.map((l) => l.step)));
  assert.ok(out.details != null && out.details.blocks.length > 0 && out.details.blocks.every((b) => b.step === out.failingStep), JSON.stringify(out.details));
});

test('a readable step name is unchanged, a named step\'s and a run step\'s alike', () => {
  for (const name of ['Run npm test', 'Install dependencies', 'Run pytest -q tests/unit']) {
    const out = extractErrors([{name, lines: MOCHA_ASSERT}], 40, [{name, conclusion: 'failure'}]);
    assert.strictEqual(out.failingStep, name);
    assert.ok(out.lines.every((l) => l.step === name));
    assert.ok(out.details.blocks.every((b) => b.step === name));
  }
});

// (a value split into short quoted pieces, as screenBlock judges a line; and a withheld mark the name's bound
// would split, kept whole -- the medium on the step names)
// (each piece letters and a digit, so none reads as a word: a piece that does
// stays visible unless the pieces join into a long enough value, a limit of
// the screen pinned in the next test)
seededTest('a step\'s name split into short quoted pieces is screened as a line\'s would be', () => {
  const LETTERS = ALNUM.replace(/[0-9]/g, '');
  const piece = () => { const at = draw(4); const l = fromSet(LETTERS, 3); return `${l.slice(0, at)}${draw(8) + 2}${l.slice(at)}`; };
  const pieces = [piece(), piece(), piece(), piece()];
  const name = `Run deploy --key ${pieces.map((p) => `"${p}"`).join(' ')}`;
  const out = extractErrors([{name, lines: MOCHA_ASSERT}], 40, [{name, conclusion: 'failure'}]);
  const lineScreen = require('../lib/values').screenBlock([name.slice(4)])[0];
  for (const p of pieces) assert.ok(!out.failingStep.includes(p), `${p} withheld: ${out.failingStep}`);
  assert.strictEqual(out.failingStep, `Run ${lineScreen}`);
});

// (a limit, as the README states it: short quoted pieces are hidden as a whole
// only when they join into a long enough value; otherwise a piece that reads
// like a word stays visible)
test('a split value\'s piece that reads like a word stays visible: a limit of the screen, a line\'s and a step name\'s alike', () => {
  const pieces = ['Zios', 'aB3d', 'x9Yz', 'Q2wE'];
  const name = `Run deploy --key ${pieces.map((p) => `"${p}"`).join(' ')}`;
  const out = extractErrors([{name, lines: MOCHA_ASSERT}], 40, [{name, conclusion: 'failure'}]);
  const lineScreen = require('../lib/values').screenBlock([name.slice(4)])[0];
  assert.strictEqual(out.failingStep, `Run ${lineScreen}`);
  assert.deepStrictEqual(pieces.filter((p) => out.failingStep.includes(p)), ['Zios'], out.failingStep);
});

test('a long step name cut at its bound keeps a withheld mark whole', () => {
  const name = `Run echo ${'word '.repeat(37)}${value()}`;
  const out = extractErrors([{name, lines: MOCHA_ASSERT}], 40, [{name, conclusion: 'failure'}]);
  assert.ok(out.failingStep.length <= 200, String(out.failingStep.length));
  assert.ok(out.failingStep.endsWith(`${WITHHELD}…`), out.failingStep.slice(-30));
});

// (where failingStep came from, a position only, as a line's source gives its step's: a pack that holds the
// names it handed in signs its own, so two names that differ only in a withheld value still sign apart)
test('failingStepSource gives failingStep\'s position, a position only; null with it', () => {
  const v = value();
  const name = `Run deploy ${v}`;
  const steps = [{name: 'Set up job', lines: ['ok']}, {name, lines: MOCHA_ASSERT}];
  const out = extractErrors(steps, 40, [{name: 'Set up job', conclusion: 'success'}, {name, conclusion: 'failure'}]);
  assert.deepStrictEqual(out.failingStepSource, {step: 1});
  assert.ok(!JSON.stringify(out).includes(v));
  assert.ok(out.lines.every((l) => l.source.step === out.failingStepSource.step));
  const none = extractErrors([{name: 'Run t', lines: ['all good']}], 40, [{name: 'Run t', conclusion: 'success'}]);
  assert.deepStrictEqual([none.failingStep, none.failingStepSource], [null, null]);
});

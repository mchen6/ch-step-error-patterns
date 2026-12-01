'use strict';
// Each kept line says where it came from in the input (source: the step's
// position -- the line is at its index there -- and, for a logger's record,
// the field its message was read from), so a pack that holds what it handed
// the part can sign that line's text, unscreened, which it makes itself
// (signTextOf here is the one definition its drift test holds its copy to).
// A source is a position only: never text, and never a span, which would
// tell a withheld value's length.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const {extractErrors, signTextOf} = require('../lib/patterns');

const ch = (...codes) => String.fromCharCode(...codes);
const ELLIPSIS = ch(0x2026);
const EMOJI = ch(0xd83d, 0xde00);
const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const value = () => {
  for (;;) {
    const v = [...crypto.randomBytes(26)].map((b) => ALNUM[b % ALNUM.length]).join('');
    if (/[0-9]/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v)) return v;
  }
};
const EXIT = '##[error]Process completed with exit code 1.';

test('each kept line names its source by position only: the step\'s position, the line at its index', () => {
  const v = value();
  const raw = `Error: the token ${v} was refused`;
  const steps = [{name: 'Run build', lines: ['ok']}, {name: 'Run build', lines: ['setup', raw, EXIT]}];
  const out = extractErrors(steps, 40);
  const line = out.lines.find((l) => l.text.startsWith('Error: the token'));
  assert.deepStrictEqual(line.source, {step: 1});
  assert.strictEqual(line.index, 1);
  assert.strictEqual(signTextOf(steps[1].lines[line.index], line.source.record), raw);
  assert.ok(!JSON.stringify(out).includes(v), 'the answer carries the screened text only');
  assert.ok(out.lines.every((l) => Object.keys(l.source).every((k) => ['step', 'record'].includes(k))), 'no span, so no length');
});

test('a logger\'s record names the field its message was read from; its sign text is that field, unscreened, never its time', () => {
  const v = value();
  const rec = JSON.stringify({level: 50, time: 1700000000000, pid: 7, msg: `request failed for key ${v}`});
  const steps = [{name: 'Run app', lines: [rec, EXIT]}];
  const out = extractErrors(steps, 40);
  const line = out.lines.find((l) => l.index === 0);
  assert.deepStrictEqual(line.source, {step: 0, record: 'msg'});
  assert.strictEqual(signTextOf(rec, 'msg'), `request failed for key ${v}`);
  assert.ok(!JSON.stringify(out).includes(v));
});

test('a record longer than the line bound signs the field it was shown from, not one past the cut', () => {
  const rec = JSON.stringify({level: 50, time: 1, msg: 'Error: shown one', pad: 'p'.repeat(600), err: {message: 'Error: signed other'}});
  const steps = [{name: 'Run app', lines: [rec, EXIT]}];
  const line = extractErrors(steps, 40).lines.find((l) => l.index === 0);
  assert.deepStrictEqual(line.source, {step: 0, record: 'msg'});
  assert.strictEqual(signTextOf(rec, line.source.record), 'Error: shown one');
});

test('signTextOf: the plain cuts, exactly -- the JSON to 200 after its start, the line to 500 with an ellipsis', () => {
  const long = `Error: ${'word '.repeat(150)}end`;
  assert.strictEqual(signTextOf(long), `${long.slice(0, 499)}${ELLIPSIS}`);
  const json = `Error: bad body {"a":"${'x'.repeat(300)}"}`;
  const at = json.indexOf('{"');
  assert.strictEqual(signTextOf(json), `${json.slice(0, at + 200)}${ELLIPSIS}`);
  assert.strictEqual(signTextOf('Error: short'), 'Error: short');
});

test('signTextOf: NFC, and a character outside the BMP never split at either cut', () => {
  assert.strictEqual(signTextOf(`Error: cafe${ch(0x301)} broke`), `Error: caf${ch(0xe9)} broke`);
  // (the pair at 498-499, the cut's last kept unit at 498: it straddles)
  const atLineCut = signTextOf(`${'a'.repeat(498)}${EMOJI}tail`);
  assert.strictEqual(atLineCut, `${'a'.repeat(498)}${ELLIPSIS}`);
  assert.ok(atLineCut.length <= 500 && atLineCut.endsWith(ELLIPSIS) && !/[\ud800-\udbff]$/.test(atLineCut.slice(0, -1)), JSON.stringify(atLineCut.slice(-4)));
  const json = `Error: x {"a":"${'b'.repeat(193)}${EMOJI}zz"}`;
  const at = json.indexOf('{"');
  assert.strictEqual(json.charCodeAt(at + 199), 0xd83d, 'the emoji straddles the JSON cut');
  assert.strictEqual(signTextOf(json), `${json.slice(0, at + 199)}${ELLIPSIS}`);
});

test('signTextOf: a record\'s escapes read as the record writes them, and each field by its name', () => {
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, msg: 'Error: say "hi" \\ back'}), 'msg'), 'Error: say "hi" \\ back');
  // (a logger that escapes every character outside ASCII, as Python's json.dumps does)
  assert.strictEqual(signTextOf('{"level": 50, "time": 1, "msg": "caf\\u00e9 failed"}', 'msg'), `caf${ch(0xe9)} failed`);
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, e: {message: 'Error: boom\n    at x'}}), 'e.message'), 'Error: boom');
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, err: 'Error: as text'}), 'err'), 'Error: as text');
});

test('signTextOf: a record that isn\'t one whole, lacks its field, or names no known field has none: the pack signs the text shown', () => {
  assert.strictEqual(signTextOf('{"level":50,"time":1,"msg":"Error: cut sho', 'msg'), null);
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, msg: 'x'}), 'err'), null);
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, msg: 'x'}), 'time'), null);
});

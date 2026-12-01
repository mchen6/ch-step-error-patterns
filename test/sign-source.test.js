'use strict';
// Each kept line says where it came from in the input (source: the step's
// position, the line's index, and whether it was read as a logger's record),
// so a pack that holds what it handed the part can sign that line's text,
// unscreened, which it makes itself (signTextOf here is the one definition
// its drift test holds its copy to). A source is a position only: never
// text, and never a span, which would tell a withheld value's length.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const {extractErrors, signTextOf} = require('../lib/patterns');

const ELLIPSIS = String.fromCharCode(0x2026);
const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const value = () => {
  for (;;) {
    const v = [...crypto.randomBytes(26)].map((b) => ALNUM[b % ALNUM.length]).join('');
    if (/[0-9]/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v)) return v;
  }
};
const EXIT = '##[error]Process completed with exit code 1.';

test('each kept line names its source by position only: the step\'s position and the line\'s index', () => {
  const v = value();
  const raw = `Error: the token ${v} was refused`;
  const steps = [{name: 'Run build', lines: ['ok']}, {name: 'Run build', lines: ['setup', raw, EXIT]}];
  const out = extractErrors(steps, 40);
  const line = out.lines.find((l) => l.text.startsWith('Error: the token'));
  assert.deepStrictEqual(line.source, {step: 1, line: 1});
  assert.strictEqual(signTextOf(steps[1].lines[1], line.source.record), raw);
  assert.ok(!JSON.stringify(out).includes(v), 'the answer carries the screened text only');
  assert.ok(out.lines.every((l) => Object.keys(l.source).every((k) => ['step', 'line', 'record'].includes(k))), 'no span, so no length');
});

test('a logger\'s record is flagged; its sign text is its own message, unscreened, never its time', () => {
  const v = value();
  const rec = JSON.stringify({level: 50, time: 1700000000000, pid: 7, msg: `request failed for key ${v}`});
  const steps = [{name: 'Run app', lines: [rec, EXIT]}];
  const out = extractErrors(steps, 40);
  const line = out.lines.find((l) => l.source.line === 0);
  assert.deepStrictEqual(line.source, {step: 0, line: 0, record: true});
  assert.strictEqual(signTextOf(rec, true), `request failed for key ${v}`);
  assert.ok(!JSON.stringify(out).includes(v));
});

test('signTextOf: the plain cuts, exactly -- the JSON to 200 after its start, the line to 500 with an ellipsis', () => {
  const long = `Error: ${'word '.repeat(150)}end`;
  assert.strictEqual(signTextOf(long, false), `${long.slice(0, 499)}${ELLIPSIS}`);
  const json = `Error: bad body {"a":"${'x'.repeat(300)}"}`;
  const at = json.indexOf('{"');
  assert.strictEqual(signTextOf(json, false), `${json.slice(0, at + 200)}${ELLIPSIS}`);
  assert.strictEqual(signTextOf('Error: short', false), 'Error: short');
});

test('signTextOf: NFC, a character outside the BMP never split at the cut, a record\'s escapes read as the record writes them', () => {
  assert.strictEqual(signTextOf('Error: café broke', false), 'Error: café broke');
  const emoji = String.fromCodePoint(0x1f600);
  const atCut = `${'a'.repeat(497)}${emoji}tail`;
  const cut = signTextOf(atCut, false);
  assert.ok(cut.length <= 500 && cut.endsWith(ELLIPSIS) && !/[\ud800-\udbff]$/.test(cut.slice(0, -1)), JSON.stringify(cut.slice(-4)));
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, msg: 'Error: say "hi" \\ back'}), true), 'Error: say "hi" \\ back');
  // (a logger that escapes every character outside ASCII, as Python's json.dumps does)
  assert.strictEqual(signTextOf('{"level": 50, "time": 1, "msg": "caf\\u00e9 failed"}', true), 'café failed');
  assert.strictEqual(signTextOf(JSON.stringify({level: 50, time: 1, e: {message: 'Error: boom\n    at x'}}), true), 'Error: boom');
});

test('signTextOf: a record that isn\'t one whole (cut short in the log) has none: the pack signs the text shown', () => {
  assert.strictEqual(signTextOf('{"level":50,"time":1,"msg":"Error: cut sho', true), null);
});

'use strict';
// A passing test's own output is not an error of the run (rules 10): under
// mocha's spec reporter a test's output comes before its mark, so a matched
// line strictly between two passing marks (✔, ✓) of one runner is a passing
// test's, printed on purpose by a suite testing its own error handling. In a
// step where mocha ran (its "N passing (…)" count) and a test failed, such
// lines are counted (passingOutput), not kept: they spent the budget the
// failure needs. A line before or after a failure's mark (a failing hook's
// too), before a run's first mark or after its counts is kept. The shape is a
// dogfood run's (countinghouse run 46288399178, job 141426350129, trimmed to
// the lines matched and the marks around them; its runner's hostname replaced).
const test = require('node:test');
const assert = require('node:assert');
const {extractErrors, RULES} = require('../lib/patterns');
const dogfood = require('./fixtures/steps-mocha-noise.json');

const texts = (out) => out.lines.map((l) => l.text.trim());
const EXIT = '##[error]Process completed with exit code 1.';
// a mocha run: its tree, its counts and its numbered failures, then the exit line
const step = (lines) => [{name: 'Run npm test', lines: [...lines, EXIT]}];
const counts = (passing, failing) => ['', `  ${passing} passing (20ms)`, ...(failing > 0 ? [`  ${failing} failing`] : []), ''];
const failureBlock = (n, title, error) => [`  ${n}) widgets`, `       ${title}:`, `     ${error}`, '      at Context.<anonymous> (test/w.test.js:10:5)', ''];

test('these rules are version 10: a signature made under an earlier one is read again', () => {
  assert.strictEqual(RULES, 10);
});

test('the dogfood run: the errors passing tests logged are counted, not kept; the failure and the exit line are', () => {
  const out = extractErrors(dogfood.steps, 40);
  const kept = texts(out);
  for (const noise of ['the client left', 'boom', 'metering is down', 'the hub refused', 'm2 failed']) {
    assert.ok(!kept.includes(noise), `${noise}: ${JSON.stringify(kept)}`);
  }
  assert.ok(kept.includes('1) validation 39: a bare DEVICE_INVOKE_EXCEPTION says why'), JSON.stringify(kept));
  assert.ok(kept.some((t) => t.startsWith('AssertionError [ERR_ASSERTION]')), JSON.stringify(kept));
  assert.strictEqual(kept[kept.length - 1], EXIT);
  assert.strictEqual(out.truncated, false);
  // (nothing left out silently: the count of the lines not kept)
  assert.ok(Number.isInteger(out.passingOutput) && out.passingOutput >= 30, String(out.passingOutput));
});

test('only between two passing marks: before the first, around a failure, a failing hook, and after the counts, kept', () => {
  const out = extractErrors(step([
    '  widgets',
    '    Error: before any test ran',
    '    ✔ first',
    '    Error: a passing test logs this',
    '    ✔ second',
    '    Error: the failing test logs this',
    '    1) third',
    '    Error: the failed test, late',
    '    ✔ fourth',
    '    Error: the hook logs this',
    '    2) "before each" hook for "fifth"',
    '    Error: after the hook failed',
    '    ✔ sixth',
    '    Error: another passing test logs this',
    '    ✔ seventh',
    ...counts(5, 2),
    ...failureBlock(1, 'third', 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'),
    ...failureBlock(2, '"before each" hook for "fifth"', 'Error: the hook failed'),
  ]), 40);
  const kept = texts(out);
  for (const t of ['Error: a passing test logs this', 'Error: another passing test logs this']) assert.ok(!kept.includes(t), t);
  for (const t of ['Error: before any test ran', 'Error: the failing test logs this', 'Error: the failed test, late',
    'Error: the hook logs this', 'Error: after the hook failed', 'Error: the hook failed']) {
    assert.ok(kept.includes(t), `${t}: ${JSON.stringify(kept)}`);
  }
  assert.strictEqual(out.passingOutput, 2);
});

test('a passing test\'s stack frames go with its error', () => {
  const out = extractErrors(step([
    '    ✔ first',
    '    Error: a passing test logs this',
    '        at handler (lib/h.js:3:9)',
    '        at run (lib/r.js:8:2)',
    '    ✔ second',
    '    1) third',
    ...counts(2, 1),
    ...failureBlock(1, 'third', 'Error: third failed'),
  ]), 40);
  assert.ok(!texts(out).some((t) => t.includes('lib/h.js') || t.includes('a passing test logs')), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 3);
});

test('where no test failed, or mocha did not run, nothing is left out', () => {
  const noisy = ['    ✔ first', '    Error: a passing test logs this', '    ✔ second'];
  // (every test passed: the step failed for something else)
  const passed = extractErrors(step([...noisy, ...counts(2, 0), 'Error: lint found 3 problems']), 40);
  assert.ok(texts(passed).includes('Error: a passing test logs this'));
  assert.strictEqual(passed.passingOutput, undefined);
  // (no mocha counts: another runner's ✓, whose output may not be its test's)
  const other = extractErrors(step([...noisy, '    1) third', 'Error: third failed', 'Tests: 1 failed, 2 passed, 3 total']), 40);
  assert.ok(texts(other).includes('Error: a passing test logs this'));
  assert.strictEqual(other.passingOutput, undefined);
});

test('a run\'s counts end its marks: the next run\'s start is no passing test\'s output', () => {
  const out = extractErrors(step([
    '    ✔ first of run one',
    ...counts(1, 0),
    'Error: the next run\'s server could not bind its port',
    '    ✔ first of run two',
    '    Error: a passing test logs this',
    '    ✔ second of run two',
    '    1) third of run two',
    ...counts(2, 1),
    ...failureBlock(1, 'third of run two', 'Error: third failed'),
  ]), 40);
  assert.ok(texts(out).includes('Error: the next run\'s server could not bind its port'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('one runner\'s marks never place another\'s line: parallel runs keep their own', () => {
  const out = extractErrors(step([
    '[a.test.js]     ✔ first',
    '[b.test.js] Error: b is failing here',
    '[a.test.js] Error: a passing test logs this',
    '[a.test.js]     ✔ second',
    '[a.test.js]     1) a third',
    '[b.test.js]     1) b third',
    '[a.test.js]   2 passing (5ms)',
    '[a.test.js]   1 failing',
    '[b.test.js]   0 passing (5ms)',
    '[b.test.js]   1 failing',
    ...failureBlock(1, 'b third', 'Error: third failed'),
  ]), 40);
  assert.ok(texts(out).includes('[b.test.js] Error: b is failing here'), JSON.stringify(texts(out)));
  assert.ok(!texts(out).includes('[a.test.js] Error: a passing test logs this'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('only a runner whose own mocha run failed: another runner\'s passing tests keep their output', () => {
  const out = extractErrors(step([
    '[a.test.js]     ✔ first',
    '[a.test.js] Error: a passing test logs this',
    '[a.test.js]     ✔ second',
    '[b.test.js]     ✔ b first',
    '[b.test.js] Error: b\'s passing test logs this',
    '[b.test.js]     ✔ b second',
    '[b.test.js]     1) b third',
    '[a.test.js]   2 passing (5ms)',
    '[b.test.js]   2 passing (5ms)',
    '[b.test.js]   1 failing',
    ...failureBlock(1, 'b third', 'Error: third failed'),
  ]), 40);
  assert.ok(texts(out).includes('[a.test.js] Error: a passing test logs this'), JSON.stringify(texts(out)));
  assert.ok(!texts(out).includes('[b.test.js] Error: b\'s passing test logs this'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('another runner\'s failure in the same step keeps its lines: its marks are no mocha passing marks', () => {
  const out = extractErrors(step([
    '▶ node suite',
    '  ✔ ok one (1ms)',
    '  ✖ bad one (2ms)',
    '  Error: node test failed here',
    '      at TestContext.<anonymous> (test/n.test.js:4:9)',
    '  ✔ ok two (1ms)',
    'ℹ fail 1',
    '    ✔ mocha first',
    '    Error: a passing test logs this',
    '    ✔ mocha second',
    '    1) mocha third',
    ...counts(2, 1),
    ...failureBlock(1, 'mocha third', 'Error: third failed'),
  ]), 40);
  assert.ok(texts(out).includes('Error: node test failed here'), JSON.stringify(texts(out)));
  assert.ok(!texts(out).includes('Error: a passing test logs this'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('a run that ended without its counts keeps its last lines: the next run\'s passing marks do not reach back', () => {
  const out = extractErrors(step([
    '    ✔ a',
    '    ✔ b',
    'Error: Cannot find module \'gone\'',
    '    ✔ c',
    '    Error: a passing test logs this',
    '    ✔ d',
    '    1) e',
    ...counts(2, 1),
    ...failureBlock(1, 'e', 'Error: e failed'),
  ]), 40);
  assert.ok(texts(out).includes('Error: Cannot find module \'gone\''), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('mocha\'s own count says a test failed, whatever its error looks like', () => {
  const out = extractErrors(step([
    '    ✔ first',
    '    Error: a passing test logs this',
    '    ✔ second',
    '    1) third',
    ...counts(2, 1),
    '  1) widgets',
    '       third:',
    '     the string "boom" was thrown, throw an Error :)',
  ]), 40);
  // (few lines matched, so the step's last lines follow as they are, kind
  // tail: the passing test's line is among them, but not as an error)
  assert.ok(!out.lines.some((l) => l.kind !== 'tail' && l.text.trim() === 'Error: a passing test logs this'), JSON.stringify(out.lines));
  assert.strictEqual(out.passingOutput, 1);
});

test('on Windows mocha marks a passing test √', () => {
  const out = extractErrors(step(['    √ first', '    Error: a passing test logs this', '    √ second', '    1) third', ...counts(2, 1),
    ...failureBlock(1, 'third', 'Error: third failed')]), 40);
  assert.ok(!texts(out).includes('Error: a passing test logs this'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('a passing test\'s assertion gives no value block: the values shown are the failure\'s', () => {
  const out = extractErrors(step([
    '    ✔ first',
    '    AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
    '',
    '    111 !== 222',
    '',
    '    ✔ second',
    '    1) third',
    ...counts(2, 1),
    '  1) widgets',
    '       third:',
    '',
    '      AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
    '',
    '      333 !== 444',
    '',
    '      at Context.<anonymous> (test/w.test.js:10:5)',
  ]), 40);
  const shown = JSON.stringify(out.details || null);
  assert.ok(!shown.includes('111') && !shown.includes('222'), shown);
  assert.ok(shown.includes('333') && shown.includes('444'), shown);
});

// (a JSON log record: repeats of one in a step are one line, at its first copy)
const record = (msg) => JSON.stringify({level: 50, time: 1, msg});

test('a log record a passing test and the failed test both wrote is kept: the failed test\'s copy counts', () => {
  const out = extractErrors(step([
    '    ✔ first',
    record('connection refused'),
    '    ✔ second',
    record('connection refused'),
    '    1) third',
    ...counts(2, 1),
    ...failureBlock(1, 'third', 'Error: third failed'),
  ]), 40);
  assert.ok(texts(out).includes('connection refused'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, undefined);
});

test('a record a passing test wrote three times counts three', () => {
  const out = extractErrors(step(['    ✔ first', record('retrying'), record('retrying'), record('retrying'), '    ✔ second', '    1) third',
    ...counts(2, 1), ...failureBlock(1, 'third', 'Error: third failed')]), 40);
  assert.ok(!texts(out).includes('retrying'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 3);
});

test('mocha --parallel: a file\'s output comes before its suite\'s title and marks, and is kept', () => {
  const out = extractErrors(step([
    '  a suite',
    '    ✔ a first',
    '    ✔ a second',
    'Error: db locked',
    '  b suite',
    '    ✔ b first',
    '    1) b second',
    ...counts(3, 1),
    ...failureBlock(1, 'b second', 'Error: b second failed'),
  ]), 40);
  assert.ok(texts(out).includes('Error: db locked'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, undefined);
});

test('a count a passing test printed reaches no further back than its run\'s own count', () => {
  const out = extractErrors(step([
    '▶ node suite',
    '  ✔ node first (1ms)',
    '  Error: expected refusal',
    '  ✔ node second (1ms)',
    'ℹ tests 2',
    '    ✔ mocha first',
    '  40 passing (1s)',
    '    ✔ mocha second',
    '    1) mocha third',
    ...counts(2, 1),
    ...failureBlock(1, 'mocha third', 'Error: third failed'),
  ]), 40);
  assert.ok(texts(out).includes('Error: expected refusal'), JSON.stringify(texts(out)));
});

test('mocha --parallel: a suite\'s title that reads as an error is still a title: the lines above it are kept', () => {
  const out = extractErrors(step([
    '  A',
    '    ✔ a1',
    '    ✔ a2',
    'TypeError: cannot read x (the failing test b2 printed this)',
    '    at foo (/w/b.js:3:1)',
    '  ValidationError',
    '    ✔ b1',
    '    1) b2',
    ...counts(3, 1),
    ...failureBlock(1, 'b2', 'Error: b2 failed'),
  ]), 40);
  // (the title is a boundary for the lines above it; itself, a matched line
  // between two passing marks, it is left out as the rules say)
  assert.ok(texts(out).includes('TypeError: cannot read x (the failing test b2 printed this)'), JSON.stringify(texts(out)));
  assert.ok(!texts(out).includes('ValidationError'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('mocha --parallel: a file of tests outside any describe prints no title; its marks\' smaller indent keeps its output', () => {
  const out = extractErrors(step([
    '  A',
    '    ✔ a1',
    '    ✔ a2',
    'TypeError: cannot read x (the failing test b2 printed this)',
    '  ✔ b1',
    '  1) b2',
    ...counts(3, 1),
    ...failureBlock(1, 'b2', 'Error: b2 failed'),
  ]), 40);
  assert.ok(texts(out).includes('TypeError: cannot read x (the failing test b2 printed this)'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, undefined);
});

test('a line left out is counted once', () => {
  const out = extractErrors(step([
    '  A',
    '    ✔ a0',
    '    1) a1',
    'FAIL docs/x.md:3',
    '    ✔ a2',
    '    TypeError: inner',
    '    ✔ a3',
    ...counts(3, 1),
    ...failureBlock(1, 'a1', 'Error: a1 failed'),
  ]), 40);
  assert.ok(!texts(out).includes('TypeError: inner'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('a severity word in brackets is the line\'s own, not a runner\'s tag: a passing test\'s [ERROR] line is left out', () => {
  const out = extractErrors(step(['  A', '    ✔ a1', '[ERROR] Error: boom', '    ✔ a2', '    1) a3', ...counts(2, 1),
    ...failureBlock(1, 'a3', 'Error: a3 failed')]), 40);
  assert.ok(!texts(out).includes('[ERROR] Error: boom'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

test('a serial run: a line below a suite\'s title is its first test\'s, even when that title is shallower than the last mark', () => {
  const out = extractErrors(step([
    '  A',
    '    B',
    '      ✔ b1',
    '  C',
    'Error: c1 printed this and passed',
    '    ✔ c1',
    '    1) c2',
    ...counts(2, 1),
    ...failureBlock(1, 'c2', 'Error: c2 failed'),
  ]), 40);
  assert.ok(!texts(out).includes('Error: c1 printed this and passed'), JSON.stringify(texts(out)));
  assert.strictEqual(out.passingOutput, 1);
});

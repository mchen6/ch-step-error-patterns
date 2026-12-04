'use strict';
// The failing test's name is kept within the error-line budget: a runner's
// line naming a failed test (pytest's FAILED summary line, its -v line or its
// section header; go's --- FAIL:, unittest's FAIL:, cargo's ... FAILED,
// node --test's ✖, Jest's ●, TAP's not ok) is ranked after the exit line and
// before every other error, one line per failed test, at most half the budget.
// The shape is a re-measured job's: a suite whose passing tests log errors and
// tracebacks on purpose, hundreds of them before the one failure.
const test = require('node:test');
const assert = require('node:assert');
const {extractErrors, RULES} = require('../lib/patterns');

// A passing test that logs an error with a traceback, as a suite testing its
// own error handling does: six matched lines each.
const noisyPass = (n) => [
  `tests/widgets/sample_test.py::test_handles_error_${n} `,
  `ERROR:root:Sample server failed to start. Error: example failure ${n}`,
  'Traceback (most recent call last):',
  `  File "/work/sample/server.py", line ${10 + n}, in start`,
  '    raise RuntimeError("example failure")',
  `RuntimeError: example failure ${n}`,
  `tests/widgets/sample_test.py::test_handles_error_${n} PASSED`,
];
const noise = (count) => Array.from({length: count}, (v, n) => noisyPass(n)).flat();
const step = (lines) => [{name: 'Run make test', lines}];

const NAME = 'test_restore_ignores_state_while_hidden';
const ID = `tests/widgets/tray_test.py::${NAME}`;
const pytestTail = [
  `${ID} FAILED`,
  '=================================== FAILURES ===================================',
  `______________ ${NAME} ______________`,
  '',
  `    def ${NAME}(tray):`,
  '>       assert window.isMaximized()',
  'E       AssertionError: assert False',
  '',
  'tests/widgets/tray_test.py:182: AssertionError',
  '=========================== short test summary info ============================',
  `FAILED ${ID} - AssertionError: assert False`,
  '================== 1 failed, 300 passed in 12.30s ==================',
  'make: *** [test] Error 1',
  '##[error]Process completed with exit code 2.',
];
const texts = (out) => out.lines.map((l) => l.text);

test('rules 10 (rules 8: the lines kept changed; 9: the step names screened; 10: a passing test\'s output counted, not kept): a cache keyed on the rules is rebuilt', () => {
  assert.strictEqual(RULES, 10);
});

test('pytest: the failing test\'s FAILED summary line is kept, after hundreds of errors passing tests logged', () => {
  const out = extractErrors(step([...noise(80), ...pytestTail]), 40);
  assert.strictEqual(out.truncated, true);
  assert.strictEqual(out.lines.length, 40);
  assert.ok(texts(out).includes(`FAILED ${ID} - AssertionError: assert False`), JSON.stringify(texts(out).slice(-5)));
  assert.ok(texts(out).includes('##[error]Process completed with exit code 2.'));
  // one line per failed test: the summary line, not also the -v line and the header
  assert.strictEqual(texts(out).filter((t) => t.includes(NAME)).length, 1);
  // (said: the line naming the failed test, for a caller to name the failure by)
  assert.deepStrictEqual(out.lines.filter((l) => l.failedTest).map((l) => l.text), [`FAILED ${ID} - AssertionError: assert False`]);
  assert.ok(out.lines.filter((l) => !l.failedTest).every((l) => !('failedTest' in l)));
});

test('pytest without its summary: the -v line names it; with neither, the section header does', () => {
  const noSummary = pytestTail.filter((t) => !t.startsWith('FAILED '));
  let out = extractErrors(step([...noise(80), ...noSummary]), 40);
  assert.ok(texts(out).includes(`${ID} FAILED`), JSON.stringify(texts(out).slice(-5)));
  const headerOnly = noSummary.filter((t) => t !== `${ID} FAILED`);
  out = extractErrors(step([...noise(80), ...headerOnly]), 40);
  assert.ok(texts(out).includes(`______________ ${NAME} ______________`), JSON.stringify(texts(out).slice(-5)));
});

test('a class\'s test: the header\'s Class.test and the id\'s Class::test are one test', () => {
  const id = 'tests/test_widget.py::TestOnError::test_shows_message_box';
  const tail = [`${id} FAILED`, '______________ TestOnError.test_shows_message_box ______________', 'E       assert 1 == 2',
    `FAILED ${id} - assert 1 == 2`, '##[error]Process completed with exit code 1.'];
  const out = extractErrors(step([...noise(80), ...tail]), 40);
  assert.deepStrictEqual(texts(out).filter((t) => t.includes('test_shows_message_box')), [`FAILED ${id} - assert 1 == 2`]);
});

test('other runners\' failed-test lines are kept the same way', () => {
  const cases = [
    ['go', ['--- FAIL: TestRestoreIgnoresHidden (0.01s)', '    tray_test.go:42: got true, want false', 'FAIL', 'FAIL\texample.invalid/tray\t0.02s'], '--- FAIL: TestRestoreIgnoresHidden (0.01s)'],
    ['unittest', ['======================================================================', 'FAIL: test_restore_ignores_hidden (tests.test_tray.TrayTest)', '----------------------------------------------------------------------', 'AssertionError: True is not false'], 'FAIL: test_restore_ignores_hidden (tests.test_tray.TrayTest)'],
    ['cargo', ['test tray::restore_ignores_hidden ... FAILED', 'failures:', '    tray::restore_ignores_hidden', 'test result: FAILED. 9 passed; 1 failed'], 'test tray::restore_ignores_hidden ... FAILED'],
    ['node --test', ['✖ restore ignores hidden state (1.2ms)', '  AssertionError [ERR_ASSERTION]: true !== false'], '✖ restore ignores hidden state (1.2ms)'],
    ['jest', ['FAIL src/tray.test.js', '  ● Tray › restore ignores hidden state', '    expect(received).toBe(expected)'], '  ● Tray › restore ignores hidden state'],
    ['tap', ['not ok 7 - restore ignores hidden state', '  ---', '  operator: equal'], 'not ok 7 - restore ignores hidden state'],
  ];
  for (const [runner, tail, name] of cases) {
    const out = extractErrors(step([...noise(80), ...tail, '##[error]Process completed with exit code 1.']), 40);
    assert.ok(texts(out).includes(name), `${runner}: ${JSON.stringify(texts(out).slice(-4))}`);
  }
});

test('not a failed test: Jest\'s ● Console, node --test\'s ✖ failing tests heading, a skipped or todo TAP line', () => {
  const tail = ['  ● Console', '✖ failing tests:', 'not ok 3 - later # TODO', 'not ok 4 - elsewhere # SKIP no network'];
  const out = extractErrors(step([...noise(80), ...tail, '##[error]Process completed with exit code 1.']), 40);
  for (const t of tail) assert.ok(!texts(out).includes(t), t);
});

test('many failed tests take at most half the budget: the rest goes to the errors in log order', () => {
  const failed = Array.from({length: 30}, (v, n) => `FAILED tests/test_many.py::test_case_${n} - assert ${n} == -1`);
  const out = extractErrors(step([...noise(80), ...failed, '##[error]Process completed with exit code 1.']), 40);
  assert.strictEqual(out.lines.length, 40);
  assert.strictEqual(texts(out).filter((t) => t.startsWith('FAILED ')).length, 20);
  // the first twenty, in log order, and each said to name a failed test
  assert.ok(texts(out).includes(failed[0]) && texts(out).includes(failed[19]) && !texts(out).includes(failed[20]));
  assert.strictEqual(out.lines.filter((l) => l.failedTest).length, 20);
});

test('under the budget: every line is kept, in log order; the header only when nothing else names the test', () => {
  const lines = [...noise(2), ...pytestTail];
  const out = extractErrors(step(lines), 40);
  assert.strictEqual(out.truncated, false);
  assert.ok(!texts(out).includes(`______________ ${NAME} ______________`));
  const headerOnly = extractErrors(step([...noise(2), '=================================== FAILURES ===================================', `______________ ${NAME} ______________`, 'E       assert 1 == 2', '##[error]Process completed with exit code 1.']), 40);
  assert.ok(texts(headerOnly).includes(`______________ ${NAME} ______________`));
  const indexes = out.lines.map((l) => l.index);
  assert.deepStrictEqual(indexes, [...indexes].sort((a, b) => a - b));
});

// (the commit's review)
const over = (tail, exit = 1) => extractErrors(step([...noise(80), ...tail, `##[error]Process completed with exit code ${exit}.`]), 40);

test('two files\' tests of one name are two tests', () => {
  const out = over(['FAILED tests/a_test.py::test_init - assert 1', 'FAILED tests/b_test.py::test_init - assert 2']);
  assert.deepStrictEqual(out.lines.filter((l) => l.failedTest).map((l) => l.text), ['FAILED tests/a_test.py::test_init - assert 1', 'FAILED tests/b_test.py::test_init - assert 2']);
});

test('a header names a failed test only in pytest\'s FAILURES or ERRORS section: -rA\'s PASSES headers and tox\'s summary are none', () => {
  const tail = ['================================== PASSES ===================================', '______________ test_ok_1 ______________', 'captured ok',
    '___________________________________ summary ___________________________________', '  py312: commands failed',
    '=================================== FAILURES ===================================', '______________ test_bad ______________', 'E       assert 0'];
  const out = over(tail);
  assert.deepStrictEqual(out.lines.filter((l) => l.failedTest).map((l) => l.text), ['______________ test_bad ______________']);
});

test('the failing step\'s failed tests come first in the share: an earlier step\'s do not use it up', () => {
  const earlier = {name: 'Run lint-tests', lines: Array.from({length: 25}, (v, n) => `FAILED tests/old_test.py::test_old_${n} - assert 0`)};
  const out = extractErrors([earlier, ...step([...noise(80), `FAILED ${ID} - AssertionError: assert False`, '##[error]Process completed with exit code 2.'])], 40);
  assert.ok(texts(out).includes(`FAILED ${ID} - AssertionError: assert False`), JSON.stringify(texts(out).slice(-4)));
});

test('unittest\'s FAIL: only under its ==== rule: a log line "ERROR: refused (net.client)" names no test', () => {
  const logged = Array.from({length: 30}, (v, n) => `ERROR: refused ${n} (net.client)`);
  const tail = ['======================================================================', 'FAIL: test_restore (tests.test_tray.TrayTest)', '----------------------------------------------------------------------', 'AssertionError: True is not false'];
  const out = over([...logged, ...tail]);
  assert.deepStrictEqual(out.lines.filter((l) => l.failedTest).map((l) => l.text), ['FAIL: test_restore (tests.test_tray.TrayTest)']);
});

test('pytest\'s other forms: a parameter with a space, count-style progress, an ERROR summary line, a ::-parameter\'s header', () => {
  let out = over(['FAILED tests/p_test.py::test_x[a b] - assert 0']);
  assert.ok(out.lines.some((l) => l.failedTest && l.text.includes('test_x[a b]')));
  out = over(['tests/p_test.py::test_y FAILED [ 3/10]']);
  assert.ok(out.lines.some((l) => l.failedTest && l.text.includes('test_y')));
  out = over(['ERROR tests/p_test.py::test_z - RuntimeError: setup broke']);
  assert.ok(out.lines.some((l) => l.failedTest && l.text.includes('test_z')));
  out = over(['=================================== FAILURES ===================================', '______________ test_w[a::b] ______________', 'E   assert 0', 'FAILED tests/p_test.py::test_w[a::b] - assert 0']);
  assert.deepStrictEqual(out.lines.filter((l) => l.failedTest).map((l) => l.text), ['FAILED tests/p_test.py::test_w[a::b] - assert 0']);
});

test('a failed test\'s line behind a parallel runner\'s tag is read through it', () => {
  const out = over(['pkg:test: --- FAIL: TestRestore (0.01s)']);
  assert.ok(out.lines.some((l) => l.failedTest && l.text.includes('--- FAIL: TestRestore')), JSON.stringify(texts(out).slice(-3)));
});

test('not tests: ESLint\'s ✖ N problems, Jest\'s warnings; each suite Jest could not run is its own', () => {
  const tail = ['✖ 3 problems (3 errors, 0 warnings)', '  ● Validation Warning:', '  ● Deprecation Warning:',
    'FAIL src/a.test.js', '  ● Test suite failed to run', 'FAIL src/b.test.js', '  ● Test suite failed to run'];
  const out = over(tail);
  assert.strictEqual(out.lines.filter((l) => l.failedTest).length, 2);
  assert.ok(out.lines.filter((l) => l.failedTest).every((l) => /Test suite failed to run/.test(l.text)));
});

// (the second review)
const marked = (out) => out.lines.filter((l) => l.failedTest).map((l) => l.text);

test('a pytest id ends at its own parameter bracket: a ] in the message makes no second test', () => {
  const out = over(['tests/t.py::test_x[a] FAILED [ 50%]', 'FAILED tests/t.py::test_x[a] - assert [1] == [2]']);
  assert.deepStrictEqual(marked(out), ['FAILED tests/t.py::test_x[a] - assert [1] == [2]']);
});

test('the same test failing in an earlier step and in the failing step: the failing step\'s line is the one kept', () => {
  const earlier = {name: 'Run a', lines: ['--- FAIL: TestX (0.00s)']};
  const out = extractErrors([earlier, {name: 'Run b', lines: [...Array.from({length: 60}, (v, n) => `Error: noise ${n}`), '--- FAIL: TestX (0.00s)', '##[error]Process completed with exit code 1.']}], 10);
  assert.ok(out.lines.some((l) => l.step === 'Run b' && l.failedTest && l.text.startsWith('--- FAIL: TestX')), JSON.stringify(out.lines));
});

test('pytest\'s ERROR at setup of <test> header is that test\'s, with its ERROR summary line', () => {
  const out = over(['==================================== ERRORS ====================================', '____________ ERROR at setup of test_y ____________', 'E   fixture broke',
    'ERROR tests/t.py::test_y - RuntimeError: fixture broke']);
  assert.deepStrictEqual(marked(out), ['ERROR tests/t.py::test_y - RuntimeError: fixture broke']);
});

test('node --test: one leaf name in two suites is two tests; its failing tests list repeats none', () => {
  const tail = ['▶ suite a', '  ✖ returns null (1.1ms)', '▶ suite a (2ms)', '▶ suite b', '  ✖ returns null (1.2ms)', '▶ suite b (2ms)',
    '✖ failing tests:', '', 'test at test/a.test.js:3:3', '✖ returns null (1.1ms)', '', 'test at test/b.test.js:3:3', '✖ returns null (1.2ms)'];
  const out = over(tail);
  assert.strictEqual(marked(out).length, 2, JSON.stringify(marked(out)));
});

test('TAP: two subtests of one name are two tests', () => {
  const out = over(['# Subtest: a', '    not ok 1 - returns null', 'not ok 1 - a', '# Subtest: b', '    not ok 1 - returns null', 'not ok 2 - b']);
  assert.strictEqual(marked(out).filter((t) => t.includes('returns null')).length, 2, JSON.stringify(marked(out)));
});

test('a header in the failing step\'s tail is an error line, and the tail is decided with the headers counted', () => {
  const out = extractErrors(step(['=================================== FAILURES ===================================', '______________ test_z ______________', 'x', '##[error]Process completed with exit code 1.']), 40);
  const header = out.lines.find((l) => l.text === '______________ test_z ______________');
  assert.ok(header != null && header.kind === 'error' && header.failedTest === true, JSON.stringify(out.lines));
  // 4 errors and 3 headers: seven of the step's lines match, so no tail
  const lines = ['=================================== FAILURES ===================================', '____ test_a ____', 'Error: a', '____ test_b ____', 'Error: b', '____ test_c ____', 'Error: c', 'Error: d', 'plain line', '##[error]Process completed with exit code 1.'];
  assert.ok(!extractErrors(step(lines), 40).lines.some((l) => l.kind === 'tail'));
});

test('unittest\'s subTest failure is named, each subtest its own', () => {
  const rule = '======================================================================';
  const out = over([rule, 'FAIL: test_x (m.C.test_x) (i=1)', 'AssertionError: 1 != 2', rule, 'FAIL: test_x (m.C.test_x) (i=2)', 'AssertionError: 2 != 3']);
  assert.deepStrictEqual(marked(out), ['FAIL: test_x (m.C.test_x) (i=1)', 'FAIL: test_x (m.C.test_x) (i=2)']);
});

test('a header with a trailing carriage return or spaces is still read', () => {
  const out = over(['=================================== FAILURES ===================================', '______________ test_q ______________\r', 'E  assert 0']);
  assert.strictEqual(marked(out).length, 1, JSON.stringify(texts(out).slice(-3)));
});

// (the Fable review: a log a fork's author writes can't make the keys outgrow the module's heap,
// nor take the share with lines shaped like a runner's before the real summary)
test('a deeply nested suite tree with thousands of failed lines stays small: keys and entries are bounded', () => {
  const lines = [];
  for (let d = 0; d < 50; d++) lines.push(`${' '.repeat(2 * d)}▶ ${'s'.repeat(400)}${d}`);
  for (let k = 0; k < 11000; k++) lines.push(`${' '.repeat(100)}✖ ${'t'.repeat(380)}${k} (1ms)`);
  lines.push('##[error]Process completed with exit code 1.');
  const before = process.memoryUsage().heapUsed;
  const t0 = Date.now();
  const out = extractErrors(step(lines), 40);
  const grew = process.memoryUsage().heapUsed - before;
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  assert.ok(grew < 64 * 1024 * 1024, `heap grew ${Math.round(grew / 1048576)} MB`);
  assert.ok(out.lines.length <= 40);
});

test('the summary forms come first in the share: lines shaped like a runner\'s, early in the step, never crowd out the real summary', () => {
  const forged = Array.from({length: 25}, (v, n) => `FAILED tests/fake_test.py::test_forged_${n} - assert 0`);
  const real = '=========================== short test summary info ============================';
  const out = extractErrors(step([...forged, ...noise(60), real, `FAILED ${ID} - AssertionError: assert False`, '##[error]Process completed with exit code 2.']), 40);
  assert.ok(out.lines.some((l) => l.failedTest && l.text === `FAILED ${ID} - AssertionError: assert False`), JSON.stringify(out.lines.filter((l) => l.failedTest).map((l) => l.text)));
});

test('node --test: its failing tests block is the one read when there is one, each test by its location', () => {
  const tail = ['\u25b6 suite a', '  \u2716 returns null (1.1ms)', '\u25b6 suite a (2ms)', '\u25b6 suite b', '  \u2716 returns null (1.2ms)', '\u25b6 suite b (2ms)',
    '\u2716 failing tests:', '', 'test at test/a.test.js:3:3', '\u2716 returns null (1.1ms)', '', 'test at test/b.test.js:9:3', '\u2716 returns null (1.2ms)'];
  const all = [...noise(80), ...tail, '##[error]Process completed with exit code 1.'];
  const out = extractErrors(step(all), 40);
  const heading = all.indexOf('\u2716 failing tests:');
  const named = out.lines.filter((l) => l.failedTest);
  assert.strictEqual(named.length, 2, JSON.stringify(named));
  assert.ok(named.every((l) => l.index > heading), JSON.stringify(named.map((l) => l.index)));
});

test('a pytest header after a short banner in the test\'s own output is still in its FAILURES section', () => {
  const tail = ['=================================== FAILURES ===================================', '______________ test_a ______________',
    'E   == some output ==', '=== captured line ===', '______________ test_b ______________', 'E   assert 0'];
  const out = over(tail);
  assert.strictEqual(marked(out).filter((t) => /test_[ab]/.test(t)).length, 2, JSON.stringify(marked(out)));
});

// (rules 8: Jest's ● is Jest's only after its FAIL <file> line in the same step)
test('another tool\'s bullet is no failed test and no error: systemctl\'s status, a ● before Jest\'s FAIL line, in another step', () => {
  const systemctl = ['● ssh.service - OpenBSD Secure Shell server', '     Loaded: loaded (/lib/systemd/system/ssh.service; enabled)', '     Active: active (running)'];
  let out = extractErrors(step([...noise(10), ...systemctl, 'Error: deploy failed', '##[error]Process completed with exit code 1.']), 40);
  assert.deepStrictEqual(marked(out), [], 'no failed test');
  assert.ok(!out.lines.some((l) => l.text.startsWith('● ssh.service') && l.kind !== 'tail'), 'no error');
  // (a ● before Jest's FAIL line: not Jest's; one after it: Jest's)
  out = extractErrors(step(['● a checklist item', 'FAIL src/a.test.js', '  ● suite › breaks', '##[error]Process completed with exit code 1.']), 40);
  assert.deepStrictEqual(marked(out), ['  ● suite › breaks']);
  // (Jest's FAIL line in another step: not this one's)
  out = extractErrors([{name: 'Run jest', lines: ['FAIL src/a.test.js']}, {name: 'Run deploy', lines: ['● web.service - the web', 'Error: down', '##[error]Process completed with exit code 1.']}], 40);
  assert.deepStrictEqual(marked(out), []);
  // (unittest's FAIL: and go's --- FAIL: are no Jest FAIL line)
  out = extractErrors(step(['FAIL: test_x (tests.T)', '● a bullet', '--- FAIL: TestY (0.01s)', '● another', '##[error]Process completed with exit code 1.']), 40);
  assert.ok(!marked(out).some((t) => t.includes('●')), JSON.stringify(marked(out)));
});

test('a FAIL line is Jest\'s only when it names a JavaScript or TypeScript file: go\'s package line, nextest\'s, a shell check\'s are not', () => {
  for (const fail of ['FAIL\tgithub.com/acme/x\t0.012s', 'FAIL\tgithub.com/acme/x [build failed]', 'FAIL [   0.004s] crate::test', 'FAIL check 3']) {
    const out = extractErrors(step([fail, '● web.service - the web', '##[error]Process completed with exit code 1.']), 40);
    assert.ok(!marked(out).some((t) => t.includes('●')), `${fail}: ${JSON.stringify(marked(out))}`);
    assert.ok(!out.lines.some((l) => l.text.startsWith('● web.service') && l.kind !== 'tail'), `${fail}: no error`);
  }
  // (Jest's, with a project name before its file)
  const out = extractErrors(step([' FAIL  web  src/a.test.tsx', '  ● suite › breaks', '##[error]Process completed with exit code 1.']), 40);
  assert.deepStrictEqual(marked(out), ['  ● suite › breaks']);
});

test('Jest\'s own top-level errors, printed before any file, are errors (no failed test)', () => {
  const lines = ['● Multiple configurations found:', '    * /repo/jest.config.js', '    * `jest` key in /repo/package.json', ...Array.from({length: 20}, (_, i) => `filler ${i}`), '##[error]Process completed with exit code 1.'];
  const out = extractErrors(step(lines), 40);
  assert.ok(out.lines.some((l) => l.text === '● Multiple configurations found:' && l.kind === 'error'), JSON.stringify(out.lines.map((l) => [l.text, l.kind])));
  assert.deepStrictEqual(marked(out), []);
});

test('under a parallel runner\'s tags, Jest\'s FAIL line is its own tag\'s: another task\'s bullet is not Jest\'s', () => {
  const out = extractErrors(step(['web:test: FAIL src/a.test.ts', 'deploy:run: ● api.service - api', 'web:test: ● suite › breaks', '##[error]Process completed with exit code 1.']), 40);
  assert.deepStrictEqual(marked(out), ['web:test: ● suite › breaks']);
  assert.ok(!out.lines.some((l) => l.text.includes('api.service') && l.kind !== 'tail'), 'no error');
});

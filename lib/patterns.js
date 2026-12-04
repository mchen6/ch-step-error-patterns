'use strict';
// The few lines that matter from one failed job, out of ch-step-log-clean's
// steps. A pure function of its input.
//
// Kinds, in priority order:
//   exit    "Process completed with exit code N", N > 0: the line that marks
//           the failing step;
//   error   a ##[error] line, an error or exception name (TypeError,
//           IllegalStateException), the word "error" where tools print it as
//           a verdict (at the start of a line, "npm error", "error:",
//           "error[E0308]:", "error TS2304", ESLint's "3:5  error", tsc's
//           "Found 2 errors"; not console.error or a file
//           called error.test.js), "ERROR", FAIL/FAILED, panic:, a Rust
//           thread's "panicked at", fatal:, TAP's "not ok" (not with # SKIP
//           or # TODO), node --test's ✖, Jest's ● (after its FAIL <file>
//           line, or its own top-level errors); never a passing test's
//           line, an error's name in a file name or a coverage row, npm's
//           warnings or a count of zero errors (PASSED, below);
//   assert  one of those that says Assertion or Expected, or "expected …"
//           with to, but, got, received or actual (not tsc's "';' expected"),
//           Jest's expect(…), Expected: and Received: lines, and the
//           details below (markDetails): a failed go test's indented lines,
//           a Rust panic's message;
//   error   also the lines indented under a FAIL naming a file and line (at
//           most three), its message;
//   stack   a stack frame (JavaScript "  at …", Python '  File "…"'), never an
//           error itself whatever it names: the first two within ten lines
//           after an error or assertion, and for a Python traceback its head
//           and its two innermost frames (Python prints the raising frame
//           last); ESLint's file line above an error row, rustc's --> line;
//   tail    when fewer than five of the failing step's lines matched (other
//           steps' matches do not count): the last fifteen lines of the
//           failing step (or of the last step that ran a command).
// failingStep comes from the jobs API's step conclusions when they are given
// and can be matched to the log's steps: the first step whose conclusion is
// failure (a continue-on-error step's conclusion is success), matched by name,
// else by position among the steps that ran commands. Otherwise from the log:
// the step holding the last exit line, else the last step with an error line,
// else null.

const {valueBlocks, screenBlock, reads, isWord, WITHHELD, LINE_WITHHELD} = require('./values');

// JSON log records and other noise (rules 2; dogfood of run 43497750749,
// the reviewer, 2026-11-13), before any line is classified:
//   - a JSON log record (bunyan, pino: an object with a level, a number or
//     a name) below warn (40) is dropped, from the matches and the tail; at
//     warn or above it is its `e` (or `err`), its message when that is an
//     error object, else its `msg`; at error (50) or above it is an error
//     whatever it says;
//   - records in one step that are the same apart from pid, time and the
//     like (the same level and text) are one line, the first, whose
//     `repeats` says how many there were (never in its text: the failure
//     signature is made from the text);
//   - a record is an object with a level, a time and its text in msg,
//     message, e or err (bunyan, pino); any other is an ordinary line;
//   - a stack frame in Node's own code (node:internal) is skipped, and does
//     not use up the frames an error gets;
//   - JSON embedded in a picked line is cut to 200 characters.
// `rules` names this version in the output: the failure signature is made
// from these lines, so a scenario that caches signatures can tell an
// extraction made by other rules.
// (rules 3: passing lines, the details kept beside a verdict, the tail decided
// by the failing step's own matches -- the final pass on the packs)
// (rules 4: a test runner's marks read through a parallel runner's tag, a
// skipped test's mark, and Rust's panic line with a thread id)
// (rules 5: a FAIL naming a file and line keeps the lines indented under it
// -- they reach the signature, so a cache keyed on these rules is rebuilt)
// (rules 6: a line naming a failed test is kept before the other errors, one
// per test, at most half the budget -- failedTestLines; a pytest header naming
// one is taken in as an error line, so a log that fitted the budget may now
// be truncated by one, and the signature made from the lines changes)
// (rules 7: the lines pass the same screen as details, in runs of
// neighbouring lines, before any cut -- a value withheld reaches the
// signature as <withheld>, so a cache keyed on these rules is rebuilt)
// (rules 8: Jest's ● is Jest's only after its FAIL <file> line in the same step -- another tool's bullet (systemctl's
// status, a checklist) is no error and names no failed test, so the lines kept, and the signature, change)
// (rules 9: a step's name is screened as a line is -- failingStep, each line's step, details' step -- and a pack
// that signs the name signs the screened one, so a cache keyed on these rules is rebuilt)
// (rules 10: in a step where mocha ran and a test failed, a passing test's own output -- a line between two
// passing marks of one runner -- is counted, not kept (passingOutput), so the lines kept change and a cache
// keyed on these rules is rebuilt)
const RULES = 10;
const LEVELS = {trace: 10, debug: 20, info: 30, warn: 40, warning: 40, error: 50, fatal: 60};
const WARN = 40;
const ERROR_LEVEL = 50;
const INTERNAL_FRAME = /^\s*at\s(?:.*\()?node:internal\//;
// Every line at most LINE_MAX characters, cut with … (the reviewer,
// 2026-11-13): in what is taken in, before any pattern runs, and in what is
// given back. ch-step-redact gives back lines of this bound (masked, then
// cut), from ch-step-log-clean's lines of at most 20000.
const LINE_MAX = 500;
// A step's name given back at most NAME_MAX characters (ch-step-log-clean
// cuts the names it reads to the same bound).
const NAME_MAX = 200;
const cutName = (t) => cutTo(t, NAME_MAX);
// Cut with …, never between the halves of a surrogate pair.
const cutLine = (t) => cutTo(t, LINE_MAX);
// A screened line cut (a withheld mark is longer than what it hides): a mark
// the cut would split is kept whole, the text before it cut shorter, so the
// line still says a value was withheld. bounded: cut to `max` characters, the
// … included; keepingMark: cut after `end` characters, as cutJson does.
const MARKS = [LINE_WITHHELD, WITHHELD];
// (the word that stands in a failed test's name while its line is screened:
// one the screen reads)
const NAME_STANDIN = 'testname';
function splitMark(text, at) {
  for (const mark of MARKS) {
    const from = text.lastIndexOf(mark, at);
    if (from >= 0 && from < at && from + mark.length > at) return {from, mark};
  }
  return null;
}
function rebound(text, max = LINE_MAX) {
  const bound = cutTo(text, max);
  if (bound === text) return bound;
  const split = splitMark(text, bound.length - 1);   // (where … stands)
  return split == null ? bound : `${cutTo(text.slice(0, split.from), max - split.mark.length - 1).replace(/\u2026$/, '')}${split.mark}\u2026`;
}
function keepingMark(text, end) {
  const split = splitMark(text, end);
  return split == null ? `${text.slice(0, end)}\u2026` : `${text.slice(0, split.from)}${split.mark}\u2026`;
}
function cutTo(t, max) {
  if (t.length <= max) return t;
  let end = max - 1;
  const c = t.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return `${t.slice(0, end)}…`;
}
// Mocha's numbered failures, in its summary: "  1) suite title", the test's
// title on the lines below, then its error ("TypeError: …"). The title and
// the error are paired, and ranked above the generic matches, so a test's
// failure survives a noisy log.
// The title's lines and the error are indented deeper than the title, and
// the error line starts with an error's name; anything else ends the look.
const MOCHA_TITLE = /^(\s+)(\d+)\) \S/;
const MOCHA_LOOKAHEAD = 8;
const MOCHA_STOP = /^\s*(?:[✔✓]|\d+\) )/;
const MOCHA_ERROR = /^\s*(?:[A-Za-z_$][\w$]*(?:Error|Exception)|Error)\b/;
const indentOf = (t) => t.length - t.trimStart().length;
// A passing test's own output (rules 10). Under mocha's spec reporter a test's
// output comes before its mark (✔ or ✓, √ on Windows, when it passed; "N) title"
// when it failed), so a line strictly between two passing marks of one runner
// (one parallel runner's tag) is the later passing test's own output, printed
// on purpose by a suite testing its own error handling -- it spent the budget
// the failure needs (the dogfood of countinghouse run 46288399178). Read only
// for a runner whose mocha run failed: its "N passing (…)" count and a
// "N failing" one under the same tag. A passing mark is mocha's only when its
// run's counts account for it: walking back from a "N passing (…)" line, its N
// latest passing marks of that runner, never more than an enclosing count left
// (a count a test printed), and none past another runner's summary; any other
// (a run that ended without its counts, another runner's) is no passing mark,
// so a line next to it is kept. A failure's mark, a failing hook's ("N) "before
// each" hook for …"), another runner's failure mark and a run's counts are no
// passing marks either: a failed test's own lines, printed before its mark or
// after it, stay. Under mocha --parallel a file's output comes before all of its
// marks, which are printed when the file ends, after its suite's title: a line
// with a suite title (an unmatched line indented less than the next passing
// mark) between it and that mark is not that mark's test's, and is kept.
const MOCHA_PASS = /^\s*[✔✓√] \S/;
const MOCHA_STOP_MARK = /^\s*(?:\d+\) \S|\d+ (?:passing|failing|pending)\b|[✖✕×] |not ok\b)/;
const MOCHA_PASSING = /^\s*(\d+) passing \(/;
const MOCHA_FAILING = /^\s*[1-9]\d* failing\b/;
// (another runner's summary: node --test's, TAP's, Jest's)
const OTHER_SUMMARY = /^\s*(?:ℹ tests \d|# tests \d|Tests:\s+\d)/;
// texts, skipped and kinds: the step's; tagAt(i): the runner's tag of the line
// at position i, a record merged into an earlier copy's included (null for a
// line left out). -> the positions of the step's passing tests' own output (a
// Set; none when no runner's mocha run failed)
function passingOutputOf(texts, skipped, kinds, tagAt) {
  const out = new Set();
  const body = texts.map((t, i) => (skipped[i] ? null : bodyOf(t)));
  const tags = texts.map((t, i) => tagAt(i));
  // (the runners whose own counts say their run failed)
  const passed = new Set();
  const failed = new Set();
  body.forEach((t, i) => {
    if (t === null) return;
    if (MOCHA_PASSING.test(t)) passed.add(tags[i]);
    if (MOCHA_FAILING.test(t) && passed.has(tags[i])) failed.add(tags[i]);
  });
  if (failed.size === 0) return out;
  const marks = new Array(texts.length).fill(null);
  const budget = new Map(); // a runner's tag -> its passing marks its counts still account for
  for (let i = texts.length - 1; i >= 0; i--) {
    if (body[i] === null || !failed.has(tags[i])) continue;
    const counted = MOCHA_PASSING.exec(body[i]);
    if (counted !== null) {
      const left = budget.get(tags[i]) || 0;
      budget.set(tags[i], left > 0 ? Math.min(left, Number(counted[1])) : Number(counted[1]));
    }
    if (OTHER_SUMMARY.test(body[i])) budget.set(tags[i], 0);
    if (MOCHA_PASS.test(body[i])) {
      const left = budget.get(tags[i]) || 0;
      marks[i] = left > 0 ? 'pass' : 'stop';
      if (left > 0) budget.set(tags[i], left - 1);
    } else if (MOCHA_STOP_MARK.test(body[i])) {
      marks[i] = 'stop';
    }
  }
  // (a suite's title: a line indented less than the next passing mark,
  // whatever it says. Under --parallel a file's output comes before its
  // suite's title, so a line above a title is not the next mark's test's,
  // and is kept; a line below one is the next test's own, as it is in a
  // serial run. A file of tests outside any describe prints no title: there
  // the next mark's smaller indent is the boundary, and the lines before it
  // are kept)
  const title = new Array(texts.length).fill(false);
  const after = new Array(texts.length).fill(null);
  const next = new Map(); // a runner's tag -> {mark, indent} of its next mark; mark 'title' above a suite's title
  for (let i = texts.length - 1; i >= 0; i--) {
    if (tags[i] === null || !failed.has(tags[i])) continue;
    if (marks[i] !== null) { next.set(tags[i], {mark: marks[i], indent: indentOf(body[i])}); continue; }
    const n = next.get(tags[i]);
    after[i] = n == null ? null : n;
    if (body[i] !== null && n != null && n.mark === 'pass' && !FRAME.test(body[i]) &&
      body[i].trim() !== '' && indentOf(body[i]) >= 2 && indentOf(body[i]) < n.indent) {
      title[i] = true;
      next.set(tags[i], {mark: 'title', indent: n.indent});
    }
  }
  const last = new Map(); // a runner's tag -> {mark, indent, titled} of its last mark; titled once a title follows it
  for (let i = 0; i < texts.length; i++) {
    if (tags[i] === null || !failed.has(tags[i])) continue;
    if (marks[i] !== null) { last.set(tags[i], {mark: marks[i], indent: indentOf(body[i]), titled: false}); continue; }
    const b = last.get(tags[i]);
    if (b == null) continue;
    if (title[i]) b.titled = true;
    const a = after[i];
    if (b.mark === 'pass' && a != null && a.mark === 'pass' && (a.indent >= b.indent || b.titled)) out.add(i);
  }
  return out;
}
const EMBEDDED_JSON = /\{\\?"/;
const JSON_KEEP = 200;

// A record's text is its first non-empty line: an `e` may be a whole stack.
const textOf = (v) => {
  if (typeof v !== 'string') return null;
  const line = v.split(/\r?\n/).find((l) => l.trim() !== '');
  return line === undefined ? null : line;
};

// The top-level members of a JSON object's text that may be cut short:
// {key: value} for a string (as far as it goes), a number, or, `depth`
// levels down, an object's own members; anything else is skipped whole,
// nested members included. Linear in the text.
const ESCAPES = {n: '\n', t: '\t', r: '\r', b: '\b', f: '\f'};
function membersOf(t, start, depth) {
  const out = {};
  let i = start;
  if (t[i] !== '{') return out;
  i++;
  const readString = () => {   // at a '"': -> {s, done}
    let s = '';
    i++;
    while (i < t.length) {
      const c = t[i];
      if (c === '"') { i++; return {s, done: true}; }
      if (c === '\\') {
        const n = t[i + 1];
        if (n === undefined) break;
        if (n === 'u') {
          const hex = t.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) { i = t.length; break; }
          s += String.fromCharCode(parseInt(hex, 16));
          i += 6;
          continue;
        }
        s += ESCAPES[n] !== undefined ? ESCAPES[n] : n;
        i += 2;
        continue;
      }
      s += c;
      i++;
    }
    return {s, done: false};
  };
  const skipValue = () => {
    let level = 0;
    while (i < t.length) {
      const c = t[i];
      if (c === '"') { readString(); if (level === 0) return; continue; }
      if (c === '{' || c === '[') level++;
      else if (c === '}' || c === ']') {
        if (level === 0) return;
        level--;
        if (level === 0) { i++; return; }
      } else if (level === 0 && c === ',') return;
      i++;
    }
  };
  const blank = /\s/;
  while (i < t.length) {
    while (i < t.length && (blank.test(t[i]) || t[i] === ',')) i++;
    if (t[i] !== '"') break;
    const key = readString();
    if (!key.done) break;
    while (i < t.length && blank.test(t[i])) i++;
    if (t[i] !== ':') break;
    i++;
    while (i < t.length && blank.test(t[i])) i++;
    const c = t[i];
    if (c === '"') {
      const v = readString();
      out[key.s] = v.s;
      if (!v.done) break;
    } else if (c !== undefined && /[-\d]/.test(c)) {
      const m = /^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/.exec(t.slice(i, i + 40));
      if (m == null) break;
      out[key.s] = Number(m[0]);
      i += m[0].length;
    } else if (c === '{' && depth > 0) {
      out[key.s] = membersOf(t, i, depth - 1);
      skipValue();
    } else {
      skipValue();
    }
  }
  return out;
}

// A record cut by the line bound (it ends with …) is no longer JSON: its
// top-level members, read as far as they go, still name the level and its
// text (the same keys and order as a whole record's). -> the record as far
// as it goes, or null.
function partialRecord(t) {
  if (!t.endsWith('…')) return null;
  const o = membersOf(t, 0, 1);
  if (o.level === undefined || !['time', 'pid', 'hostname'].some((k) => Object.hasOwn(o, k))) return null;
  return {...o, time: o.time !== undefined ? o.time : true};
}

// -> null for a line that is not a JSON log record; {drop: true} for one
// below warn or with no text; else {text, error, key}.
// A logger's record's own message: its error's, else its msg or message,
// the first line that isn't blank. messageFieldOf names the field it is
// read from ('e', 'e.message', 'err', 'err.message', 'msg' or 'message'), so
// a pack that signs a record's message reads that same field from its own
// copy (its drift test runs both) -> field | null; messageOf -> text | null
const MESSAGE_FIELDS = ['e', 'e.message', 'err', 'err.message', 'msg', 'message'];
const fieldValue = (o, field) => field.split('.').reduce((v, k) => (v != null && typeof v === 'object' && !Array.isArray(v) ? v[k] : undefined), o);
function messageFieldOf(o) {
  const ek = o.e != null ? 'e' : 'err';
  const e = o[ek];
  if (textOf(e) != null) return ek;
  if (e != null && typeof e === 'object' && textOf(e.message) != null) return `${ek}.message`;
  if (textOf(o.msg) != null) return 'msg';
  if (textOf(o.message) != null) return 'message';
  return null;
}
function messageOf(o) {
  const field = messageFieldOf(o);
  return field == null ? null : textOf(fieldValue(o, field));
}
function logRecord(line) {
  const t = line.trim();
  if (!t.startsWith('{') || !(t.endsWith('}') || t.endsWith('…'))) return null;
  let o;
  try { o = JSON.parse(t); } catch { o = partialRecord(t); }
  if (o == null || typeof o !== 'object' || Array.isArray(o)) return null;
  const level = typeof o.level === 'string' ? LEVELS[o.level.toLowerCase()] : o.level;
  if (!Number.isFinite(level)) return null;
  // A logger's record has a time and its text where loggers put it; any
  // other object with a level (a test's result, a config dump) is a line.
  if (o.time == null || !['msg', 'message', 'e', 'err'].some((k) => Object.hasOwn(o, k))) return null;
  if (level < WARN) return {drop: true};
  const field = messageFieldOf(o);
  const text = field == null ? null : textOf(fieldValue(o, field));
  if (text == null) return {drop: true};
  return {text, field, error: level >= ERROR_LEVEL, key: `${level >= ERROR_LEVEL}:${text}`};
}

// One step's lines: {text, error, count}, a JSON record reduced to its
// text, or null for a line left out (a record dropped, or a repeat within
// the step, counted on its first). The count is not in the text: the failure
// signature is made from the text, and must not change with how many
// processes logged the same record.
function normalise(lines) {
  const first = new Map(); // key -> the first record's entry
  return lines.map((line, index) => {
    const r = logRecord(line);
    if (r == null) return {text: line, error: false, count: 1, at: [index]};
    if (r.drop === true) return null;
    const seen = first.get(r.key);
    if (seen != null) { seen.count++; seen.at.push(index); return null; }
    // (at: where each copy sat, for a passing test's own output, rules 10)
    const entry = {text: r.text, error: r.error, count: 1, field: r.field, at: [index]};
    first.set(r.key, entry);
    return entry;
  });
}

// A picked line with JSON in it: the JSON cut to JSON_KEEP characters (a
// screened line's: a withheld mark the cut would split kept whole).
function cutJson(text) {
  const at = text.search(EMBEDDED_JSON);
  if (at === -1 || text.length - at <= JSON_KEEP) return text;
  // A plain …: a count of what was cut would change the failure signature
  // whenever the JSON's length did.
  return keepingMark(text, at + JSON_KEEP);
}

// The text a pack signs for a kept line, unscreened, from its own copy of
// the line the part was handed and the line's source (the field a logger's
// record was read from, or none): the line NFC-normalised -- a record by
// that field of the whole line, never its time -- cut plainly (any JSON to
// JSON_KEEP after its start, the line to LINE_MAX; never between a
// surrogate pair's halves). The part never sends it: a pack makes it
// itself, and its drift test holds its copy to this one. -> text | null (a
// record that isn't one whole, or lacks that field: the pack signs the text
// shown)
function signTextOf(raw, field) {
  let text = String(raw).normalize('NFC');
  if (field != null) {
    if (!MESSAGE_FIELDS.includes(field)) return null;
    let o;
    try { o = JSON.parse(text.trim()); } catch { return null; }
    if (o == null || typeof o !== 'object' || Array.isArray(o)) return null;
    text = textOf(fieldValue(o, field));
    if (text == null) return null;
  }
  const at = text.search(EMBEDDED_JSON);
  if (at !== -1 && text.length - at > JSON_KEEP) {
    let end = at + JSON_KEEP;
    const c = text.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end--;
    text = `${text.slice(0, end)}\u2026`;
  }
  return cutLine(text);
}

const API_SETUP = /^(?:Set up job|Complete job)$|^Post /;
const isLogCommandStep = (name) => name !== '(top)' && name !== 'Post job cleanup';

// -> the index in steps of the failed step the conclusions name, or null.
function failedFromConclusions(steps, stepConclusions) {
  if (!Array.isArray(stepConclusions)) return null;
  const ran = stepConclusions.filter((c) => c.conclusion !== 'skipped' && !API_SETUP.test(c.name));
  const k = ran.findIndex((c) => c.conclusion === 'failure');
  if (k === -1) return null;
  // By name: the failed step is the j-th of the steps with its name.
  const j = ran.slice(0, k).filter((c) => c.name === ran[k].name).length;
  const named = steps.map((s, i) => i).filter((i) => steps[i].name === ran[k].name);
  if (named.length > j) return named[j];
  const logSteps = steps.map((s, i) => i).filter((i) => isLogCommandStep(steps[i].name));
  return logSteps.length === ran.length ? logSteps[k] : null;
}

const EXIT = /Process completed with exit code [1-9]\d*/;
const ERROR = /^##\[error\]|\b(?:[A-Z][A-Za-z]*)?(?:Error|Exception)\b(?!\.\w|\s*\|)|^\s*thread '.*'(?: \(\d+\))? panicked at |^\s*(?:npm\s+)?error\b|^\s*npm\s+ERR!|(?<!\.)\berror(?:\[\w+\])?:|\berror\s+[A-Z]+\d+|^\s*\d+:\d+\s+error\b|\bFound [1-9]\d* errors?\b|\bERROR\b|\bFAIL(?:ED)?\b|\b(?:panic|fatal):|^\s*not ok\b|^\s*✖/;
// Jest's ● (a failed test, or a suite that could not run): Jest's only where its FAIL <file> line -- a JavaScript or
// TypeScript file, after an optional project name -- came before it in the step, under the same runner tag
// (JEST_FILE: never unittest's FAIL:, go's FAIL <package> or --- FAIL:, nextest's FAIL [time]), else any tool's
// bullet; Jest's own top-level errors (JEST_TOP), printed before any file, are errors all the same
const JEST_BULLET = /^\s*●/;
const JEST_FILE = /^\s*FAIL\s+(?:\S+\s+)?\S+\.[cm]?[jt]sx?\b/;
const JEST_TOP = /^\s*● (?:Multiple configurations found|Validation Error)\b/;
const JEST_ASSERT = /^\s*expect\(|^\s*(?:Expected|Received)(?: [\w ]+)?:/;
const TAP_DIRECTIVE = /^\s*not ok\b.*#\s*(?:SKIP|TODO)\b/i;
const ASSERT = /Assertion|\bExpected\b|\bexpected\b(?=.*\b(?:to|but|got|received|actual)\b)/;
const TRACEBACK = /^\s*Traceback \(most recent call last\):/;
const FRAME = /^\s+at\s|^\s+File "/;
const FRAME_WINDOW = 10;
const FRAMES_PER_ERROR = 2;
const TAIL_BELOW = 5;
const TAIL_LINES = 15;
const TRACEBACK_MAX = 200;
// Over maxLines: the exit line first, then errors, assertions and frames
// together in log order (a frame explains the error beside it), the tail last.
const RANK = {exit: 0, failure: 0.5, error: 1, assert: 1, stack: 1, tail: 2};

// A runner's line naming a failed test: kept before the other errors over
// the budget, so the failing test's name is never cut for errors passing
// tests log on purpose (a suite testing its own error handling logs
// hundreds). Read through a parallel runner's tag (untagged). For each test,
// the line of the lowest preference is its one line: pytest's summary line
// (FAILED or ERROR <id> - <message>) before its -v line (<id> FAILED, with
// a [ N%] or [ N/M] progress; xdist's [gwN] [ N%] FAILED <id>), before its
// section header (____ name ____, Class.test for a class's test), which is
// read only inside the FAILURES or ERRORS section (-rA's PASSES headers and
// tox's ____ summary ____ name none) and is that id's when one failed id has
// its name. go's --- FAIL:, unittest's FAIL: and ERROR: under its ==== rule,
// cargo's test <name> ... FAILED, node --test's ✖ (not its "✖ failing
// tests:" heading, nor ESLint's "✖ N problems"), Jest's ● after its FAIL
// <file> line (not ● Console nor its warnings; each "Test suite failed to
// run" its own) and TAP's not ok
// (not a # SKIP or # TODO one) name a test once. Mocha's numbered failures
// are ranked by their own pairing (failure).
const PYTEST_ID = String.raw`([^\s\[]+::[^\s\[]+(?:\[.*?\])?)`;
// (an id's name as pytest's header says it: Class.test[params])
const pytestName = (id) => id.replace(/^[^[]*/, (head) => head.split('::').slice(1).join('.'));
const JEST_NAMED = /^\s*● (?!Console\s*$)(?!(?:Validation|Deprecation) Warning:)(\S.*?)\s*$/;
const NAMED_FAILURE = [
  [new RegExp(String.raw`^(?:FAILED|ERROR) ${PYTEST_ID}(?: - .*)?$`), 0, (id) => `pytest ${id}`],
  [new RegExp(String.raw`^${PYTEST_ID} FAILED(?:\s+\[\s*\d+(?:%|\/\d+)\])?\s*$`), 1, (id) => `pytest ${id}`],
  [new RegExp(String.raw`^(?:\[gw\d+\]\s+)?\[\s*\d+(?:%|\/\d+)\]\s+FAILED ${PYTEST_ID}\s*$`), 1, (id) => `pytest ${id}`],
  [/^\s*--- FAIL: (\S+)/, 0, (name) => `go ${name}`],
  [/^test (\S+) \.\.\. FAILED\s*$/, 0, (name) => `cargo ${name}`],
  [JEST_NAMED, 0, (name, index) => (name === 'Test suite failed to run' ? `jest ${index}` : `jest ${name}`)],
];
// (a subTest's failure: its parameters or message after the class)
const UNITTEST_FAIL = /^(?:FAIL|ERROR): (\S+ \([\w.]+\)(?: \(.*\)| \[.*\])?)\s*$/;
// node --test's ✖ and TAP's not ok, keyed by the suites or subtests around
// them (a leaf name is no test's own); node's "✖ failing tests:" list after
// the tree repeats tests the tree named, so it is not read
const NODE_FAIL = /^(\s*)✖ (?!failing tests:\s*$)(?!\d+ problems?\b)(\S.*?)(?:\s+\([\d.]+m?s\))?\s*$/;
const NODE_SUITE = /^(\s*)▶ (\S.*?)(?:\s+\([\d.]+m?s\))?\s*$/;
const NODE_LIST = /^\s*✖ failing tests:\s*$/;
const TAP_FAIL = /^(\s*)not ok (\d+)(?: -)? (?!.*#\s*(?:SKIP|TODO)\b)(\S.*?)\s*$/i;
const TAP_SUBTEST = /^(\s*)# Subtest: (.*?)\s*$/;
const UNITTEST_RULE = /^={20,}\s*$/;
const PYTEST_HEADER = /^_{3,} (\S(?:.*\S)?) _{3,}$/;
// (a setup or teardown error's header names its test so)
const PYTEST_PHASE = /^ERROR at (?:setup|teardown|call) of /;
// (a pytest banner is padded to the terminal's width: a short "=== x ===" in a
// test's own output is no banner, and does not end the FAILURES section)
const PYTEST_BANNER = /^={8,} (.*?) ={8,}$/;
// (the bounds a log a pull request writes can't push: a key's suites, each
// name in one, and the failed-test lines read in one step)
const KEY_SUITES = 8;
const KEY_NAME = 120;
const NAMED_PER_STEP = 500;
// (node --test's failing tests list: each test after its "test at <file:line>" line)
const NODE_AT = /^\s*test at (\S+)\s*$/;
// (the failed tests' lines kept first: at most this share of the budget, the
// failing step's first, the rest the errors in log order)
const NAMED_SHARE = 0.5;

// A failed test's own name on its runner's line, kept through the screen: a
// name the runner prints, never a value -- an identifier such as
// TestBase64URLEncode read as generated would sign two failed tests alike,
// so a new failure would read as recurring (the Fable high on the draft, 4).
// Only where the name is an identifier in its runner's own shape (go's Test,
// Fuzz, Example or Benchmark function; cargo's and pytest's identifiers
// joined by ::), and only the part before its runner's parameters (pytest's
// '[...]', go's subtest after '/'); a span of any other shape, or one whose
// stop character comes first, is kept by no one and screened as any text.
// node --test's title is free text (a title built from a table's data can
// hold a value), so it is screened as any line is (the re-check of the Fable
// high, 4). -> {start, end} in the line as it is (a run tag before the
// runner's own line counted), or null
const IDENT = String.raw`[A-Za-z_][A-Za-z0-9_]*`;
const PYTEST_NAME = new RegExp(String.raw`^[\w./-]+\.py(?:::${IDENT})+$`);
const TEST_NAMES = [
  [/^\s*--- FAIL: (\S+)/d, '/', /^(?:Test|Fuzz|Example|Benchmark)\w*$/],
  [/^test (\S+) \.\.\. FAILED\s*$/d, null, new RegExp(`^${IDENT}(?:::${IDENT})*$`)],
  [new RegExp(String.raw`^(?:FAILED|ERROR) ${PYTEST_ID}(?: - .*)?$`, 'd'), '[', PYTEST_NAME],
  [new RegExp(String.raw`^${PYTEST_ID} FAILED(?:\s+\[\s*\d+(?:%|\/\d+)\])?\s*$`, 'd'), '[', PYTEST_NAME],
  [new RegExp(String.raw`^(?:\[gw\d+\]\s+)?\[\s*\d+(?:%|\/\d+)\]\s+FAILED ${PYTEST_ID}\s*$`, 'd'), '[', PYTEST_NAME],
];
// The module a known message names (python's import, node's and
// TypeScript's resolution), kept as a test's name is: only in its
// ecosystem's identifier shape (python's dotted identifiers; an npm name,
// lower case, scoped or not, with a lower-case subpath), never a relative
// path, which is screened as any text. -> {start, end} | null
const MODULE_NAMES = [
  [/\bNo module named '([^']+)'/d, /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/],
  [/\bCannot find module '([^']+)'/d, /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:\/(?!\.{1,2}(?:\/|$))[a-z0-9._~-]+)*$/],
];
// (and it reads as a name: at most 64 characters and four digits, every part a letter
// first, at most 20 characters, two digits and two changes from lower to
// upper case (its letters read through any digits) -- h5py, oauth2, PyQt5 --
// and at most two parts that don't read as words (pymysql, kafkajs, grpc). So a hash, a UUID or a random token in a module name's shape is
// screened as any text; a short random token of letters only can still pass,
// as an identifier-shaped value does in a test's name)
const MODULE_NAME_MAX = 64;
const namePart = (p) => p.length <= 20 && /^[A-Za-z][A-Za-z0-9]*$/.test(p) && (p.match(/\d/g) || []).length <= 2 &&
  (p.replace(/\d/g, '').match(/[a-z][A-Z]/g) || []).length <= 2;
const readsAsName = (name) => {
  if (name.length > MODULE_NAME_MAX || (name.match(/\d/g) || []).length > 4) return false;
  const parts = name.split(/[@/._~-]+/).filter((p) => p !== '');
  if (!parts.every(namePart)) return false;
  // (a part the screen wouldn't read; a short one of letters only judged as
  // a word, since the screen reads any token under six characters)
  const unread = parts.filter((p) => !reads(p) || (p.length < 6 && /^[A-Za-z]+$/.test(p) && !isWord(p))).length;
  return unread <= 2;
};
function moduleNameSpan(text) {
  for (const [re, shape] of MODULE_NAMES) {
    const m = re.exec(text);
    if (m == null) continue;
    const [start, end] = m.indices[1];
    const name = text.slice(start, end);
    return shape.test(name) && readsAsName(name) ? {start, end} : null;
  }
  return null;
}
function testNameSpan(text) {
  const body = untagged(text);
  const off = text.length - body.length;
  for (const [re, stop, shape] of TEST_NAMES) {
    const m = re.exec(body.trimEnd());
    if (m == null) continue;
    let [start, end] = m.indices[1];
    if (stop != null) {
      const at = body.slice(start, end).indexOf(stop);
      // (the stop character first: there is no name before it)
      if (at === 0) return null;
      if (at > 0) end = start + at;
    }
    return shape.test(body.slice(start, end)) ? {start: off + start, end: off + end} : null;
  }
  return null;
}

// One step's failed tests -> [{key, index, pref, header?}], keys this step's,
// at most NAMED_PER_STEP. pref orders the share too: a summary form first --
// pytest's lines under its "short test summary info" banner, node --test's
// failing tests list -- then a runner's inline line, then a header. Where node
// --test's list is there, the tree's lines are not read (the list names each
// test by its location, so two of one leaf name are two).
function failedTestLines(texts, skipped) {
  const out = [];
  const tree = [];
  let section = null;
  let before = null; // the line before, past blanks
  let nodeListed = false;
  let nodeAt = null;
  const suites = []; // [{indent, name}]: node's ▶ and TAP's # Subtest around a line
  const cut = (name) => (name.length > KEY_NAME ? name.slice(0, KEY_NAME) : name);
  const within = (indent) => {
    while (suites.length > 0 && suites[suites.length - 1].indent >= indent) suites.pop();
    return suites.slice(-KEY_SUITES).map((x) => x.name).join(' > ');
  };
  const add = (list, entry) => { if (out.length + tree.length < NAMED_PER_STEP) list.push(entry); };
  const jestTags = new Set(); // the runner tags under which Jest's FAIL <file> line came in this step
  texts.forEach((raw, index) => {
    if (skipped[index]) return;
    const text = untagged(raw).trimEnd();
    const jest = jestTags.has(tagOf(raw));
    if (JEST_FILE.test(text)) jestTags.add(tagOf(raw));
    const banner = PYTEST_BANNER.exec(text.trim());
    let m;
    if (banner != null) section = banner[1];
    else if ((m = PYTEST_HEADER.exec(text)) != null && (section === 'FAILURES' || section === 'ERRORS')) add(out, {header: cut(m[1].replace(PYTEST_PHASE, '')), index, pref: 3});
    else if ((m = UNITTEST_FAIL.exec(text)) != null && before != null && UNITTEST_RULE.test(before)) add(out, {key: `unittest ${cut(m[1])}`, index, pref: 1});
    else if ((m = NODE_SUITE.exec(text)) != null || (m = TAP_SUBTEST.exec(text)) != null) {
      const indent = m[1].length;
      // (a new tree, at the top, ends the failing tests list)
      if (indent === 0 && nodeListed && NODE_SUITE.test(text)) nodeListed = false;
      within(indent);
      suites.push({indent, name: cut(m[2])});
    } else if (NODE_LIST.test(text)) nodeListed = true;
    else if (nodeListed && (m = NODE_AT.exec(text)) != null) nodeAt = cut(m[1]);
    else if ((m = NODE_FAIL.exec(text)) != null) {
      if (nodeListed) { add(out, {key: `node at ${nodeAt == null ? index : nodeAt} ${cut(m[2])}`, index, pref: 0}); nodeAt = null; }
      else add(tree, {key: `node ${within(m[1].length)} > ${cut(m[2])}`, index, pref: 1});
    } else if ((m = TAP_FAIL.exec(text)) != null) add(out, {key: `tap ${within(m[1].length)} > ${m[2]} ${cut(m[3])}`, index, pref: 1});
    else {
      for (const [re, pref, keyOf] of NAMED_FAILURE) {
        if (re === JEST_NAMED && !jest) continue;
        const named = re.exec(text);
        if (named == null) continue;
        // (pytest's summary line under its summary banner first)
        const p = pref === 0 && section === 'short test summary info' ? 0 : pref + 1;
        add(out, {key: keyOf(cut(named[1]), index), index, pref: p});
        break;
      }
    }
    if (text.trim() !== '') before = text;
  });
  // (the tree's lines only where no failing tests list named any)
  if (!out.some((e) => e.key != null && e.key.startsWith('node at '))) for (const e of tree) out.push(e);
  return out;
}

// A test runner's passing line (mocha's and node --test's ✔, ✓; go test's
// === RUN and --- PASS:; Jest's PASS; go's and TAP's ok; pytest -v's trailing
// PASSED): what it names is a test that passed, whatever it says ("✔ retries
// (was: TypeError)", "--- PASS: TestParseError"). An error's name followed by
// a file extension or a table bar is a file or a coverage row (ERROR's
// lookahead); npm's warnings (warn, npm 9's WARN) and a bare count of zero
// errors (NOT_AN_ERROR) are no errors either, nor is tsc's "Found 0 errors"
// (ERROR counts from 1) (the final pass on the packs, A5). PASSED also takes
// cargo's and unittest's test lines ending "... ok"; its pytest forms are
// pytest's own (a node id, ::, then PASSED; xdist's [gwN] [ N%] PASSED), so a
// summary ending in PASSED is still read. npm's own lines (npm error, npm 6-9's
// npm ERR!) are errors but never keep the failing step's tail out (TAIL_BELOW
// counts none of them): npm's closing block of 5-10 lines follows a script's
// own message, often one nothing matches; the line naming npm's log file
// (a timestamp in its name) is none.
const PASSED = /^\s*(?:[✔✓\ufe63]|=== (?:RUN|PAUSE|CONT|NAME)\s|--- (?:PASS|SKIP):|PASS\s|ok\s)|^\S+::.*\sPASSED(?:\s+\[\s*\d+(?:%|\/\d+)\])?\s*$|^\s*(?:\[gw\d+\]\s+)?(?:\[\s*\d+(?:%|\/\d+)\]\s+)?PASSED\s+\S+::|^\s*test .+ \.\.\. ok\s*$|^\S+ \([\w.]+\) \.\.\. ok\s*$/;
const NOT_AN_ERROR = /^\s*npm\s+warn\b|^\s*0\s+Errors?(?:\(s\))?\s*$|^\s*npm\s+(?:error|ERR!)\s+(?:A complete log of this run\b|\S*[\\/]_logs[\\/])/i;
const NPM_LINE = /^\s*npm\s+(?:error|ERR!)/i;
// (unittest -v with a docstring: the test's id, then the docstring's first
// line ending "... ok")
const UNITTEST_ID = /^\S+ \([\w.]+\)\s*$/;
const ENDS_OK = /\s\.\.\.\s+ok\s*$/;
// (A8) The line that says what failed, kept beside its verdict however many
// verdicts the step has:
//   - go test: a failed test's indented lines, at most five each: in go test
//     -v those after its === RUN, === CONT or === NAME line (the test whose
//     output follows; with t.Parallel the tests' lines interleave), and
//     those right after its --- FAIL: ('assert');
//   - ESLint stylish: the file line above an error row ('stack');
//   - rustc: the --> line within three lines after an error ('stack');
//   - a Rust panic ('error', "thread '…' panicked at"): its message, the lines
//     after it up to a blank line, a note:, a stack backtrace: or the next
//     test's ---- header, at most five ('assert').
// A verdict is an 'error' or an 'assert' line (ESLint's "Expected
// indentation" row is one).
const GO_RUN = /^\s*=== (RUN|CONT|NAME)\s+(\S+)/;
const GO_END = /^\s*--- (FAIL|PASS|SKIP): (\S+)/;
const GO_DETAIL = /^\s{4,}\S/;
const GO_MARK = /^\s*(?:===|---) /;
const ESLINT_ROW = /^\s*\d+:\d+\s+(?:error|warning)\b/;
const ESLINT_ERROR_ROW = /^\s*\d+:\d+\s+error\b/;
const FILE_LINE = /^\S.*\.[A-Za-z0-9]{1,10}$/;
const RUSTC_ERROR = /^error(?:\[\w+\])?:/;
const RUSTC_AT = /^\s*--> \S/;
const RUSTC_AT_WITHIN = 3;
const PANIC = /^\s*thread '.*'(?: \(\d+\))? panicked at /;
const PANIC_END = /^\s*$|^note: |^---- |^stack backtrace:/;
const DETAIL_MAX = 5;
// A FAIL naming a file and line (`FAIL docs/x.md:339`): the lines indented
// under it are its message, at most FAIL_DETAIL_MAX of them (jest's
// `FAIL src/x.test.ts` names no line, go's and pytest's forms differ: none of
// them is this)
// (a file: a name with an extension holding a letter, never a URL or host:port)
const FAIL_FILE_LINE = /^(\s*)FAIL\s+(?!\S*:\/\/)\S*\.[A-Za-z][A-Za-z0-9]{0,9}:\d+\s*$/;
const FAIL_DETAIL_MAX = 3;

// (A8) Marks, in one step, the lines that say what failed beside a verdict
// (above). Linear: each line is looked at a bounded number of times.
function markDetails(texts, kinds, skipped) {
  const mark = (j, kind) => { if (kinds[j] === null) kinds[j] = kind; };
  const verdict = (i) => kinds[i] === 'error' || kinds[i] === 'assert';
  const goDetails = new Map(); // go test name -> its detail lines so far
  let goCurrent = null;        // the test whose output follows
  let fileLine = -1;           // ESLint: the file line the rows below belong to
  for (let i = 0; i < texts.length; i++) {
    if (skipped[i]) continue;
    const text = texts[i];
    const run = GO_RUN.exec(text);
    const end = run == null ? GO_END.exec(text) : null;
    if (run != null) {
      goCurrent = run[2];
      if (run[1] === 'RUN' || !goDetails.has(goCurrent)) goDetails.set(goCurrent, []);
    } else if (end != null) {
      const details = goDetails.get(end[2]);
      goDetails.delete(end[2]);
      if (goCurrent === end[2]) goCurrent = null;
      if (end[1] === 'FAIL' && verdict(i)) {
        for (const j of details || []) mark(j, 'assert');
        for (let j = i + 1, n = 0; j < texts.length && n < DETAIL_MAX; j++) {
          if (skipped[j]) continue;
          if (!GO_DETAIL.test(texts[j]) || GO_MARK.test(texts[j])) break;
          mark(j, 'assert');
          n++;
        }
      }
    } else if (goCurrent !== null && GO_DETAIL.test(text)) {
      const details = goDetails.get(goCurrent);
      if (details.length < DETAIL_MAX) details.push(i);
    }
    if (ESLINT_ROW.test(text)) {
      if (fileLine !== -1 && verdict(i) && ESLINT_ERROR_ROW.test(text)) mark(fileLine, 'stack');
    } else if (text.trim() !== '') {
      fileLine = FILE_LINE.test(text) ? i : -1;
    }
    const failed = verdict(i) ? FAIL_FILE_LINE.exec(text) : null;
    if (failed != null) {
      const under = failed[1].length;
      for (let j = i + 1, n = 0; j < texts.length && n < FAIL_DETAIL_MAX; j++) {
        if (skipped[j]) continue;
        if (texts[j].trim() === '' || indentOf(texts[j]) <= under || verdict(j)) break;
        // (an error line, not an assertion: no value block starts at it,
        // unless the line is itself a verdict, as it was before)
        mark(j, 'error');
        n++;
      }
    }
    if (verdict(i) && RUSTC_ERROR.test(text)) {
      for (let j = i + 1, seen = 0; j < texts.length && seen < RUSTC_AT_WITHIN; j++) {
        if (skipped[j]) continue;
        seen++;
        if (RUSTC_AT.test(texts[j])) { mark(j, 'stack'); break; }
      }
    }
    if (verdict(i) && PANIC.test(text)) {
      for (let j = i + 1, n = 0; j < texts.length && n < DETAIL_MAX; j++) {
        if (skipped[j]) continue;
        if (PANIC_END.test(texts[j])) break;
        mark(j, 'assert');
        n++;
      }
    }
  }
}

// A parallel runner's tag before a line ("[a.test.js] ", "[0] ", docker
// compose's "web-1  | ", turbo's "pkg:test: "). It is read through only when
// what follows is a test runner's own mark, so "[ERROR] x" stays as it is.
// (never file.js:12:, whose second part is a number)
const RUN_TAG = /^(?:\[[^\]]{1,80}\]|[\w@.\/-]{1,60} +\||[\w@.\/-]{1,60}:(?!\d)[\w.-]{1,40}:) ?/;
// (in a value block, a bracket holding a list or a time is the line's text,
// and so is a bare [1])
const blockTag = (text) => {
  const m = RUN_TAG.exec(text);
  if (m == null || !m[0].startsWith('[')) return m;
  const inner = m[0].trim().slice(1, -1);
  return /[,:\s]/.test(inner) || (/^\d+$/.test(inner) && text.slice(m[0].length).trim() === '') ? null : m;
};
const tagOf = (text) => { const m = blockTag(text); return m == null ? '' : m[0].trim(); };
const bodyOf = (text) => { const m = blockTag(text); return m == null ? text : text.slice(m[0].length); };
const RUNNER_MARK = /^\s*(?:[✔✓✖●\ufe63]|not ok\b|ok\s|PASS\s|FAIL\s+(?:\S+\s+)?\S+\.[cm]?[jt]sx?\b|--- (?:PASS|SKIP|FAIL):|=== (?:RUN|PAUSE|CONT|NAME)\s|expect\(|(?:Expected|Received)(?: [\w ]+)?:)/;
// (a severity word is the line's own verdict, never a runner's name)
// (alone in the tag, not a part of a file's or a package's name)
const SEVERITY_TAG = /(?<![\w./@-])(?:ERROR|ERR|FATAL|FAIL|FAILED|FAILURE|CRITICAL|PANIC|WARN|WARNING)(?![\w./@-])/i;
function untagged(text) {
  const m = RUN_TAG.exec(text);
  if (m == null || SEVERITY_TAG.test(m[0])) return text;
  const body = text.slice(m[0].length);
  return RUNNER_MARK.test(body) ? body : text;
}

// jest: Jest's FAIL <file> line came before this one in its step (Jest's ● is then an error)
function classify(line, {jest = false} = {}) {
  if (EXIT.test(line)) return 'exit';
  const text = untagged(line);
  if (FRAME.test(text) || TAP_DIRECTIVE.test(text) || PASSED.test(text) || NOT_AN_ERROR.test(text)) return null;
  if (JEST_ASSERT.test(text)) return 'assert';
  if (ERROR.test(text) || JEST_TOP.test(text) || (jest && JEST_BULLET.test(text))) return ASSERT.test(text) ? 'assert' : 'error';
  if (TRACEBACK.test(text)) return 'stack';
  return null;
}

// -> {failingStep, lines: [{step, index, text, kind}], truncated}, the lines
// in log order. Over maxLines, the failing step's lines are kept first, by kind
// (exit, then errors and assertions, then frames, then the tail), earlier
// before later.
function extractErrors(steps, maxLines, stepConclusions) {
  // (each line composed first, NFC, as the screen reads it: a cut and a place
  // are judged on the text that is shown)
  const normalised = steps.map((step) => normalise(step.lines.map((l) => cutLine(l.normalize('NFC')))));
  const found = []; // {s, index, text, kind, count}
  let passingOutput = 0; // the matched lines left out as a passing test's own output
  const scans = []; // each step's {texts, kinds, skipped}, for its value blocks
  steps.forEach((step, s) => {
    const entries = normalised[s];
    // A line left out or a frame in Node's own code is passed over: it ends
    // no traceback and counts toward no window.
    const skipped = entries.map((e) => e == null || INTERNAL_FRAME.test(e.text));
    const texts = entries.map((e) => (e == null ? '' : e.text));
    // (Jest's FAIL <file> line: a ● after it in this step, under the same runner tag, is Jest's)
    const jestTags = new Set();
    const kinds = entries.map((e, index) => {
      if (skipped[index]) return null;
      const jest = jestTags.has(tagOf(e.text));
      if (JEST_FILE.test(untagged(e.text))) jestTags.add(tagOf(e.text));
      if (e.error) return ASSERT.test(e.text) ? 'assert' : 'error';
      return classify(e.text, {jest});
    });
    // Mocha's numbered failures: the title, its lines and its error, paired.
    const failure = new Map(); // index -> mocha's failure number
    texts.forEach((text, index) => {
      const m = skipped[index] ? null : MOCHA_TITLE.exec(text);
      if (m == null) return;
      const titleIndent = m[1].length;
      const group = [index];
      for (let j = index + 1, seen = 0; j < texts.length && seen < MOCHA_LOOKAHEAD; j++) {
        if (skipped[j] || texts[j].trim() === '') continue;
        seen++;
        if (MOCHA_STOP.test(texts[j]) || indentOf(texts[j]) <= titleIndent) break;
        if ((kinds[j] === 'error' || kinds[j] === 'assert') && MOCHA_ERROR.test(texts[j])) {
          for (const k of [...group, j]) failure.set(k, Number(m[2]));
          for (const k of group) if (kinds[k] === null) kinds[k] = 'error';
          break;
        }
        group.push(j);
      }
    });
    texts.forEach((text, index) => {
      if (kinds[index] === 'error' || kinds[index] === 'assert') {
        let frames = 0;
        let seen = 0;
        for (let j = index + 1; j < texts.length && seen < FRAME_WINDOW && frames < FRAMES_PER_ERROR; j++) {
          if (skipped[j]) continue;
          seen++;
          if (FRAME.test(texts[j])) {
            frames++;
            if (kinds[j] === null) kinds[j] = 'frame';
          }
        }
      } else if (kinds[index] === 'stack' && TRACEBACK.test(text)) {
        // The traceback's indented body, up to its exception line.
        const frames = [];
        let seen = 0;
        for (let j = index + 1; j < texts.length && seen < TRACEBACK_MAX; j++) {
          if (skipped[j]) continue;
          if (!/^\s/.test(texts[j])) break;
          seen++;
          if (FRAME.test(texts[j])) frames.push(j);
        }
        for (const j of frames.slice(-FRAMES_PER_ERROR)) if (kinds[j] === null) kinds[j] = 'frame';
      }
    });
    for (let i = 1; i < texts.length; i++) {
      if (kinds[i] !== null && ENDS_OK.test(texts[i]) && UNITTEST_ID.test(texts[i - 1])) kinds[i] = null;
    }
    // (a passing test's own output is counted and goes before the values are
    // read, so a passing test's assertion gives no value block either)
    // (a record merged into its first copy is left out only when every copy
    // is a passing test's: a failed test's own copy keeps it; it counts its copies)
    const tagAt = new Array(texts.length).fill(null);
    // (a severity word in brackets is the line's own, never a runner's tag)
    const runnerTag = (text) => { const t = tagOf(text); return SEVERITY_TAG.test(t) ? '' : t; };
    entries.forEach((e) => { if (e != null && !INTERNAL_FRAME.test(e.text)) for (const p of e.at) tagAt[p] = runnerTag(e.text); });
    const passingOwn = passingOutputOf(texts, skipped, kinds, (i) => tagAt[i]);
    const leftOut = new Set();
    const leaveOut = () => kinds.forEach((kind, index) => {
      if (kind !== null && kind !== 'exit' && !failure.has(index) && entries[index].at.every((p) => passingOwn.has(p))) {
        if (!leftOut.has(index)) passingOutput += entries[index].count;
        leftOut.add(index);
        kinds[index] = null;
      }
    });
    leaveOut();
    markDetails(texts, kinds, skipped);
    leaveOut();
    scans.push({texts, kinds, skipped});
    kinds.forEach((kind, index) => {
      if (kind !== null) found.push({s, index, text: texts[index], kind: kind === 'frame' ? 'stack' : kind, count: entries[index].count, failure: failure.get(index)});
    });
  });

  // The last exit line: an earlier one is a continue-on-error step's.
  const exitAt = found.findLast((l) => l.kind === 'exit');
  const lastError = found.findLast((l) => l.kind === 'error' || l.kind === 'assert');
  const fromApi = failedFromConclusions(steps, stepConclusions);
  const failing = fromApi !== null ? fromApi : exitAt ? exitAt.s : lastError ? lastError.s : null;

  // Each failed test's one line (failedTestLines), the failing step's first,
  // then in log order; the first NAMED_SHARE of the budget ranked with
  // mocha's failures. A line no other pattern made an error (pytest's header)
  // is taken in, as one, only as its test's line -- before the tail is
  // decided, so it counts as one of the step's matches.
  const byLog = (a, b) => (a.s - b.s) || (a.index - b.index);
  const named = [];
  scans.forEach(({texts, skipped}, s) => {
    const lines = failedTestLines(texts, skipped);
    const byName = new Map(); // pytest's header name -> this step's ids
    for (const f of lines) {
      if (f.key == null || !f.key.startsWith('pytest ')) continue;
      const id = f.key.slice('pytest '.length);
      const name = pytestName(id);
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name).add(id);
    }
    const one = new Map(); // key -> {s, index, pref}
    for (const f of lines) {
      let key = f.key;
      if (f.header != null) {
        const ofName = byName.get(f.header);
        key = ofName != null && ofName.size === 1 ? `pytest ${[...ofName][0]}` : `header ${f.index}`;
      }
      const had = one.get(key);
      if (had == null || f.pref < had.pref) one.set(key, {s, index: f.index, pref: f.pref});
    }
    for (const e of one.values()) named.push(e);
  });
  const at = new Map(found.map((l) => [`${l.s}:${l.index}`, l]));
  // (past the share, a failed test's line already an error is still said to
  // be one, kept or not in log order)
  const share = Math.floor(maxLines * NAMED_SHARE);
  const failingFirst = (a, b) => ((b.s === failing) - (a.s === failing)) || (a.pref - b.pref) || byLog(a, b);
  named.sort(failingFirst).forEach(({s, index}, n) => {
    let l = at.get(`${s}:${index}`);
    if (l == null && n >= share) return;
    if (l == null) {
      l = {s, index, text: normalised[s][index].text, kind: 'error', count: normalised[s][index].count};
      found.push(l);
    }
    l.named = true;
    l.first = n < share;
  });

  // The failing step's own matches decide (the final pass on the packs, A4: an earlier
  // step's warnings never keep its tail out).
  let t = failing;
  if (t === null) {
    for (let s = steps.length - 1; s >= 0 && t === null; s--) if (/^Run /.test(steps[s].name)) t = s;
  }
  const own = t === null ? [] : found.filter((l) => l.s === t);
  if (t !== null && own.filter((l) => !NPM_LINE.test(l.text)).length < TAIL_BELOW) {
    const taken = new Set(own.map((l) => l.index));
    const entries = normalised[t];
    for (let index = Math.max(0, entries.length - TAIL_LINES); index < entries.length; index++) {
      if (!taken.has(index) && entries[index] != null && !INTERNAL_FRAME.test(entries[index].text)) found.push({s: t, index, text: entries[index].text, kind: 'tail', count: entries[index].count});
    }
  }

  const rankOf = (l) => (l.first || (l.failure != null && l.kind !== 'stack') ? RANK.failure : RANK[l.kind]);
  const byKeep = (a, b) => ((b.s === failing) - (a.s === failing)) || (rankOf(a) - rankOf(b)) || byLog(a, b);
  const kept = [...found].sort(byKeep).slice(0, maxLines).sort(byLog);
  // (the failing step's failed assertions: their values, beside `lines`)
  const places = new Map(kept.map((l, place) => [l, place]).filter(([l]) => l.s === t).map(([l, place]) => [l.index, place]));
  const repeatsOf = (i) => (normalised[t][i] == null ? 1 : normalised[t][i].count);
  // (a step's name as shown: the workflow's text -- for a run step, "Run <its
  // command>", whoever wrote the workflow wrote it, and a value in it that
  // isn't a registered secret is never masked -- so screened as a line is
  // (screenBlock: short quoted pieces judged together, as on a line), WHOLE
  // before its cut, a withheld mark the cut would split kept whole; a run
  // step keeps its own label, "Run ". One name per step, so failingStep,
  // each line's step and details' step agree)
  const stepShown = new Map();
  const stepName = (s) => {
    if (!stepShown.has(s)) {
      const raw = String(steps[s].name);
      const label = /^Run /.test(raw) ? 'Run ' : '';
      stepShown.set(s, rebound(label + screenBlock([raw.slice(label.length)])[0], NAME_MAX));
    }
    return stepShown.get(s);
  };
  const details = t === null ? null : valueBlocks({...scans[t], placeOf: (i) => (places.has(i) ? places.get(i) : -1), isWhole: (i) => cutLine(cutJson(scans[t].texts[i])) === scans[t].texts[i], repeatsOf, tagOf, bodyOf, step: stepName(t), cut: cutLine});
  // (each step's kept lines through the screen details pass, in log order,
  // a run of neighbouring lines judged together: what leaves is log text a
  // pull request can write, and the chain's redaction knows only known
  // shapes. Screened WHOLE, before any cut: a value the JSON or line cut
  // splits is judged as it is, never as the piece left -- the Fable high on
  // the draft, 1)
  // (a failed test's own name, as its runner prints it, set aside for the
  // screen -- a fixed word stands in its place -- and put back after it)
  const names = kept.map((l) => {
    if (l.text.includes(NAME_STANDIN)) return null;
    const span = l.named === true ? testNameSpan(l.text) : moduleNameSpan(l.text);
    return span == null ? null : {name: l.text.slice(span.start, span.end), ...span};
  });
  const shown = kept.map((l, k) => (names[k] == null ? l.text : `${l.text.slice(0, names[k].start)}${NAME_STANDIN}${l.text.slice(names[k].end)}`));
  // (a run: kept lines next to each other in the log, a line judged only with
  // its neighbours, never with one far away -- the medium on the draft)
  const runs = [];
  kept.forEach((l, k) => {
    const last = runs.length === 0 ? null : runs[runs.length - 1];
    if (last !== null && kept[last[last.length - 1]].s === l.s && l.index - kept[last[last.length - 1]].index <= 1) last.push(k);
    else runs.push([k]);
  });
  for (const at of runs) {
    // (then cut: the JSON to its keep, the line to its bound, a withheld
    // mark either cut would split kept whole)
    screenBlock(at.map((k) => shown[k])).forEach((text, n) => {
      const name = names[at[n]];
      const back = name == null || !text.includes(NAME_STANDIN) ? text : text.replace(NAME_STANDIN, () => name.name);
      shown[at[n]] = rebound(cutJson(back));
    });
  }
  return {
    failingStep: failing === null ? null : stepName(failing),
    // (where it came from, a position only: a pack that holds the names it handed in signs its own -- the
    // screened name can't tell two names apart that differ only in a withheld value, a pack's own keyed
    // placeholder included)
    failingStepSource: failing === null ? null : {step: failing},
    lines: kept.map((l, k) => ({step: stepName(l.s), index: l.index, text: shown[k], kind: l.kind,
      ...(l.count > 1 ? {repeats: l.count} : {}), ...(l.failure != null ? {failure: l.failure} : {}), ...(l.named ? {failedTest: true} : {}),
      source: {step: l.s, ...(normalised[l.s][l.index].field != null ? {record: normalised[l.s][l.index].field} : {})}})),
    truncated: found.length > maxLines,
    ...(passingOutput > 0 ? {passingOutput} : {}),
    rules: RULES,
    ...(details == null ? {} : {details})
  };
}

module.exports = {extractErrors, RULES, LINE_MAX, cutLine, signTextOf};

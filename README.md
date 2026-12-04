# @countinghouse/ch-step-error-patterns

countinghouse step module: the few lines that matter from a failed CI job: the exit line, errors, assertions, the first stack frames, or the failing step's tail.

**Status: preview.** Runs on [countinghouse](https://github.com/mchen6/countinghouse)
8.0 or later. A step module of the countinghouse client packs: a `part`, loaded by a scenario and never listed to the model on its own.

Part of the countinghouse client packs. Each package has its own repository. The family's design and plan are in
[ch-packs](https://github.com/mchen6/ch-packs) (public); the end-to-end acceptance test, which installs every package and calls the
tool, runs in [ch-local](https://github.com/mchen6/ch-local)'s CI.

## A passing test's own output

For a runner whose mocha run failed (its `N passing (…)` and `N failing`
counts), a matched line between two of its passing tests' marks (`✔`, `✓`, and
`√` on Windows) is treated as a passing test's own output. Mocha prints a
test's output before its mark, and a suite that tests its own error handling
prints errors on purpose. A passing mark is read as mocha's only when its
run's own `N passing` count accounts for it. Such lines are not kept;
`passingOutput` says how many were left out, repeats included, apart from
`truncated`.

These lines are kept as before:
- a line next to a failure's mark (mocha's or another runner's), a failing
  hook's included;
- a line next to a passing mark that its run's count does not account for: a
  run that ended without its counts, or another runner's mark;
- a line before a suite's title: under `mocha --parallel` a file's output is
  printed before its suite's title and its marks;
- in such a file whose tests sit outside any `describe` (so it prints no
  title), a line before a mark indented less than the mark before it;
- a log record that a passing test wrote and that was also written elsewhere
  in the step;
- a line before a run's first mark, or after its counts;
- every line of a runner none of whose mocha runs failed, and every line in a
  step where mocha did not run.

Where a runner runs mocha more than once and one run fails, the passing tests'
output of its other runs is left out too.

A known limit: other runners' passing marks (node --test's `✔`, Jest's `✓`)
are not read this way, because where those runners print a test's output
relative to its mark is not established. A passing test's errors there are
still kept.

This is rules version 10, so a cache keyed on the rules is rebuilt once.

## A failed assertion's values

`details` holds the expected and actual values it finds for a failed assertion
of the failing step, beside `lines`: they don't count against `maxLines` and
never reach the failure signature. A format it does not recognise gives none.
The bounds are 12 value lines and 1,500 characters per failure, and 40 lines and
4,000 characters per call. Every bound except the 12 value lines also counts the
assertion's own line.
`cut` and `omittedBlocks` say when a bound left anything out. A failure's values
end at its first stack frame (node's `actual` and `expected` after the frames
are read when nothing comes before them), at two blank lines, at the first other
line outside an open bracket that is neither a diff's nor a value's and is
indented less than the assertion's own (or not at all, when that one isn't; a
Rust panic's message is the exception), or where something else starts; what
follows is not counted as left out. Node's comparison, the last line before an assertion's
first stack frame (`1 !== 0`), is one of its values even when a long message
ended them before it.

The values are log text and can hold what a test compared. A value the screen
judges not to be words, a number or a name is withheld as `<withheld>`, or, for
a whole line, `<value line withheld>`. The same screen covers `lines`: each
step's kept lines are judged in runs of neighbouring lines, in log order,
before any cut, and a value withheld there reaches the failure signature as
`<withheld>` (`rules` 7, so a cache keyed on the rules is rebuilt). A failed
test's own name, where its runner prints it as an identifier (go's
`--- FAIL: TestName`, pytest's `FAILED path.py::test_name`, cargo's
`test module::name … FAILED`), is a name, not a value, and this screen keeps
it (the redactor still runs on it, as on every line); its parameters
(`[...]`, or a go subtest after `/`) are screened. A node --test title is free
text, screened like any line. A step's name, as the workflow gives it (a run
step's is `Run <its command>`), is screened like a line too, wherever the
answer names it (`failingStep`, each line's `step`, `details`); a run step
keeps its `Run` label. That came with rules version 9 (a cache keyed on the
rules is rebuilt once whenever the version changes). An operating system's error and signal names
(`ENOENT`, `ETXTBSY`, `SIGXCPU`) read as names, and so does the module a known
message names (python's `No module named '…'`, node's and TypeScript's
`Cannot find module '…'`), when it has its ecosystem's shape (a python dotted
name, or an npm name in lower case) and reads as a name: each part starts with
a letter, is at most 20 characters, and has at most two digits and two changes
from lower to upper case; the whole is at most 64 characters with at most four
digits; and at most two of its parts don't read as words. A relative path
there, or a longer chain of parts that don't read as words, is screened like
any text; a single short id or random word in that position can still be kept
as a name.

Each kept line also says where it came from (`source`): the step's position,
the line's index in the input, and whether it was read as a logger's record.
That is a position only, never text. `failingStep` comes with its position
the same way (`failingStepSource`). A pack that holds what it handed in signs
that line's text, unscreened, with a key of its own (so a signature can't be
used to test a guess), and two failures that differ only in a withheld value
still sign apart. The answer itself carries only screened text, and a
position tells nothing about what was withheld, not even its length.

Words in most scripts (including Chinese, Japanese, Korean, Cyrillic, Arabic
and the Indic scripts) read as words, and common symbols (a test runner's `●`,
`✕`, an arrow) as symbols; words in a script the screen doesn't know are
withheld. A line with an invisible formatting character is withheld whole,
except a zero-width non-joiner inside Arabic-script words. A token mixing letters outside Latin with digits, a run of
letters from two scripts, a run of an alphabet longer than 24 letters or of
Han, kana or Hangul longer than 32 characters, Braille, emoji and private-use
characters are withheld; accented and fullwidth Latin letters are judged as
the ASCII ones. The screen can't tell a value written in the letters of a
script other than Latin from ordinary text: such a value of up to 64 characters
(Chinese, Japanese, Korean and other scripts written without spaces) or 32
letters (other alphabets) in a token may not be screened.

This part does not redact; pass its output through ch-step-redact, as the pack
does. The screen is a second layer, not a guarantee: a short secret, one written
in groups, or one that reads like ordinary words or a plain number can still
pass, and occasionally a longer one, whole or in part. A value split into short
quoted pieces is hidden as a whole only when the pieces join into a long enough
value; otherwise, pieces that read like words stay visible.

## Development

```
npm ci
npm test
npm run validate   # packs the module and runs countinghouse-validate on the tarball
```

Pure JavaScript, no native module. Node 22.16 or later, as countinghouse. CI
runs Node 24 on Linux, macOS and Windows, and Node 22.16, the floor, on Linux.

## Publishing

Releases are published by `.github/workflows/publish.yml` under npm
trusted publishing: a `v<version>` tag on a `main` commit whose
package.json carries that version. No npm token exists anywhere and no 2FA
code is typed for a release. One-time setup on npmjs.com, by the
maintainer: the package is first published by hand, as a placeholder: in an empty
directory, a package.json holding only name, version "0.0.1-placeholder.0"
and description "Placeholder for the first release; not for use. Install a
released version.", then `npm publish --access public --tag placeholder`
(2FA). The one-time placeholder publish uses a throwaway pre-release
version (e.g. 0.0.1-placeholder.0) under a dist-tag other than latest
(e.g. `--tag placeholder`), never the release's version; deprecate it once
the real version is out. Then check `npm dist-tag ls <package>`: if
`latest` names the placeholder, `npm install <package>` installs it until
the real version is published (publishing the real version without
`--tag` moves `latest` to it), so publish the real version before the
package's name is given to anyone. Then **Settings → Trusted publishing → GitHub
Actions** with owner `mchen6`, repository `ch-step-error-patterns`, workflow
`publish.yml`, environment `npm-release`, allowing `npm publish` as well as
`npm stage publish`;
then **Settings → Publishing access → Require two-factor authentication
and disallow tokens**. A new trusted-publisher configuration must publish
once within two days or it expires. The publish job runs in the
repository's `npm-release` environment and waits there for the
maintainer's approval before it publishes.

## License

Apache-2.0.

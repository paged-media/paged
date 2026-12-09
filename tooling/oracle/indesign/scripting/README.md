# tooling/oracle/indesign/scripting

InDesign desktop as the oracle of the scripting runtime of paged's InDesign adapter
([PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md), engine
[ADR 1321](../../../../engine/core/docs/adr/1321-the-indesign-oracle-and-the-script-census.md)).
A script runs here and in paged; the results are compared. CI never drives InDesign: it
replays what is recorded here.

| File                      | What it is                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `run-script.sh`           | Runs one `.jsx` in InDesign and writes what a script runner reports, as JSON                       |
| `semantics-probe.jsx`     | Asks InDesign how its scripting runtime behaves in the corners a compatible runtime must reproduce |
| `record.sh`               | Generates the probe's templates, runs the probe, writes `recorded/semantics.json`                  |
| `recorded/semantics.json` | The recording (`paged.ids-semantics/1`)                                                            |
| `run-conformance.sh`      | Records the conformance cases (engine ADR 1326) with InDesign                                      |
| `conformance.mjs`         | The recorder `run-conformance.sh` runs: lays a case out, runs it, writes its recording             |
| `conformance.test.mjs`    | The recorder's tests (CI: `core / ids-conformance`)                                                |
| `record-grep.mjs`         | Records InDesign's GREP find and change for the adapter's comparison test (engine ADR 1346)        |

## Record the conformance cases

```bash
bash tooling/oracle/indesign/scripting/run-conformance.sh [case ...]
bash tooling/oracle/indesign/scripting/run-conformance.sh --cases "$PAGED_CORPUS_DIR/ids-scripts" [case ...]
```

Each case of `engine/core/corpus/ids-scripts` (engine
[ADR 1326](../../../../engine/core/docs/adr/1326-extendscript-runs-as-extendscript-and-conformance-is-measured.md))
is laid out in a temporary folder (its files and mounts), run through `run-script.sh --state
engine/core/corpus/ids-scripts/lib/dump-state.jsx` with its arguments (`{work}` the folder), and
recorded in `<case>/recorded/indesign.json` (result, console, error, state, the files the run
left and their digests, the digest of the case's inputs), with a copy of each export the case
compares by content. The folder's path never reaches a recording. The lock is taken once for all
cases. The replay is `cargo nextest run -p paged-compat-ids-dom --test conformance`; it refuses a
case changed since its recording.

## Record the GREP comparison

```bash
bun tooling/oracle/indesign/scripting/record-grep.mjs [--date YYYY-MM-DD]
```

Runs `engine/core/crates/paged-compat-ids-dom/tests/grep/script.jsx` once through
`run-script.sh`, with every pattern of `tests/grep/patterns.json` as the script argument
`patterns`: each pattern on a fresh copy of one multilingual text, `story.findGrep()`, and for a
change case `changeGrep()` and the story after. It writes `tests/grep/recorded/indesign.json`:
InDesign's version, the date, the sha256 of the script and of the patterns, and one result per
pattern in the patterns' order (`hits` as `[index, contents]`, `changed`, `after`, or `error`
with InDesign's number and message), every character beyond ASCII as a `\u` escape. The
replay is `cargo test -p paged-compat-ids-dom --test grep`: the same script in paged's adapter,
which refuses a recording of another script or other patterns, and whose differences are the
ones `tests/grep/differences.json` explains. The 333 patterns take InDesign about three
minutes. A pattern that can only match empty text may never return (`findGrep` with `\B`
alone runs until InDesign is killed): keep such patterns out of the set, except `^` and `x*`.

## Run a script

```bash
bash tooling/oracle/indesign/scripting/run-script.sh [--out result.json] [--raw value.txt] \
  [--state dump.jsx] [--timeout 900] script.jsx [name=value ...]
```

The script runs through `osascript` with the raw `do script` event and the JavaScript
language constant, under a long reply timeout, exactly as `../run-export.sh` runs its driver;
it takes the shared lock `/tmp/paged-indesign.lock` (set `PAGED_INDESIGN_LOCK_HELD=1` when the
caller holds it). A generated shim around the script:

- sets `app.scriptPreferences.userInteractionLevel` to `NEVER_INTERACT` for the whole run: a
  dialog or alert that waits for a click blocks every later call to InDesign (error 30486)
  until someone dismisses it by hand;
- clears `app.scriptArgs` and sets one value per `name=value` argument (percent-encoded on
  the way in, so a value may hold quotes, newlines and any text), and clears them again after;
- captures `$.write` and `$.writeln` (each argument as `String()` gives it), and gives the
  application an `app.consoleout`, which InDesign Server has and the desktop does not. An
  expando on `app` is dropped without an error, so the shim puts the method on
  `Application.prototype` and deletes it afterwards;
- evaluates the script with `$.evalFile`, whose value is the completion value of the
  script's last expression statement. `$.evalFile` runs a file in the scope of the function
  that calls it, so the shim calls it from a function of its own, where the script's
  variables cannot replace the shim's;
- with `--state`, evaluates that file too, before anything is closed, and reports its
  completion value (a string) as `state`;
- restores the script preferences (interaction level, measurement unit, redraw) and closes,
  without saving, every document the script left open;
- writes the result:

```json
{
  "result": "…",
  "resultType": "string",
  "console": "…",
  "error": null
}
```

`result` is a string, number or boolean as itself, an array element by element, an
InDesign object as its `toSpecifier()`, anything else as `String(value)`. `resultType` is
`typeof`, or the class name of an object (`Array`, `Document`). `error` is `null` or
`{ number, message, line, name, fileName }`. A `closed` list names documents the script left
open.

Exit codes: `0` the script ran (an error it raised is in the result), `2` usage, `3` InDesign
did not answer (most often a modal dialog), `4` no result was written.

A `.idjs` file is a UXP script (a case of `kind = "uxp"`). InDesign runs a UXP script after the
`doScript(file, UXPSCRIPT)` that starts it returns, and an error that escapes a UXP script opens
a modal alert, so the run has two steps. The first keeps the preferences and the open
documents, then starts a generated wrapper in a folder under the home directory (its arguments
are `app.scriptArgs`, which the script reads as `require("uxp").script.args`; InDesign's UXP
`app` has no `scriptArgs`): the script is the body of an async function whose `require` and
`console` are the wrapper's, so a throw or a rejection is caught and
`require("uxp").script.setResult` is kept. The wrapper awaits that function at its top level,
because InDesign 20.0.1 keeps a UXP script's context only while its top-level promise is
pending (engine ADR 1370). It writes the result, its type, the console and the error as four
JSON lines to a file; the shell waits for it with InDesign free to run the script (no
ExtendScript runs meanwhile), and the second step reads it, dumps the state, closes the
documents and restores the preferences. `result` is what the script passed to `setResult`.

Before its first script, `run-script.sh` waits until `get version` answers twice in a row: a
script sent while InDesign was still launching made it quit.

## Re-record the semantics probe

```bash
bash tooling/oracle/indesign/scripting/record.sh
```

It builds `paged-gen` if needed, emits the two templates (`forced-line-break` and
`tab-breaks`, license-clear generator output) into a temporary directory, lists the
template's `Self` ids for the id observations, runs the probe and writes
`recorded/semantics.json` only when the probe returned a recording. It takes the InDesign GUI
for about a minute (the last observation opens two documents in windows).

A recording holds the InDesign version and locale, the date, the probe's sha256 and one
observation per line: `{"id": …, "value": …}` or `{"id": …, "error": {name, number,
message}}`. Values that depend on the application's session are normalised: an untitled
document's number (`Unbenannt-<n>`) and a document's id in a specifier
(`/document[@id=<n>]`). Ids inside a document are kept; they are the same on every run.

The recording holds only behaviour observed through scripting: values, specifiers, error
numbers, and the error messages InDesign gives, which a compatible runtime reproduces. No
documentation, dictionary or sample script is copied. A changed probe changes its sha256:
re-record in the same commit, and read the diff, one observation per line.

## What the probe asks

- **environment**: application name and version, locale, `$.os`, `$.version`, `$.build`,
  which ES5 builtins exist (none: no `JSON`, `Array.prototype.indexOf`, `String.prototype.trim`).
- **enumerations**: every member and its number for `ExportFormat`, `SaveOptions`,
  `NothingEnum`, `MeasurementUnits`, `UserInteractionLevels`, `Justification`, `RulerOrigin`,
  `SpecialCharacters`, `ScriptLanguage`, `LocationOptions`; `typeof`, `toString`, `valueOf`,
  `==` and `===` of enumerator values; writing an enumerator by number, by name, out of range.
- **collections**: `length`, `count()`, an index out of range, a negative index,
  `item(name)` and `itemByName` of a missing name, `isValid`, `everyItem()` and the shape of
  its property reads, nested `everyItem()` flattening, `getElements()`, `itemByRange`,
  `itemByID` (also with an id of another kind), `firstItem`, `nextItem`.
- **identity and specifiers**: `==` / `===` of two reads of one object; `toSpecifier()` by
  the way a reference was obtained; what a reference by index names after the collection
  changes.
- **ids**: whether InDesign keeps the `Self` ids of an opened IDML (compared with the
  template's), and of its own IDML export reopened.
- **errors**: numbers and messages for an invalid or removed object, a read-only write, a
  wrong type, an out-of-range value, a missing method or property, wrong arguments, a closed
  document, a missing file, and the JavaScript errors in `eval`; the fields of an error
  object; `instanceof` across error classes; messages under `$.locale = "en_US"`.
- **units and rulers**: `geometricBounds` under every measurement unit, set through
  `scriptPreferences.measurementUnit` and through `viewPreferences`; unit strings written
  into bounds; `UnitValue` factors; the ruler origins and the zero point on a facing
  document; `visibleBounds` with a stroke.
- **text**: word and paragraph boundaries on a sample with punctuation and special
  characters; typographer's quotes on writing `contents`; what `contents` returns for a forced
  line break, a tab, an anchored object and the special characters, per story, per frame and
  per character.
- **documents**: the order of `app.documents` after two opens, without and with windows,
  untitled names, `activeDocument`.
- **labels and script arguments**: `label`, `insertLabel` / `extractLabel` (missing key,
  non-string value), `app.scriptArgs.getValue` of an unset name.

## Caveats

- The recording is made on a German install: InDesign's own error messages are German, the
  ExtendScript engine's are English. Error numbers do not depend on the locale.
- Sources are plain ASCII (they cross an Apple event); characters beyond it are made from
  their code points. `record.sh` refuses a probe with other bytes.
- ExtendScript is ES3 with its own parser bugs: no nested conditional expressions.

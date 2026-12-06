# ADR 1326 — ExtendScript runs as ExtendScript, and conformance is measured against InDesign

- **Status:** Accepted 2026-12-06. Amended 2026-12-07 by [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md): the
  nine document cases pass (the ratchet is 15 of 15), the harness is one module other crates'
  tests run over SOAP and `paged ids run`, and the `to-specifier` case normalises every id (an
  opened IDML's ids are InDesign's allocation, as a document's is).
- **Scope:** Phase 1 of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md),
  the ExtendScript layer of the adapter `paged-compat-ids-dom` (`src/es/`: the preprocessor
  `pre.rs` and `dialect.rs` on a tokenizer `lex.rs`, `$` in `dollar.rs`, `File` and `Folder` in
  `file.rs`, `prelude.js`, `path.rs` and `codec.rs`, the error shapes in `errors.rs`; `host.rs`;
  new codes in `dom/errors.toml`; `app.consoleout`), and the conformance harness: the cases in
  `corpus/ids-scripts/`, the replay `tests/conformance/`, the ratchet
  `docs/reference/ids-conformance.json`, the lane `.github/workflows/ids-conformance.yml`, and
  the recorder in `tooling/oracle/indesign/scripting/` (`run-conformance.sh`, `conformance.mjs`,
  `run-script.sh --state`). Builds on
  [ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md),
  [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md) and
  [ADR 1321](1321-the-indesign-oracle-and-the-script-census.md).

## Context

ADR 1320's runtime ran a `.jsx` as plain JavaScript with `$.write` and `$.writeln`, and refused
`#include`. The census (ADR 1321) counts what real scripts need beyond that: 16 % `#include`,
30 % `$`, 25 % `File`/`Folder`, and a syntax ECMAScript does not have (triple-quoted strings,
an assignment after `||` without parentheses). Scripts also read ExtendScript's own error
shapes (`e.number`, `e.line`, `e.message`), and a server client reads the run's completion
value. PM-0022 §7 makes InDesign the oracle: the same script runs in both, and the results,
consoles, states and exports are compared. Nothing measured that yet.

Exploratory runs in InDesign 20.0.1 (through `run-script.sh`) settled the corners before the
layer was written; the committed cases record the ones the layer depends on.

## Decision

### 1. The preprocessor: one unit, a line map back to the files

A script and the files it includes become one [`Unit`](../../crates/paged-compat-ids-dom/src/es/pre.rs):
the source the engine runs, the files it came from, and for each line the file and line the
author wrote. Every script the run evaluates (the script, each `$.evalFile`) is a unit the
engine knows by the path `es-unit-<n>`; errors, `$.line`, `$.fileName` and `$.stack` map their
positions through it.

- **Directives** (`#target`, `#targetengine`, `#include`, `#includepath`, `#script`, `#strict`,
  `#engine`, and the `//@` spellings) are read and their lines blanked. `#targetengine` names
  `$.engineName`; a persistent engine is Phase 2A. `#target`, `#script`, `#strict` and `#engine`
  steer a desktop application or its debugger and have nothing to steer in a server run.
- **`#include` is textual**, as in ExtendScript: the file's lines take the directive's place,
  also in the middle of an expression (`var d = [` / `#include "data.txt"` / `];`, five scripts
  of the census). The file is looked up through the host's sandbox, relative to the including
  file's folder, then along the `#includepath` folders (`;`-separated, relative to the file
  that names them). A file included twice is included twice. A missing file is ExtendScript's
  error 48 (`IOError`, "File or folder does not exist") at the directive's line; an include that
  closes a cycle, or nests deeper than 32, is error 27 ("Stack overrun") at the directive that
  closes it, in the file that holds it, as InDesign reports both.
- **ExtendScript's syntax** is rewritten per file on a tokenizer that knows strings, comments,
  regular expressions and templates, so no rewrite touches a string; every rewrite keeps each line
  on its line:
  - a triple-quoted string (`"""…"""`, `'''…'''`; escapes processed, as InDesign does) becomes
    an ordinary string whose line breaks are `\n` escapes followed by a line continuation;
  - an assignment that is the right operand of `||` or `&&` (`doc || doc = app.activeDocument`,
    13 scripts) gets its parentheses, `doc || (doc = …)`, as ExtendScript reads it; such text is
    never valid ECMAScript, so the rewrite changes no valid script;
  - each `catch (e) {` first shapes the error (§4);
  - `$.line` and `$.fileName` become the literal line and file of the code that reads them
    (Boa records no position for a property read); `$.line` is the line where the statement
    holding it starts, as ExtendScript counts it.
- **The completion value** is ExtendScript's: a script whose last statement is a declaration
  completes with `undefined`; one whose last statement is an `if` or a `with` with that
  statement's own value, `undefined` when no branch ran (ExtendScript and ECMAScript 2015; Boa
  keeps the value of the statement before). The rewrite is kept only when the parser agrees.

Not rewritten, with the reason:

| Form | Census | Why |
|---|---|---|
| E4X (`for each`, XML literals, `XML`) | 1.3 % | a language of its own; a script using it fails with a syntax error, counted by the census |
| `.jsxbin` | 0.4 % | not decoded (PM-0022 §5) |
| a `try … finally` whose `finally` block is the last value | — | ExtendScript completes with the `finally` block's value, ECMAScript and paged with the `try` block's; no script found that returns it |

### 2. `$`, member by member

| Member | Behaviour |
|---|---|
| `write`, `writeln` | the run's console and the host's; `String()` of each argument |
| `fileName`, `line` | the file and the statement's line of the code reading them (§1) |
| `stack` | the calls, outermost first, each file named before its calls |
| `global` | the global object |
| `evalFile(file)` | reads a `File` or path (relative to `Folder.current`) from the sandbox, preprocesses it, evaluates it in the global scope and answers its completion value; a missing file is `IOError` 48, nesting deeper than 32 is 27 |
| `sleep(ms)` | advances the run's clock by `ms` without holding the host's thread: the wall-clock budget counts it, so a polling loop ends in `overTime` |
| `hiresTimer` | microseconds since its last read (the run's start the first time), on the same clock |
| `getenv`, `setenv` | the session's environment: `HOME`, `TMPDIR`, `TEMP`, `TMP` name sandbox folders, any other name is `null` until a script sets it; the host's process environment is never read |
| `os` | `Macintosh OS (paged on <platform>)`: the sandbox's paths are Macintosh-like (`File.fs`) |
| `version`, `build` | `4.5.6`, the ExtendScript the dialect follows (the recording's); paged's version |
| `engineName`, `locale`, `decimalPoint`, `appEncoding` | `main` or the `#targetengine` name; `en_US` (settable); the locale's; `MACINTOSH` |
| `level`, `flags`, `strict`, `memCache`, `localize` | kept and read back; there is no debugger |
| `error` | the error a `catch` block last received |
| `includePath` | the script's folder and its `#includepath` folders |
| `gc()`, `toString()` | collects garbage; `[Helper Object]` |
| `about`, `bp`, `clearbp`, `setbp`, `colorPicker`, `list`, `listLO`, `summary`, `screens`, `dictionary`, `buildDate` | unsupported: the adapter's error 55, counted |

A read-only member written is error 46 (`fileName is read only`). `app.consoleout`, InDesign
Server's console call, joins the description (`native:console-out`) and writes a console line.

### 3. `File` and `Folder` over the sandbox

The classes are JavaScript (`prelude.js`) over natives that hold the paths, the file system and
the open files: constructors with and without `new`; `File` of a folder's path is a `Folder` and
the reverse; `File.prototype` takes a script's own methods.

- **Paths.** Every ExtendScript spelling names one sandbox path (`path.rs`): a URI path
  (`/c/Jobs/x.txt`, percent-encoded or not), a Windows path (`C:\Jobs\x.txt`, `C:/Jobs` — the
  same `/c/Jobs` ExtendScript itself writes on Windows), a UNC path (`\\server\share` →
  `/server/share`), `~` (the home folder), `file://` URIs, and paths relative to
  `Folder.current`; a backslash separates everywhere. `..` above the sandbox's root throws (code
  `sandbox`, 48): a path never leaves the sandbox. The names are ExtendScript's: `name` and
  `absoluteURI` encoded, `fullName` and `fsName` decoded, `~` for the home folder.
- **Folders.** `Folder.temp` is `/tmp`, `~` is `/home/user` with `Desktop`, `Documents` and
  `Library/Application Support` (`userData`), `Folder.appData` `/Library/Application Support`,
  `Folder.current` the script's folder (`/` for script text) and settable; `startup`, `system`,
  `trash`, `commonFiles` and `appPackage` are unsupported.
- **Reading and writing.** `open` (`r`, `w`, `a`, `e`; a bad mode or a missing file is `false`
  with `error` set), `read`, `readln`, `readch`, `write`, `writeln`, `seek`, `tell`, `eof`,
  `close`, `length` (settable), `exists`, `modified`, `created` (the sandbox keeps no creation
  time: the last change), `remove`, `rename` (a name, not a path), `copy` (into an existing
  folder), `changePath`, `getRelativeURI`, `resolve` (`null`: no aliases), `getFiles(mask |
  function)` (masks with `*` and `?`, case-insensitive, `;` between several; entries by name),
  `create`, `File.encode` and `File.decode`. An open file is a buffer that reaches the sandbox when
  it is closed, when anything else looks at the file system, and when the run ends.
- **Encodings** (`codec.rs`). `BINARY`, `UTF-8`, `UTF-16`/`UCS-2` (and the `LE`/`BE`
  spellings), `ASCII`, `ISO-8859-1`, and every single-byte encoding `encoding_rs` knows
  (`MACINTOSH`, `CP1252`, …); an unknown name reads back as `MACINTOSH`. A new file's encoding is
  empty; written, it becomes `MACINTOSH`; read, a byte-order mark's (`UTF8`, `UCS-2LE`), `UTF-8`
  for text valid in UTF-8 beyond ASCII, else `MACINTOSH`. Reading turns CR LF and CR into LF;
  writing turns line breaks into the `lineFeed` (default `macintosh`); a character the encoding
  cannot hold fails the whole write. All as InDesign 20.0.1 does on the Macintosh.
- `execute`, `openDlg`, `saveDlg`, `selectDlg`, `createAlias`, `print`, `File.openDialog`,
  `File.saveDialog`, `Folder.selectDialog` and `readonly` written are unsupported (55, counted).

Where the sandbox differs from a desktop: `getFiles` lists by name, a desktop in the file
system's order; `..` is resolved, a desktop keeps it in `fullName`; `$.evalFile` evaluates in the
global scope, ExtendScript in the scope of the function that calls it.

### 4. Errors shaped as ExtendScript shapes them

The engine's errors take ExtendScript's numbers, class names and messages (`errors.rs`, the
numbers in `dom/errors.toml`): 2 `ReferenceError` "x is undefined"; 21 `TypeError` "undefined is
not an object" ("null is not an object" when the receiver is the literal `null`: Boa does not
say which); 24 `ReferenceError` "o.f is not a function", the callee's text taken from the
source at the error's position; 22 "n does not have a constructor"; 46 "x is read only" (a
strict-mode write; a sloppy write to a read-only built-in is ignored, as ECMAScript does, while
ExtendScript throws); 41 `RangeError` and 31 `URIError` with the engine's message; parse errors
17 "Variable name expected", 23 "; does not have a value", 25 "Expected: )" / "Expected: ;",
14 "No matching closing brace found", 4 "Unterminated string constant". A script's own error has
number 1 and the line it was made on; an error the adapter raises keeps its code's class
(`IOError`, `InternalError`); every error class answers `instanceof` for every error, and an error
a script makes is named `Error`, as in ExtendScript.

A `catch` block receives the error shaped (`number`, `message`, `name`, `line`, `fileName`,
`source`, `start`, `end`), and the run's outcome reports an uncaught one the same way, its line
and file mapped through the unit's line map: an error in an included file names that file and
its line. A budget stop stays the run's `overBudget` or `overTime`, which no script catches.

### 5. The host while a script runs

Native functions reach the run's `DocumentHost` through `host.rs`: `run` erases the borrow's
lifetime into a pointer the context and the deadline share, uses the host only through it while
the script runs, and drops every copy before it touches the host again; each use takes the
host exclusively and a nested use panics. The object-model slice reaches documents the same way.

### 6. The conformance harness

- **A case** is a folder of `corpus/ids-scripts/` (or of the private lane) holding `case.toml`
  (description, the members it covers, the script, fonts from `corpus/fonts`, script arguments
  with `{work}` for the job's folder, mounts, the exports and how each is compared — `pdf`,
  `bytes`, `exists` — and which dimensions it compares), its script and files, and
  `recorded/indesign.json` with copies of the exports it compares by content. The template,
  `templates/basic.idml`, is ours: `templates/setup-basic.jsx` builds it in InDesign (two A4
  pages, three labelled text frames in Open Sans) and exports it as IDML.
- **`lib/dump-state.jsx`** (ES3) runs after the case's script in both: the open documents, their
  page counts, each text frame's bounds in points, contents and label (ordered by page, top,
  left), the stories' contents, `{"error": n}` where a read throws.
- **The recorder** (`run-conformance.sh`, holding InDesign's lock once, and `conformance.mjs`)
  lays each case out in a temporary folder, runs it through `run-script.sh --state
  dump-state.jsx`, and writes the recording with the folder written `{work}`, the files the run
  left with their digests, and a digest of the case's inputs; a case changed after its
  recording fails the replay until it is recorded again. `run-script.sh` now evaluates the
  script in a function of its own (`$.evalFile` runs in its caller's scope, so a script's
  variables replaced the shim's), prints arguments as `String()` does, and reports the error's
  `name` and `fileName`.
- **The replay** (`tests/conformance/`) runs each case through a `Runner` — the first is the
  adapter on the test host, a fresh host per case with the job's folder at `/ids-work`; the CLI's
  `paged ids run`, SOAP and `paged serve` join as further runners of the same trait — and
  compares six dimensions: `result` (value and type; numbers as ExtendScript prints them, 15
  significant digits), `console` (line by line), `error` (the fields the case names, by default
  `number` and `line`), `state` (text exactly, numbers within 0.01 pt), `exports` (the same files;
  digests for `bytes`, presence for `exists`), `pdf` (page count, then every page within
  `paged-fidelity`'s mean ΔE 1.0, p99 ΔE 2.5 and SSIM 0.99 at 72 dpi, both rasterised by
  `pdftoppm`). A dimension a case does not have is `n/a`; the PDF dimension without `pdftoppm` is
  `unavailable`, never a pass.
- **The ratchet** `docs/reference/ids-conformance.json` holds every case and dimension as
  `pass`, `n/a` or `{"fail": reason}`. It only rises: a pass that fails is a regression, a fail
  that passes fails too until the ratchet records it (`PAGED_IDS_CONFORMANCE_WRITE=1`), and the
  ratchet and the cases list the same cases.
- **CI**: `core / ids-conformance` replays on its inputs' changes (push, pull request, dispatch)
  with `pdftoppm` required, clippy for the host and wasm32, and the recorder's own tests
  (`bun test tooling/oracle/indesign/scripting`, its lane in `tooling/ci/test-lanes.json`).
  `core / ci` replays with the workspace too.
- **The private lane**: the same format under `$PAGED_CORPUS_DIR/ids-scripts/`, its ratchet in
  that folder; `paged-test-resources` reports it `unavailable` without the corpus (nextest profile
  `corpus`), never a pass.

### 7. The Phase 1 cases

Recorded with InDesign 20.0.1 (German), 2026-12-06:

| Case | Covers | result | console | error | state | exports | pdf |
|---|---|---|---|---|---|---|---|
| `open-documents` | open, documents | fail | pass | fail | fail | n/a | n/a |
| `text-frames` | text frames, contents | fail | pass | fail | fail | n/a | n/a |
| `contents-write` | contents, label, scriptArgs | fail | pass | fail | fail | n/a | n/a |
| `bounds-points` | geometricBounds in pt | fail | pass | fail | fail | n/a | n/a |
| `bounds-millimeters` | geometricBounds in mm | fail | pass | fail | fail | n/a | n/a |
| `label` | label | fail | pass | fail | fail | n/a | n/a |
| `export-pdf` | exportFile, preset, pageRange | fail | pass | fail | fail | fail | fail |
| `save-close` | save, close | fail | pass | fail | fail | fail | n/a |
| `to-specifier` | toSpecifier | fail | pass | fail | fail | n/a | n/a |
| `script-args` | scriptArgs, `if` completion | pass | pass | pass | n/a | n/a | n/a |
| `dollar-console` | console, `$` | pass | pass | pass | n/a | n/a | n/a |
| `include` | `#include`, `$.evalFile`, `$.line` | pass | pass | pass | n/a | n/a | n/a |
| `file-folder` | `File`, `Folder`, `var` completion | pass | pass | pass | n/a | pass | n/a |
| `error-shape` | caught errors | pass | pass | pass | n/a | n/a | n/a |
| `uncaught-error` | an error in an included file | pass | pass | pass | n/a | n/a | n/a |

Every case that needs only this layer passes. The nine document cases stopped at `app.open`
(`notYetBound`) until the object-model mapping slice ([ADR 1327](1327-indesign-documents-are-pageds-own-objects.md)), which makes all
fifteen pass. The
cases that open no document compare no state (their dump would only say "no documents", and
`app.documents` belongs to the mapping slice). The `export-pdf` case names InDesign's built-in
"High Quality Print" preset by the recording host's (German) name: InDesign translates the
built-in presets' names and offers no other, and the PDF/X presets it does not translate embed
an output intent profile that may not be redistributed. paged's own PDF of the template's page 2
is already within the PDF thresholds of InDesign's (`the_pdf_dimension_measures_pages`).

## Evidence

- `crates/paged-compat-ids-dom/tests/es.rs`: includes through the sandbox with relative,
  `#includepath` and mid-expression lookup, an included file's error naming its file and line,
  48 and 27; `$` member by member (read-only 46, kept members, the session's environment,
  `hiresTimer`, `sleep` on the wall clock, unsupported members counted, an unknown member
  called is 24); `$.evalFile` (value, relative path, 48, a runtime and a syntax error in the
  evaluated file with its own file and line, `$.fileName` inside it); caught errors' numbers,
  names and messages, a script's own error, `instanceof`, `$.error`; completion values; triple
  quotes and the `||` assignment; `File` and `Folder` reading and writing (encodings, line
  feeds, detection, names, copy, rename, remove, `getFiles`, a file left open), the sandbox
  never left, desktop members unsupported.
- Unit tests of `lex`, `dialect`, `pre`, `path`, `codec`, `errors` and `file`; `tests/run.rs`
  (the parse error of a missing operand is ExtendScript's 23; `scriptArgs.setValue` takes
  strings only, 30477, as recorded).
- `tests/conformance/`: the fifteen cases against `ids-conformance.json`; the ratchet's rules;
  the comparison of values and numbers; the PDF dimension against a reference and against
  paged's own export.
- `tooling/oracle/indesign/scripting/conformance.test.mjs`: the layout, the inputs digest
  (equal to the replay's), the normalisation, every recording current and free of machine
  paths.

## Consequences

- The object-model slice (ADR 1327) and the multi-document host make the document cases pass:
  `app.open` and `app.documents` (session operations over several documents, an IDML opened as
  an untitled document), `Document` `pages`, `textFrames`, `stories`, `saved`, `name`, `save`,
  `close`, `exportFile`, `Page.textFrames`, `TextFrame` `contents`, `geometricBounds` (points and
  the script preferences' unit), `label`, `parentStory`, `Story.contents`, `toSpecifier`,
  `app.pdfExportPresets` and `app.pdfExportPreferences.pageRange`, and InDesign's collection order
  (stacking order). It reaches the host through `host::with_host` and writes a script's pending
  files first (`es::file::flush_all`).
- Follow-ups for paged's core, recorded here rather than built twice in the adapter:
  1. **Sandbox mounts** (`paged-host-api`): a host configures which storage appears at which
     sandbox path (`/c/Jobs` → a server folder, a Macintosh volume's path → another), so the platform paths
     scripts receive resolve without copying; paged's own scripts and the CLI (`--mount`) need the
     same, and a case-insensitive lookup for paths written on Windows or the Macintosh.
  2. **Named folders** (`paged-host-api`): the host names the sandbox's temporary, home and
     documents folders; the adapter's layout (`/tmp`, `/home/user`) becomes the default.
  3. **`FileStat.created_ms`**, which `File.created` reads.
  4. **A sliced nested evaluation** (`paged-action`): `$.evalFile` (and `eval`) run their code
     inside one native call, so the wall clock stops them only when they return; the per-loop
     budget still bounds them.
  5. **Preset names** (Phase 4): InDesign's built-in PDF preset names, also as an install's
     language gives them, map onto paged's profiles.
- A recorded behaviour changes only with a new recording: `run-conformance.sh <case>` re-records
  one case, and the replay refuses a case whose inputs changed since.

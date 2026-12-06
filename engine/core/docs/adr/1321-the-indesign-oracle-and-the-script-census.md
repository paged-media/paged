# ADR 1321 — The InDesign adapter is measured by a desktop oracle and a script census

- **Status:** Accepted 2026-12-06.
- **Scope:** Phase 0 of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md):
  the measurement tools of the InDesign adapter. `tooling/oracle/indesign/scripting/`
  (`run-script.sh`, `semantics-probe.jsx`, `record.sh`, `recorded/semantics.json`);
  `crates/paged-compat-ids-census` (`sources.toml`) and `docs/reference/ids-census.json`; the
  `ids-scripts` lane of the private corpus (`.config/nextest.toml`, profile `corpus`). No
  product crate depends on either; nothing here changes the core.

## Context

PM-0022 builds an adapter that runs InDesign Server's scripts on paged's own object model. Two
questions come before any of it is written: what exactly does InDesign's scripting runtime do
in the corners a script depends on (enumerator values, collection misses, error numbers, units),
and which of its roughly thousand classes do real scripts use, in what order. Neither can be
answered from documentation: the first is behaviour, the second is usage.

## Decision

### The oracle: InDesign desktop runs the script

`run-script.sh` runs a `.jsx` in InDesign desktop exactly as `run-export.sh` runs its driver
(the raw `do script` event with the JavaScript language constant, a long reply timeout, the
shared lock `/tmp/paged-indesign.lock`) and writes what a script runner reports:
`{result, resultType, console, error: {number, message, line}}`. A generated shim sets
`app.scriptArgs` from `name=value` arguments (percent-encoded, so any text crosses), captures
`$.write` / `$.writeln`, gives the desktop the `app.consoleout` InDesign Server has (on
`Application.prototype`: an expando on `app` is dropped without an error), takes the completion
value of `$.evalFile`, restores the script preferences and closes, unsaved, what the script left
open. An InDesign object comes back as its `toSpecifier()`. This is the InDesign half of every
later comparison (PM-0022 §7): the same script, the same result shape, in both runtimes.

`semantics-probe.jsx` (ES3, ours) records 393 observations, each with a stable id, into
`recorded/semantics.json` (`paged.ids-semantics/1`: the InDesign version and locale, the date,
the probe's sha256). `record.sh` generates its two templates with paged-gen in a temporary
directory and lists their `Self` ids for comparison. Values that depend on the application's
session are normalised (an untitled document's number, a document's id in a specifier);
consecutive recordings then agree observation for observation (one that did not, an id
resolved across documents, was dropped). The file
holds only observed behaviour, including InDesign's error messages, which a compatible runtime
reproduces; no documentation or dictionary text. A test fails when the probe changes without a
new recording.

### What the recording says (InDesign 20.0.1, German locale)

- **Enumerators** are objects of class `Enumerator`: `typeof` is `"object"`, `toString()` the
  member's name (`"PDF_TYPE"`), `valueOf()` a 32-bit four-character code (`SaveOptions.NO` =
  1852776480, `"no  "`; `ExportFormat.PDF_TYPE` = 1952403524). Both `==` and `===` with that
  number are true; `==` with the name is false. A property accepts the number in place of the
  enumerator and refuses the name (error 30477). The members and numbers of `ExportFormat`,
  `SaveOptions`, `NothingEnum`, `MeasurementUnits`, `UserInteractionLevels`, `Justification`,
  `RulerOrigin`, `SpecialCharacters`, `ScriptLanguage` and `LocationOptions` are recorded.
- **Collections.** An index out of range, `item(name)` and `itemByName` of a missing name
  return an object that serialises as `null`, whose `isValid` is false and whose first property
  read throws `ReferenceError` 45 "Object is invalid". `[-1]` is the last item. `everyItem().p`
  is a flat array; a nested `everyItem()` flattens one level (all paragraphs of all stories in
  one array); `getElements()` gives the resolved objects. `itemByID` finds an object of that id
  anywhere in the document, whatever the collection.
- **Identity and specifiers.** Two reads of one object are `==` and `===`. A reference read by
  index is specified by index (`/document[@id=1]/text-frame[0]`), keeps its object while that
  object lives, and then names whatever holds the index; `getElements()` gives id specifiers
  (`//text-frame[@id=517]`). A story is `/document[@id=1]//story[@id=499]`, a paragraph
  `…/paragraph[0]`; `firstItem()` is `[@location=first]`, a name `[@name="…"]`, a range
  `(a to b)`, `everyItem()` the collection's path without a selector.
- **Ids.** InDesign does not keep an IDML's `Self` ids: it numbers the objects afresh on every
  open (small integers, the same for the same file), even those of its own IDML export.
- **Errors** carry numbers that do not depend on the locale: 45 invalid object, 30476 removed
  object, 30474 read-only property, 30477 wrong type or parameter, 30481 out of range, 30480 a
  unit string it cannot read, 55 a member a DOM object does not have (read or write), 24 "is
  not a function" (a `ReferenceError`), 2 an undefined variable, 21 `null` is not an object,
  25 and 17 syntax errors, 90884 `activeDocument` with no document window, 90886 `selection`
  likewise, 90938 `fullName` of an unsaved document, 29446 a missing file; `new Error(m)` has
  number 1. `instanceof` is true across every error class. InDesign's messages follow the
  install's language; the engine's own (`… is undefined`) are English.
- **Units and rulers.** `scriptPreferences.measurementUnit` wins over the view preferences;
  Q, Ha, American points, bai, mils and U are refused silently (the unit reads back
  `AUTO_VALUE`); pixels are points; a cicero is 12.787875 pt to InDesign but 12.7872 pt to
  ExtendScript's `UnitValue`. Bounds are `[y1, x1, y2, x2]`, the zero point `[x, y]`. Under the
  spread origin an item's x counts from the spread's left edge, under the spine origin from the
  binding (negative on a left page); a page's `bounds` are spread coordinates whatever the
  origin, moved only by the zero point.
- **Text.** Writing `contents` applies the language's typographer's quotes (German „…“, and ‘
  for an apostrophe). Words keep their punctuation; an en dash splits words, an em dash is none.
  `contents` holds a forced line break as U+000A, a column break as U+000D, the page number as
  U+0018, an anchored object as U+FFFC, and the other special characters as their code points,
  while `characters[i].contents` returns a `SpecialCharacters` enumerator for them (not for a
  tab or an anchored object). A frame's `contents` is the text it holds.
- **Documents.** An opened IDML is an unsaved untitled document. Without windows, as a server
  opens them, `app.documents` is in opening order and `activeDocument` throws 90884; with
  windows the newest is `documents[0]` and active.
- `scriptArgs.getValue` of an unset name and `extractLabel` of a missing key return `""`;
  `setValue` and `insertLabel` take strings only (30477).

### The census: which members scripts use

`paged-compat-ids-census` is a developer tool, a workspace member no product links. A script's
ExtendScript directives (`#target`, `#targetengine`, `#include`, `#includepath`, `#script`,
`#strict`, `#engine` and their `//@` spellings) are recorded and blanked; ExtendScript's own
syntax is rewritten where every member use survives (a triple-quoted string becomes `''`,
E4X's `for each (` becomes `for (`); a compiled `@JSXBIN@` file is counted and not read
(PM-0022 §5). The rest is parsed by Boa (`boa_parser` 0.22 with Annex B, as the runtime will
parse), as a script, then as a module (UXP plugin code), then as the body of an async function
(how UXP runs a file); a `boa_ast` visitor collects every member name read, written (a compound
assignment or `++` both) or called, and the global names the feature flags need. A script the
parser refuses is scanned lexically and marked `lexical`. Feature flags: includes, a persistent
engine, `$`, `File`/`Folder`, E4X syntax, triple-quoted strings, the `XML` class, `UnitValue`,
`.jsxbin`, `doScript` (with a language), `Socket`, ScriptUI, `app.activeDocument`,
`app.selection`, `app.scriptArgs`, `exportFile`, `place`, data merge, GREP and text
find/change, UXP.

The counts are untyped: `contents` on a story and on a cell are one name. Typing each use by
its receiver (`Story.contents`) needs the adapter's object-model description (ADR 1320), which
covers the first slice's classes; `typed::ObjectModel` is where it joins, once the description
reaches the classes the census sees most.

**The public input set** is `sources.toml`: 40 repositories of InDesign scripts under
OSI-approved licences (MIT, BSD, Apache, GPL, MPL, EUPL), each by URL, pinned commit, SPDX
licence and globs, fetched into a cache outside the repository (`$PAGED_IDS_CENSUS_CACHE`).
A file whose bytes another file already had is counted once; a script whose `#target` names
another application is left out.

**Privacy**, after the IDML census's rule (aggregates only, a value only where several
documents carry it): a member name is published only when at least 3 scripts from at least 2
repositories use it, and only names that are identifiers. Nothing else of a script is kept:
no snippet, path, script identifier or comment. Committed: `docs/reference/ids-census.json`
(`paged.ids-census/1`): totals per source, script counts by extension, language, host and
feature, and per member the scripts and repositories that use it and how many read, write or
call it. Regenerating needs the network, so CI cannot; the file records the sha256 of
`sources.toml` and of the input set (every file's source, path and content hash, sorted), the
command prints the latter, and tests fail when `sources.toml` changed without a new census or
when a published name breaks the rule.

**The private lane** counts the owner's production scripts under
`$PAGED_CORPUS_DIR/ids-scripts` (each directory one project) the same way and writes only into
the target directory; without the corpus it reports `unavailable` through paged-test-resources,
and fails under `PAGED_REQUIRE_CORPUS=1`.

### Census v0

798 scripts from 40 repositories (810 files, 11 duplicates, 1 for another application); 96.0 %
parse, 3.6 % need the lexical scan, 0.4 % are `.jsxbin`, 1.8 % are UXP. Of the scripts, 33.8 %
read `app.activeDocument`, 29.6 % use `$`, 24.7 % `File`/`Folder`, 20.8 % `doScript` (20.2 %
with a language: the undo-wrapping idiom), 20.3 % ScriptUI, 16.0 % `#include`, 14.2 %
`app.selection`, 5.0 % `#targetengine` and `place`, 4.1 % GREP find/change, 3.9 % `exportFile`,
1.4 % triple-quoted strings, 1.3 % E4X, 0.4 % `app.scriptArgs` and `Socket`, none data merge:
public scripts are desktop tools, which is why the private lane of server scripts matters.
854 of 4,787 member names pass the privacy rule. The most used: `length`, `name`, `add`,
`activeDocument`, `selection`, `push`, `documents`, `close`, `join`, `parent`, `doScript`,
`constructor`, `pages`, `show`, `properties`, `item`, `ENTIRE_SCRIPT`, `JAVASCRIPT`, `remove`,
`hasOwnProperty`, `contents`, `replace`, `text`, `writeln`, `isValid`, `open`, `value`, `slice`,
`textFrames`, `width`, `everyItem`, `geometricBounds`, `split`, `fileName`, `itemByName`,
`match`, `toString`, `scriptPreferences`, `fullName`, `onClick`.

The scan also says what the runtime's parser must accept beyond ECMAScript with Annex B:
13 scripts (1.6 %) make an assignment the right operand of `&&` or `||` without parentheses
(`doc || doc = app.activeDocument`), which ExtendScript reads as `doc || (doc = …)`; 11 use
triple-quoted strings, 10 E4X, and 5 `#include` a resource in the middle of an expression.

### How coverage will weight members

From Phase 1 a member's weight is its document frequency: the scripts that use it, typed as
`Class.member` through the object-model description, from the public census and the private
lane counted alike (the private lane's share is set when it arrives). The adapter's coverage
is the weight of the members it supports over the weight of all, a ratchet that only rises; a
member it does not support throws an error shaped like InDesign's (the recorded numbers) and is
counted, never a silent no-op.

## Consequences

- The adapter reproduces the recorded behaviour at its boundary; paged's own object model keeps
  its own semantics (PM-0022 §2), and the recording says what the mapping must translate.
- Re-record on a conscious InDesign upgrade, one diff per observation line; the recording's
  messages are those of the recording host's language.
- A source added to `sources.toml` is fetched and counted in the same commit; the census grows
  by its inputs, never by hand.
- The census parses with Annex B as the scripting runtime does since
  [ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md).
- The recording settles numbers [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md)'s
  description holds as `tbd`: the enumeration values and error numbers there are checked
  against it, and a confirmed one changes its `source`.

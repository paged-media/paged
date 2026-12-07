# ADR 1320 — The InDesign object model is described in TOML, generated, and measured from its bindings

- **Status:** Accepted 2026-12-06. Amended 2026-12-06 by
  [ADR 1326](1326-extendscript-runs-as-extendscript-and-conformance-is-measured.md): the
  preprocessor includes files, `$` has its members, the engine's errors take ExtendScript's
  numbers and names also in a `catch` block (the `include` number, 48, is observed), and
  `app.scriptArgs.setValue` takes strings only, as InDesign does. Amended 2026-12-07 by
  [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md): an addressed class's `specifier` names the element of its
  specifiers (`text-frame`), an `object:` binding may name a collection of paged's object model
  (`object:doc.pages`), an application collection's items are the adapter's own objects, and
  every binding kind runs: the seed's `notYetBound` and `unsupported` members are bound. Amended
  2026-12-07 by [ADR 1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md):
  the type `null` (a member that reads null for nothing), and `ids-dom.json`'s
  `census.weightedMembers`, the census's weighted coverage `dom-gen` holds as a ratchet.
- **Scope:** the compatibility adapter `paged-compat-ids-dom`
  ([PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md)): its description
  (`dom/classes/*.toml`, `dom/enums/*.toml`, `dom/errors.toml`), its generator (`dom-gen`, feature
  `gen`), the tables it writes (`src/generated/`), `docs/reference/ids-dom.json`, and the Phase 0
  runtime (`run`). Builds on [ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md).

## Context

InDesign's scripting object model has about a thousand classes, each with members, and several
hundred enumerations whose values are four-character codes read as integers. PM-0022 builds it in
the order real scripts use it, measures coverage as a ratchet, and forbids copying Adobe's files
or dictionary dumps: the description is written by us, from public documentation and observed
behaviour. It must say, member by member, what paged does for it, so that coverage is computed
rather than claimed and a member paged does not support throws instead of doing nothing.

And the model is not paged's. paged has its own vocabulary: the catalog's address kinds and
property schemas (ADR 132), and the object kinds the plugin contract's `host.objects` reads from
them. Documents, collections, plural reads and writes, properties and units belong to paged's own
object model (ADR 1319); the adapter maps InDesign's names onto it.

## Decision

**1. The description.** One TOML file per class and per enumeration, and one for the errors, in
the adapter crate. A class names its `extends`, its `collection` (the collection class's name), its
`address` (the paged address kind its objects name; none for the adapter's own objects, the
application and its preferences) and its `specifier` template. Each member has a `type`
(`string`, `number`, `bool`, `bounds`, `array`, `any`, `undefined`, `file`, `enum:<Name>`, a class
or a collection, `|` joining alternatives), `units` (`h`, `v`, `bounds`, `point`, `typo`,
`stroke`, `angle`, `none`: what the measurement-unit preference and the ruler origin convert),
`access` (`r`, `rw`), `kind` (`property`, `method`), and one `bind`:

| Binding | Meaning |
|---|---|
| `object:<kind>.<member>` | A member of paged's own object model (an object kind of the catalog's object schemas and a path of it). The preferred target. |
| `path:<catalog path>` | A catalog property path on the class's address kind; `path@doc:` on the object's document. Valid until paged's object model, generated from the same paths, carries the member. |
| `collection:<selector>` | The objects a paged selector names, `{self}` the object's address. |
| `session:<op>` | A host operation (ADR 1319): `documents`, `open`, `save`, `close`, `export`, `host-name`, `document-name`, `document-path`. |
| `native:<resolver>` | A resolver of the adapter's own: InDesign semantics paged does not share (`app.scriptArgs`, the emulated version, the script preferences). |
| `noop:<reason>` | Kept and read back with no effect, for the stated reason (a server redraws no screen); a writable one names its `default`. |
| `const:<json>` | A constant. |
| `unsupported:<code>` | Refused with an error naming the code, and counted; `needs` says what paged's object model needs before it can be bound. |

An example, `dom/classes/TextFrame.toml` (abridged):

```toml
name = "TextFrame"
collection = "TextFrames"
address = "frame"
specifier = "{parent}/textFrame[@id={id}]"

[[member]]
name = "geometricBounds"
type = "bounds"
units = "bounds"
access = "rw"
bind = "object:frame.frameBounds"

[[member]]
name = "label"
type = "string"
access = "rw"
bind = "unsupported:script-label"
needs = "object:frame.label (an item's plain-text label; paged's labels take only x-paged: keys with a JSON value)"
```

An enumeration lists its values in order with `value`, the optional `fourcc` whose big-endian
bytes are the value, the optional `idml` spelling, and `source`: `public-doc`, `observed` or `tbd`
(the desktop probe, recording into `tooling/oracle/indesign/scripting/recorded/semantics.json`,
confirms a `tbd` number). An enumeration may name the catalog row its IDML spellings are values of
(`catalog = "frame.frameStrokeEndCap"`). The errors file gives each `pagedCode` the number scripts
read from `e.number`, a message template and its source (`paged` for a condition InDesign has no
counterpart for, a run's budgets).

**2. The generator.** `cargo run -p paged-compat-ids-dom --bin dom-gen` loads the description
into the runtime's own types (`description.rs`), checks it, and writes `src/generated/classes.rs`,
`enums.rs` and `errors.rs` (static tables, `#[rustfmt::skip]`) and
`docs/reference/ids-dom.json`; `--check` writes nothing and fails on a stale file. The checks:
names are unique; a base class exists and no class extends itself; an address is an address kind
of the catalog and an addressed class has a specifier; every member has a binding, and a type
whose names exist; an `object:` binding names an object kind and member of
`api_catalog().object_schemas`, on a class whose objects are of that kind, writable only where the
row is `readWrite`; a `path:` binding names a row of `property_schemas` for the class's address kind
(concrete keys match their pattern, `labels[Label]` → `labels[key]`), with the same access rule; a
`collection:` selector parses with `paged_wire`'s grammar; a `session:` or `native:` target is one
the runtime knows; a constant and a default are JSON or `Enum.NAME`; an unsupported code is
kebab-case; enumeration values are unique, a `fourcc` is its value, and every `idml` spelling is a
value of the enumeration's catalog row, and of the row of a member typed by it; every code the
runtime throws is described; and every class is reached from `Application` through member types (a
collection reaches its items) and base classes.

**3. Coverage is computed.** A member counts as implemented unless its binding is `unsupported`
(a missing binding does not load). `ids-dom.json` carries the totals, per class and per binding
kind, and `runnable`: the members bound to what this runtime already executes. It lists every
`needs` with the members waiting on it: the input to paged's own object model.

The seed is the Phase 1 slice: Application (`documents`, `open`, `scriptArgs`, `name`, `version`,
`scriptPreferences`), ScriptArg, ScriptPreference, Document (`name`, `fullName`, `pages`,
`spreads`, `stories`, `textFrames`, `save`, `close`, `exportFile`), Spread, Page, TextFrame
(`contents`, `geometricBounds`, `label`, `overflows`, `parentStory`, `nextTextFrame`,
`previousTextFrame`), Story (`contents`, `paragraphs`, `textContainers`), Paragraph; and
ExportFormat, SaveOptions, NothingEnum, MeasurementUnits, UserInteractionLevels, AutoEnum. It has 9
classes and 40 members: 32 bound (80 %), 8 unsupported, 11 runnable now.

**4. The runtime, Phase 0.** `run(host, RunRequest { language, source, origin, args, budget })`
runs a script in the one sandbox (ADR 1319) and answers `RunOutcome { result, error, console,
script_args_out, unsupported }`.

- ExtendScript gets `app`, the enumerations as globals and `$` (`$.writeln`, `$.write`); the
  preprocessor (`es/`) reads the directives and blanks their lines, and refuses `#include` until
  Phase 1. UXP gets `require("indesign")` (the application and the enumerations),
  `require("uxp").script.setResult` and `console`.
- Each object of the model is a proxy whose traps dispatch every member through the tables; an
  enumeration value is an object whose `valueOf` is its number and whose `toString` is its name,
  one object per value. The result is typed as InDesign Server types it: `Undefined`, `Null`,
  `Bool`, `Int`, `Double`, `String`, `List`, `Object { specifier, class }`, `Enum { name, value }`.
- `app.scriptArgs` reads the request's arguments and returns them as the script leaves them. The
  script preferences are kept in the host's state slot (`DomSessionState`) and last for the session;
  a written value is checked against the member's type and refused with `invalidValue`.
- Nothing is silent: an unknown member throws `unknownMember` (number 55, ExtendScript's "Object
  does not support the property or method"), a described member whose binding this runtime does
  not execute yet throws `notYetBound`, an unsupported one `unsupported` (both number 55, the
  message saying which, both counted in `unsupported`), a read-only one `readOnly`. Engine errors
  take ExtendScript's numbers (2 for an undefined name, 21 for a property of `undefined`, 24 for a
  call of a non-function, 25 for a syntax error) and their line; a script's own `e.number` is kept;
  the budgets answer `overBudget` and `overTime`.

## Evidence

- `crates/paged-compat-ids-dom/tests/description.rs`: the description passes its checks; the
  generated files are current and the runtime's tables equal the loaded description; coverage
  equals the count of bindings; and each check fires on a description that breaks it (an `object:`
  or `path:` binding to no row, an object kind that is not the class's, a writable binding to a
  derived row, an unknown host operation or resolver, a selector that does not parse, a constant
  that is not JSON, a code that is not kebab-case, an unknown type, an IDML spelling outside its
  catalog row and outside a typed member's row, an unreachable class, a member with no binding).
- `crates/paged-compat-ids-dom/tests/run.rs`: the typed completion values; enumeration identity,
  comparison and printing; `$.writeln` and `$.write` on the console and the host; script arguments
  in and out; the application's name and version; preferences across runs and their checks; every
  unbound kind of member throwing its error and being counted, catchable as InDesign's errors;
  engine errors' numbers and lines; both budgets; Annex B and the directives in ExtendScript; a
  script read from the sandbox; UXP's modules and result.

## Consequences

- A member is bound by editing its TOML file and running `dom-gen`; a binding to a path paged
  does not have fails the generator, so the description cannot claim what paged does not carry.
- Phase 1 maps `object:`, `collection:` and the document `session:` bindings onto paged's own
  object model and the host. What that object model needs for the slice is listed under `needs` in
  `ids-dom.json`: a frame's text (`frame.contents`), its overflow (`frame.overflows`), its story
  (`frame.story`), a plain-text item label (`frame.label`: paged's labels take only `x-paged:`
  keys with a JSON value), a page's name and spread (`page.name`, `page.spread`), a story's
  paragraphs as range objects and its frames (`story.paragraphs`, `story.frames`).
- The `tbd` numbers (the ExportFormat and UserInteractionLevels values, AutoEnum, AGATES, and the
  `readOnly`, `invalidValue`, `invalidParameter`, `include` and `internal` error numbers) are the
  desktop probe's to confirm; a confirmed number changes its `source`.
- Boa records positions only at some instructions, so an error's line is the nearest recorded one;
  an undefined name's line is refined to where the name occurs.
- Promise jobs are not run in Phase 0 (a UXP script's synchronous part is the run), and Boa's own
  clock is used natively (the epoch on wasm, ADR 1059).

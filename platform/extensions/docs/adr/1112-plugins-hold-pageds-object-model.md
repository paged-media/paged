# ADR 1112 — Plug-ins hold paged's object model (`host.model`), answered by the engine's own

- **Status:** Accepted 2026-12-06; amended 2026-12-08 (a call is a host operation, its run without a wall clock).
- **Scope:** `packages/plugin-api/src/model.ts` (the shapes every kind shares: `ModelSurface`,
  `ModelObjectBase`, `ModelCollection`, `ModelEveryItem`, `ModelDocumentLifecycle`,
  `ModelReference`, `ModelValueOptions`, and `ModelDoor`, the `BundleHost` member `model` that
  `host.ts`'s `BundleHost` extends) and `model.generated.ts` (every kind), exported from the
  contract's index; in `packages/plugin-sdk/src`: `model.ts` (`createModelSurface`,
  `bundleHostModel`, `ModelError`, `modelScript`), `model-table.generated.ts`, the wiring and the
  flag `model@1` in `host-impl.ts` (whose media part names moved to `media-names.ts`, so the file
  stays under its size record); `scripts/gen-object-model.mjs`; `apps/cli` (`paged-node
  run` modules get `paged.model`); the engine's `paged.object` and the every-item fix in
  `crates/paged-script/src/object_model.js` (engine ADR 1322, amendment 1). plugin-sdk and
  plugin-api move to 0.74.3-canary.120, `API_VERSION` to 0.2.565. Phase 1 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md) (§2: "the same model
  reaches plug-ins through plugin-sdk and `paged-node`").

## Context

Engine ADR 1322 gave `paged.*` scripts paged's own object model: documents, references that name
their document and resolve on every access, collections, every item at once, whole-object
properties, units and origins, methods — generated from the scripting catalog, interpreted by one
script (`object_model.js`) that every run evaluates. It ended with "plugin-sdk's TypeScript side
of the model is a later task; it reads `object-model.json`".

A plug-in reached the document through `host.objects` (ADR 329): addresses and paths, one
document, points only, no references, no collections, no every-item operation. PM-0022 §2 asks for
the same model in plug-ins and `paged-node`, and for one implementation of each capability,
reached identically from every surface and checked mechanically.

The plug-in runs in its own JavaScript realm (the editor's main thread, the headless host's Node
process, an isolate later) and talks to the engine across the worker and wire boundary, where every
answer is asynchronous; `object_model.js` runs inside the engine's Boa sandbox, synchronously,
against `paged.*` functions most of which no plug-in door has (`paged.paragraphs`,
`paged.insertTextFrame`, `paged.duplicateElements`, `paged.address`, …).

Two designs were weighed:

1. **A second interpreter in the plug-in's realm**, written in TypeScript from the same table,
   calling `host.objects` and typed core commands, with a conformance test holding it to the
   engine's. Every member would be implemented twice — units and origin conversion, reference
   rows, collection sources, the every-item batch, the read-only and value refusals — and every
   `paged.*` function a method calls would need a plug-in door mapped onto it. Two
   implementations, held together by a test.
2. **The engine's model, reached from the plug-in's realm.** Every host already has the door to
   the engine's scripts: `executeScript` and its host-object loop (`runScriptWithObjects`, ADR 329),
   which the editor, the headless host and the Node CLI drive. A call of the plug-in's model is a
   `paged.*` script that performs exactly that call.

## Decision

**1. One implementation: every call is one script run.** `host.model` writes, for each read, write
or method call, a script that turns the reference into the engine's object again, performs the
member as a script would (`page.insertTextFrame(bounds)`, `frame.get(path, options)`,
`collection.everyItem().frameOpacity = 25`), and prints the answer as JSON with every object in it
as a reference (`{ $ref: { document, address, kind } }`, a document `{ $doc }`). The plug-in side
interprets nothing: units, origin, references, collections, every-item batches, refusals and the
undo step are `object_model.js`'s. The runtime knows only which member of a kind is a collection
(and the kind of its items) and which method reads or writes, from a generated table.

**2. A reference crosses runs as its JSON.** An object's `toJSON()` is `{ document, address }` in
both realms. The engine gains `paged.object(json)` (engine ADR 1322, amendment 1), the inverse:
the reference as an object again, resolved on every access, so a deleted item or a closed document
reads nothing and `isValid` says so in a later run exactly as in the run that made it. `kind` names
the model's kind where the address alone does not. A plug-in keeps a reference as long as it likes;
`host.model.object(json)` makes one from stored JSON.

**3. The surface** (`BundleHost.model`, `supports("model@1")`, static):

- `units`, `origin`, `dpi` — the plug-in's settings, sent with every call (a call's own
  `{ units, origin, dpi }` overrides them, as in a script).
- `activeDocument()`, `documents()`, `open(path, options?)`, `create(options?)`,
  `object(reference)`.
- Every object: `kind`, `address`, `document`, `isValid`, `properties`, `get(path, options?)`,
  `set(path, value, options?)`, `setProperties(values)` (one `paged.batch`: the script's
  `object.properties = values`), `equals`, `toJSON`; its kind's collections and methods.
- A collection: `length`, `[index]`, `item(index | name)`, `itemByName`, `itemById`,
  `where(selector | predicate)`, `everyItem()`, `toArray`, `map`, `forEach`, `filter`, and
  `for await`. A selector is the engine's. A predicate is a function of the plug-in's realm: it runs
  here on the items the engine lists, and the call that follows acts on the items it accepted
  (the engine's `where(o => kept.has(o.address))`).
- Every item: `length`, `properties`, `get`, `set` and `setProperties` (one `paged.batch`, all or
  nothing, one undo step), `call(method, ...args)`, `toArray`.
- A document: `handle`, `name`, `path`, `modified`, `pageCount`, `save`, `saveCopy`, `close`,
  `export`, `render`, `package`, `fillTemplate`, `activate`, `object(address)`. A script's
  `Document.within(f)` has no counterpart: every call of `host.model` names its document already.
  `Document.signOff` has none either (2026-12-16): a plug-in asks the host for a sign-off
  ([ADR 1114](1114-a-plug-in-asks-for-a-sign-off.md)).

Every answer is a Promise: a member the script reads as a property (`isValid`, `length`,
`properties`, a document's `name`) is a property whose value is a Promise. A row is read with
`get` and written with `set`, never by assignment (an assignment cannot be awaited). A refusal
rejects with `ModelError`: the engine's message and, when it gave one, its `code`
(`invalidValue`, `noDocumentHost`, …).

**4. Generated from the description.** `scripts/gen-object-model.mjs` reads the engine's
`docs/reference/object-model.json` (and the vendored catalog, for each method's `paged.*`
function: its parameters' names, and whether it reads or writes) and writes
`plugin-api/src/model.generated.ts` — for every kind `Model<Kind>Properties` (what `get` answers,
by row: the catalog's types, a reference row as the object of its kind, `| null` where the row is
nullable), `Model<Kind>Writes` (the writable rows; a length also as a string with its unit, a
reference also as an address), and `Model<Kind>` with its collections and typed methods;
`ModelKindMap`, `ModelUnits`, `ModelOrigin` — and `plugin-sdk/src/model-table.generated.ts`.
`--check` runs in `extensions / bun test`; `test/model.spec.ts` compares both files with the
generator's output and holds the runtime to every member the description lists. A new row,
collection or method of the engine's model reaches plug-ins with a regenerate and no hand edit.

**5. Gates.** Reads need `capabilities.document.read` (thrown in 'enforce', like every read door);
writes, and methods whose function the catalog lists as anything but a read, need
`capabilities.document.write` (rejected with `denied:`); the lifecycle needs
`capabilities.documents.open` (`open`, `create`, `close`, `activate`) or `.export` (`save`,
`saveCopy`, `export`, `render`, `package`). A run reaches `plugin:` addresses through the plug-in's
own gated `host.objects`.

**6. The documents API where a host offers it.** The editor, the headless host and the Node CLI
hold one document (engine ADR 1323: handle 0); opening, creating, saving, exporting and closing
reject there with the engine's `noDocumentHost`. On a host whose engine runs on paged's document
host (`paged_host::App`) the same calls open and export documents, with no change here.

**7. `paged-node`.** A plug-in loaded with `--plugins` gets `host.model` from the headless host the
CLI builds on; a `paged-node run` module gets the CLI's own as `paged.model`, and a write through it
counts as a write, so the run saves.

## Evidence

- `packages/plugin-sdk/test/model-parity.spec.ts` — the conformance test: twenty-three operations
  (inserting frames, a label, story text, an every-item write, a whole-object write, a selector, a
  predicate, an id, an index, a frame's and a page's reads, units and origin, a duplicate, a delete,
  validity, a reference through its JSON, `inspect`) run once as one `paged.*` script and once
  through `host.model`, each on a fresh blank document: every read is the same JSON, and
  `paged.digest()` (every page's display list and the model's state hash) is the same.
- `packages/plugin-sdk/test/model.spec.ts` — the generated files are current; every member the
  description lists exists; documents, collections, references, units, every item (one undo step,
  all or nothing, empty collections), refusals with their code, the lifecycle's `noDocumentHost`,
  and the gates.
- `apps/cli/test/cli-model.spec.ts` — a plug-in's typed command works through `host.model` under
  `paged-node invoke`, its write is saved and reads back through the CLI and through a `paged.*`
  script of the same session; a `run` module's `paged.model` writes and saves.
- Engine: `crates/paged-script/tests/it/object_model.rs` —
  `a_reference_crosses_runs_as_its_json` (on a document host: across runs, across documents, units,
  a closed document), `inside_one_document_a_reference_s_json_is_the_object_again`, and the
  every-item test's empty collection.

## Consequences

- One object model, two doors, held equal by construction and by the parity test: a script and a
  plug-in read and write the same document the same way.
- A call costs one script run (the engine evaluates the model's bootstrap with every run, a few
  milliseconds in the headless host); a plug-in that touches many objects reads and writes them
  through `everyItem()` and `properties` instead of one call per object. A sequence of writes is a
  sequence of undo steps; one call is one step.
- A predicate runs in the plug-in's realm on what the engine listed; the call after it is a second
  run, so a document changed in between is read afresh, as every collection is.
- A plug-in command invoked from a `paged.*` script may use `host.model` (its runs execute while
  the outer script waits on the host).
- An engine built before `paged.object` refuses every call with a message that names it.
- `host.objects` stays: plug-in kinds (`plugin:` addresses) and typed commands are its; the model
  covers the engine's kinds.

## Amendment — 2026-12-08: a call is a host operation, with no wall clock

A call's run named no budget, so the engine gave it a user script's: the editor console's 2 s
wall clock. The deadline is read between slices and at a host function's entry, never inside
one, so it could not stop the engine's work in a call; it could only report a call whose write
had committed as failed. The data module's merge (`doc.dataMerge`, data ADR 567) did exactly that
on a loaded runner: `merge: runtime budget exceeded` after its one undo step had landed (engine
[ADR 1350](../../../../engine/core/docs/adr/1350-data-merge-is-one-implementation-in-the-engine.md),
amendment 1).

A call of `host.model` is a host operation, not a user script: its run is the SDK's own
expression around one member of the engine's model, and a predicate runs in the plug-in's realm.
`bundleHostModel` sends every run with `budget: { wallClockMs: 0 }`: no wall clock; the engine's
loop, recursion and stack guards stand, so a runaway in the model's own script still stops. A
script keeps its own budget (`host.runScript`, the editor's console, `paged script`), and so does
a plug-in command a script invokes: its model calls run while the script waits on the host. The
contract moves to plugin-sdk 0.74.3-canary.128, `API_VERSION` 0.2.573.

Evidence: `test/model.spec.ts`, "host.model's runs are host operations" (the run's
`executeScript` carries `{ wallClockMs: 0 }`).

## Related

- Engine [ADR 1322](../../../../engine/core/docs/adr/1322-pageds-object-model-references-collections-every-item-units.md)
  (the model, `object-model.json`) and its amendment 1 (`paged.object`);
  [ADR 1323](../../../../engine/core/docs/adr/1323-scripts-open-save-and-export-documents-on-the-application-host.md)
  (the document lifecycle on a host).
- [ADR 329](329-plugins-contribute-a-typed-object-model.md) — `host.objects`, the script bridge
  whose loop every call rides.
- [ADR 324](324-node-cli-over-the-headless-host.md) — the Node CLI.
- [docs/development/surface-parity.md](../../../../docs/development/surface-parity.md) — the
  surface-parity programme this extends to the object model.

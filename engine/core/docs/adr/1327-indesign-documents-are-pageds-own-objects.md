# ADR 1327 — InDesign's documents, pages, stories and text frames are paged's own objects: the first mapping slice

- **Status:** Accepted 2026-12-07. Amended 2026-12-07 by
  [ADR 1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md): the ruler origin,
  `AUTO_VALUE`, ciceros and agates, a group member's bounds, `add` and the page-item kinds of
  the "left" list are closed. Amended 2026-12-07 by
  [ADR 1345](1345-text-in-pageds-object-model-units-ranges-insertion-points.md): `frame.frameText`
  is written in paged's model and `TextFrame.contents` binds to it (the adapter's own locating of
  a frame's range is gone; closed in the "left" list).
- **Scope:** Phase 1, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): the mapping of
  `paged-compat-ids-dom` (`src/dom/`: `mod.rs`, `doc.rs`, `coll.rs`, `convert.rs`,
  `export.rs`; `src/model.rs` and `model.js`; the description `dom/classes/*.toml`,
  `dom/enums/PageRange.toml`, `dom/errors.toml`; `docs/reference/ids-dom.json`), the
  conformance ratchet `docs/reference/ids-conformance.json`, the harness's runners
  (`tests/conformance/harness.rs`, `paged-cli`'s `tests/it/ids_surfaces.rs`); in paged's core:
  `paged-script` (`embed.rs`; `object_model.js`'s positions; `paged.paragraphs`),
  `paged-host-api` (`profiles.rs`; the test host's profiles), `paged-cli` (`paged ids run
  --then` and its font flags). Amends
  [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md) (the
  description's `specifier` and `object:` bindings), [ADR 1322](1322-pageds-object-model-references-collections-every-item-units.md)
  (positions, paragraphs), [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md)
  (profiles defined once) and [ADR 1326](1326-extendscript-runs-as-extendscript-and-conformance-is-measured.md)
  (the nine document cases; the `to-specifier` case).

## Context

ADR 1326 left the adapter able to run ExtendScript and to measure it against InDesign, but every
document member threw `notYetBound`: six of the fifteen conformance cases passed, the nine that
open a document stopped at `app.open`. ADR 1322 had meanwhile given paged its own object model —
documents, references, collections, every item, units — and the rows the mapping needs (a frame's
story, page, text and overflow, a story's frames, a page's spread and name, a plain-text label).
PM-0022 §2 makes the adapter a mapping onto that model: it holds InDesign's names, numbers, units
and spellings, never a second implementation, and what paged lacks is added to paged first.

## Decision

### 1. The adapter's run holds paged's own object model

`paged_script::embed_on_host` arms `paged.*` on the run's document host, as `run_on_host` does
for a paged script; `Embedded::install` puts the bridge and the object model into the adapter's
context and answers the `paged` object, removing the `paged` and `console` globals again (an
ExtendScript has neither); `Embedded::finish` folds each document the run wrote into one undo
step. The object model holds the bridge lexically, so it works without the global.
`model.js` wraps it in a door of plain values — handles, paged addresses, catalog paths, paged's
unit names — that the Rust mapping calls (`model.rs`): `open`, `documents`, `info`, `state`
(closed, removed, there), `get` and `set` of a row in a unit, `items` of a model collection,
`query` by selector, `save`, `close`, `exportFile`. Every read and write is a member of paged's
model; the door only turns its objects into addresses.

### 2. The bindings

| InDesign | paged |
|---|---|
| `app.open(file, showingWindow)` | `paged.open` — an IDML as an untitled copy (InDesign converts it), paged's own document (also under an `.indd` name, PM-0022 §3) as itself; an InDesign document is refused naming `paged ids converter` (Phase 3A opens the sibling IDML) |
| `app.documents`, `app.activeDocument` | the host's documents, in the order they were opened (a window reorders them, ADR 1354); the active one is the last opened with a window (a server opens with `showingWindow` false, and then none is: 90884, as the desktop answers) |
| `Document` `name`, `fullName`, `saved`, `modified` | the host's document info; `fullName` a `File`, 90938 while untitled |
| `Document` `pages`, `spreads`, `stories` | the model's collections `doc.pages`, `doc.spreads`, `doc.stories` |
| `Document.textFrames`, `Spread.textFrames`, `Page.textFrames` | the selectors `{self} > spread > page > textFrame, {self} > spread > textFrame` and their spread's and page's, in InDesign's stacking order (each spread's front first) |
| `Document` `save`, `close(SaveOptions, file)`, `exportFile` | the model's `save`, `close`, `export` (§4) |
| `Page` `name`, `bounds`, `parent`, `documentOffset`, `index` | `page.name`, `page.pageBounds`, `page.spread`; positions in `doc.pages` and the spread's `pages` |
| `Spread.pages` | `spread.pages` |
| `Story` `contents`, `paragraphs`, `textContainers` | `story.content`, the model's `story.paragraphs`, `story.frames` |
| `Paragraph.contents` | the range's `content`, with the paragraph mark InDesign's text has (`\r` but on the last) |
| `TextFrame` `contents` | read `frame.frameText`; written as the `content` of the story range the frame shows (located from the story's text, the thread's frames' texts and `paged.paragraphs`' ranges), so an overset frame's hidden text and the thread's other frames' stay, as InDesign leaves them |
| `TextFrame` `geometricBounds`, `label`, `overflows`, `parentStory`, `parentPage`, `next`/`previousTextFrame` | `frame.frameBounds` in the script's unit, `frame.label`, `frame.overflows`, `frame.story`, `frame.page`, `frame.nextTextFrame`/`previousTextFrame` |

Every class has `id`, `index`, `parent`, `isValid` and `toSpecifier` where InDesign has them.
`app.serverSettings` (`ServerSetting`: `port`, `adminPort`, `configuration`, `hostName`,
`useConsole`, `useErrorList`, `maximumErrors`, `imagePreview`; the error list's two writable) and
`app.errorListErrors` (`ErrorListError`: `listErrorCode`, `listErrorLevel`, `listErrorMessage`,
`listErrorTime` as a `Date`) read what the instance keeps in its host's state (engine ADR 1329):
the defaults and an empty list on a host no server configured. The description has 13 classes and
96 members, all bound and all run (ADR 1320's seed: 41, 33 bound, 12 run).

### 3. What the adapter keeps: InDesign's alone

- **The documents' order**: as they were opened (InDesign lists the documents it opened
  without a window so). Amended by ADR 1354: a document opened or made with a window lists
  them all newest first, and one opened without a window joins the end.
- **Ids.** A `Self` InDesign wrote (`u` and the id in hex) reads back as that number; any other
  `Self` is numbered for the session (from 2⁴⁰ up, so the two never meet); a document's id is
  its handle. InDesign gives an opened IDML's objects ids of its own (the semantics probe:
  `ids.idml.*`, no `Self` kept), so ids are compared by form, not number (§6).
- **Specifiers** as InDesign writes them for the way an object was reached: by index
  (`/document[@id=1]/text-frame[0]`), by reference (`/document[@id=1]//story[@id=261]`), by id,
  name or location (`[@id=5]`, `[@name="x"]`, `[@location=last]`), a document by its index
  (`/document[0]`). An object is one per specifier and target, so `===` holds between two reads
  of one; it does not between an index read and an id read of the same object, where InDesign's
  host objects compare equal (Boa cannot overload `===`).
- **The collection protocol**: `length`, an index (also from the end), `item`, `itemByName`,
  `itemByID`, `firstItem`, `lastItem`, `middleItem`, `count`, `everyItem()` (reads answer arrays,
  writes set every item, methods run on each), `toSpecifier`. An index past the end, or a name or
  id no item has, is an invalid object (reading it is 45), as InDesign answers.
- **Units.** The script preferences' `measurementUnit` maps onto paged's unit names (points,
  millimetres, centimetres, inches, picas, pixels); a length written as text (`"10mm"`, `"1p6"`)
  is read as InDesign reads it, a unit it does not know is 30480. `AUTO_VALUE` follows the
  document's ruler units, which paged's model does not carry yet: it reads points. Ciceros,
  agates and the Asian units throw 55, counted.
- **Text.** InDesign writes a paragraph break `\r` and a forced line break `\n`; paged `\n` and
  U+2028. The adapter maps both ways on the text rows.
- **Presets and the page range.** InDesign's built-in PDF presets are named in the language it is
  installed in, and scripts pass that name (the recording host's German one in `export-pdf`). A
  table maps each preset, in every spelling recorded, onto paged's own profile: High Quality Print
  (`[Qualitativ hochwertiger Druck]`) onto `standard` (PDF without PDF/X, the Export dialog's
  defaults), `[PDF/X-4:2008]` onto `print`. Phase 4 extends the table (the other presets,
  `.joboptions`). `app.pdfExportPreferences.pageRange` (`PageRange.ALL_PAGES` or page names, one
  or a span, `+n` for the n-th page) maps onto a span of pages; a list of spans throws 55.

### 4. What paged gained for it

- `embed_on_host` (§1): paged's object model in another runtime's context.
- **Positions go through the item's transform** (amends ADR 1322): a position row holds an
  object's bounds in its own coordinates and its `ItemTransform` places them. The model treated
  them as spread coordinates, which holds only for paged's own inserts (an identity transform): an
  IDML frame read 67 pt where InDesign reads 72. Reads go through the frame's transform (a page's
  origin for a page), writes through its inverse; a rotated or skewed item's bounds are refused on
  write (set its `frameTransform`).
- **Every paragraph of a style range is one** (amends ADR 1322): IDML keeps a `<Br />` inside a
  `ParagraphStyleRange` as `\n` in the run, and `paged.paragraphs` answered the range as one
  paragraph.
- **paged's export profiles are defined once** in `paged-host-api` (`profiles.rs`, amends ADR
  1323), and the test host offers them instead of the engine's two standards.
- **`paged ids run`** takes `--then SCRIPT` (a later `RunScript` of the session on the same host),
  the font and profile flags every command takes, and answers the error with its line and file in
  its JSON (`ScriptRun.error`).

### 5. Errors

The object model's errors, as InDesign 20.0.1 raises them (`semantics.json`; the recording host
was German, the messages are given in English):

| Code | Number | When |
|---|---|---|
| `invalidObject` | 45 (`ReferenceError` "Object is invalid") | a closed document, an index past the end, a name or id no item has |
| `removedObject` | 30476 | an item removed from an open document |
| `outOfRange` | 30481 | a page range naming no page |
| `badUnit` | 30480 | a measurement written as text with an unknown unit |
| `missingFile` | 29446 | `app.open` of a file that is not there |
| `noDocuments` | 90884 | `app.activeDocument` with no document open in a window |
| `noWindows` | 90886 | `app.selection` (a server has no window) |
| `unsavedFullName` | 90938 | `fullName` of an untitled document |
| `host` | 1 | a host call that failed, with the host's sentence |

A use paged cannot serve yet throws InDesign's 55 with a `pagedCode` and is counted: a
collection's `add` (Phase 2B), a unit paged has not, a list of page ranges, an export format other than PDF and IDML
(Phase 4), a path whose extension does not name the format (paged's export names its format by
the extension), a preset no table row names.

### 6. The description and the conformance

- **The description** (amends ADR 1320): an addressed class's `specifier` names the element of its
  specifiers (`text-frame`); an `object:` binding may name a collection of paged's object model
  (`object:doc.pages`, `object:story.paragraphs`), which answers a collection or an array and is
  not written; an application collection's items (the presets) are the adapter's own objects. Every
  binding kind runs.
- **The ratchet** rises from 6 to 15 of 15 cases, every dimension (result, console, error, state,
  exports, PDF within `paged-fidelity`'s thresholds).
- **The `to-specifier` case** normalised the document's id but compared the story's, which is
  InDesign's allocation on opening the IDML, as the document's is (§3). It now normalises every
  id and compares more forms (a page's spread, a story's frames, the document by index, an id read
  back); re-recorded with InDesign 20.0.1.
- **The harness** is one module (`tests/conformance/harness.rs`) another crate's tests include.
  `paged-cli`'s `ids_surfaces` replays the fifteen cases over SOAP (the adapter's service on
  `paged-serve` in process, through real HTTP requests; the error compared by the number and the
  string, which is what the SOAP answer carries, the console read as the server's) and over
  `paged ids run` (the binary, the state dump with `--then`), each held to the adapter's ratchet;
  and runs one job — open the template, set the headline, export page 1 — over SOAP,
  `paged ids run`, `paged serve`'s `/run` and `paged script` (the same job in paged's own object
  model): the same text and byte-identical PDFs. `core / ids-conformance` runs both.

## Evidence

- `crates/paged-compat-ids-dom/tests/dom.rs`: opening (untitled, the window rule, 90938, 90884,
  90886, 45 after closing, 29446), frames through the model in the script's units (inches, text
  measurements, `AUTO_VALUE`; 30477, 30480; ciceros counted), the text spelling (a frame, a story,
  paragraphs with their marks, an overset frame's text written and its hidden rest kept), ids
  and specifiers, invalid objects, every item, one undo step per
  run, a PDF through both spellings of the preset with a page range (byte-identical), the formats
  and page lists refused, a document saved as `.indd` and reopened, an InDesign document refused.
- `crates/paged-compat-ids-dom/tests/conformance/`: the ratchet at 15 of 15.
- `crates/paged-compat-ids-dom/tests/description.rs`: the new checks fire.
- `crates/paged-cli/tests/it/ids_surfaces.rs`: the cases over SOAP and `paged ids run`; one job,
  one PDF on four surfaces.
- `crates/paged-script/tests/it/object_model.rs` (`positions_go_through_the_item_s_transform`,
  `every_paragraph_of_a_style_range_is_one`) and `tests/it/embed.rs`.

## Consequences

- Phase 1's acceptance holds: 15 of 15 cases match InDesign on result, console and state, the PDF
  within the thresholds; the same job over SOAP, `paged serve` and the CLI; the CLI ↔ script
  parity table has its five pending commands recorded with what closes them.
- Left, with where it goes: the ruler origin (InDesign's default is the spread's top-left; the
  slice reads page coordinates, which agree on single-page spreads; Phase 2B), the document's ruler
  units for `AUTO_VALUE`, ciceros and agates (paged's model would gain them), a group member's
  bounds (its group's transform is not composed yet; Phase 2B), a writable `frame.frameText` in
  paged's own model (the adapter locates a frame's range from paged's reads; Phase 3B's text
  ranges make it paged's), `add` and the page-item kinds (Phase 2B), presets and image exports (Phase
  4), opening INDD through its sibling IDML (Phase 3A). `app.resolve` is not bound: InDesign
  20.0.1 desktop has no such method (it answers 24).
- Every member of the description is bound, so coverage is 100 % of the description; the census
  (ADR 1321) decides what the description grows by next.

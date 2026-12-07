# paged scripts: documents and the object model

A `paged.*` script reaches documents two ways, which are one implementation:
the `paged.*` functions the scripting catalog lists (`crates/paged-introspect/catalog.json`,
`hostFunctions`), and paged's object model over them (engine ADR 1322). Every
object member is a catalog row read with `paged.get` and written with `paged.set`,
every collection a `paged.*` read, every method a `paged.*` call. The model is
described, generated from the catalog, in
[`docs/reference/object-model.json`](../reference/object-model.json).

## Documents

On a document host — `paged script` (the command line), a paged server — a
script opens, creates, saves, exports and closes documents itself (engine ADR
1323). Inside one document (the editor's scripts) the one document is open and
what needs a host throws `noDocumentHost`.

```js
const doc = paged.open("templates/card.idml", { copy: true }); // OpenOptions
doc.pages[0].frames.itemByName("headline").story.content = "Hello";
doc.export("out/card.pdf", { profile: "print", marks: true }); // PdfExportOptions
doc.render("out/card.png", { page: 1, dpi: 72 }); // RenderOptions
doc.saveCopy("out/card.paged");
doc.close();

const fresh = paged.create({ size: "a4", pages: 2, facing: true }); // NewDocument
fresh.save("out/blank.idml");
```

| Member                                                        | Calls                                            | What                                                              |
| ------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| `paged.open(path, options?)`                                  | `paged.open`                                     | Open a document of the sandbox; it becomes the active one.        |
| `paged.create(options?)`                                      | `paged.create`                                   | A new untitled document; it becomes the active one.               |
| `paged.documents()`, `paged.activeDocument()`                 | the same                                         | The open documents; the one `paged.*` acts on.                    |
| `doc.save(path?)`, `doc.saveCopy(path)`                       | `paged.saveDocument`                             | `.idml` writes IDML, anything else `.paged`.                      |
| `doc.close({ save }?)`                                        | `paged.closeDocument`                            | Unsaved changes are dropped unless `save`.                        |
| `doc.export(path, options?)`                                  | `paged.exportDocument`                           | By extension: `.pdf`, `.idml`, `.paged`, `.png`.                  |
| `doc.render(path, options?)`, `doc.package(folder, options?)` | `paged.renderDocument`, `paged.packageDocument`  | What `paged render` and `paged package` write.                    |
| `doc.fillTemplate(values)`                                    | `paged.fillTemplate`                             | What `paged template fill` does.                                  |
| `doc.activate()`, `doc.within(f)`                             | `paged.activateDocument`, `paged.selectDocument` | Make it the active document; run `f` with `paged.*` acting on it. |

The option objects are the host's option types, the ones the command line's
flags fill: an unknown key throws `invalidOptions`. Paths are sandbox paths: on
the command line the working directory is `/` unless `--mount VPATH=DIR` or
`--mount-read-only VPATH=DIR` name the folders the script reaches. PDF profiles
are paged's: `standard`, `print`, `print-marks`, `print-x1a`, `print-x3`, `screen`
(`paged.exportProfiles("pdf")`). `print` and `print-marks` write PDF/X-4,
`print-x1a` PDF/X-1a:2001 and `print-x3` PDF/X-3:2002, both with the vector
flattener at the high preset (engine ADRs 1335–1337); every PDF/X level needs a
CMYK output intent: `outputIntent` names a registered profile, else the working
space's is used, as `paged export --profile print` does. `standard: "pdfx1a"` or
`"pdfx3"` without a `flattener` refuses a document that holds transparency, naming
its pages and objects.

A long-lived host (an instance of a server) can keep a script's context by name (engine ADR 1328):
`paged_script::run_on_host_in(host, Some("name"), …)`, or `App::run_script_in`, runs a script in
the host's persistent engine of that name, where the globals and functions its earlier runs left
are; a run in no engine starts afresh, and an engine whose run a budget stopped starts afresh too.
InDesign's `#targetengine` maps onto the same engines (ADR 1329).

## Objects

An object is a reference: its document and its address, resolved on every
access, so an object of a closed document or a deleted item answers
`isValid === false` and reads nothing.

```js
const doc = paged.activeDocument();
const frame = doc.pages[0].insertTextFrame([36, 36, 200, 300]);
frame.story.insertText(0, "Title\nBody");
frame.label = "headline"; // a plain-text label, as IDML keeps one
frame.frameStrokeWeight = 2; // a catalog path, written with paged.set
console.log(frame.frameText, frame.overflows, frame.page.name);
frame.properties = { frameOpacity: 80, frameFillColor: "Color/Black" };
```

- `document`, `kind`, `address`, `isValid`; `properties` (every row, read; an
  object of rows, written as one step); `get(path, options?)` and
  `set(path, value, options?)` for a path the dot cannot name
  (`labels[x-paged:my.plugin]`, `rows[2].height`).
- A row is read and written by the catalog's path, as the catalog spells it
  (`frameBounds`, `paragraphJustification`); a read-only row refuses a write, a
  path the kind does not have reads `undefined` and refuses a write.
- A reference row (`story`, `page`, `spread`, `frames`) reads as an object of its
  kind.
- `JSON.stringify(frame)` is the reference's JSON, `{ document, address }` (a
  document's `{ document }`); `paged.object(json)` is the object again, in this
  run or a later one, resolved on every access like any other. A reference kept
  outside a run (by a host, in a label, by a plug-in) comes back this way.
  Plug-ins hold the same model as `host.model`, each call one script run
  (extensions ADR 1112).

## Collections

`length`, an index (`doc.pages[0]`), `item(index | name)`, `itemByName(name)`,
`itemById(id)`, `where(selector | predicate)` (a selector filter:
`where('[label.Label="price"]')`, `where("[name^=Head]")`), `toArray()`,
iteration, `map`, `forEach`, `filter`. Collections are read afresh on every
access.

| Owner           | Collections                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| document        | `pages`, `spreads`, `masters`, `stories`, `frames` (every page item on the spreads), `layers`, `swatches`, `paragraphStyles`, `characterStyles`, `objectStyles`, `sections` |
| page            | `frames`                                                                                                                                                                    |
| spread          | `pages`, `frames`                                                                                                                                                           |
| story           | `paragraphs` (text ranges), `frames` (the thread, head first)                                                                                                               |
| frame (a group) | `frames`                                                                                                                                                                    |
| layer, master   | `frames`                                                                                                                                                                    |

`everyItem()` operates on every item at once: a read answers an array, a write
sets every item as one `paged.batch` per document (all or nothing), a method
call answers an array (an empty one when there are no items).

```js
doc.frames.where("textFrame").everyItem().frameFillColor = "Color/Paper";
const widths = doc.pages.everyItem().pageBounds;
```

## Units and origin

Lengths are read and written in `paged.units` — `pt` (the default), `mm`, `cm`,
`in`, `pc` or `px` (at `paged.dpi`, 72 by default). Positions (the rows IDML
keeps as `GeometricBounds`: `frameBounds`, `pageBounds`) are relative to
`paged.origin` — the item's `page` (the default) or its `spread` — and go
through the item's transform: an IDML frame stores its bounds in its own
coordinates and its `ItemTransform` places them (a rotated or skewed item's
bounds are not written; set its `frameTransform`). A call can name its own:
`frame.get("frameBounds", { units: "mm", origin: "spread" })`.
Method arguments that are bounds on a page (`page.insertTextFrame(bounds)`)
follow the same settings.

## A whole job

```js
paged.units = "mm";
const job = paged.open("in/flyer.idml", { copy: true });
for (const frame of job.frames.where("[label.Label=price]")) {
  frame.story.content = "€ 12,90";
}
job.pages[0].frames
  .where((f) => f.overflows)
  .forEach((f) => console.warn(f.address));
job.export("out/flyer.pdf", { profile: "print" });
job.close();
```

Run it with `paged script job.js --mount /in=./templates --mount /out=./out`.

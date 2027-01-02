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
doc.export("out/spread.jpg", {
  pages: "2-3",
  spreads: true,
  dpi: 150,
  quality: 80,
});
doc.saveCopy("out/card.paged");
doc.close();

const fresh = paged.create({
  profile: "print-a4",
  pages: 2,
  bleed: [9, 9, 9, 9],
}); // NewDocument
fresh.save("out/blank.idml");
```

| Member                                                               | Calls                                            | What                                                              |
| -------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| `paged.open(path, options?)`                                         | `paged.open`                                     | Open a document of the sandbox; it becomes the active one.        |
| `paged.create(options?)`                                             | `paged.create`                                   | A new untitled document; it becomes the active one.               |
| `paged.documents()`, `paged.activeDocument()`                        | the same                                         | The open documents; the one `paged.*` acts on.                    |
| `doc.save(path?)`, `doc.saveCopy(path)`                              | `paged.saveDocument`                             | `.idml` writes IDML, anything else `.paged`.                      |
| `doc.close({ save }?)`                                               | `paged.closeDocument`                            | Unsaved changes are dropped unless `save`.                        |
| `doc.export(path, options?)`                                         | `paged.exportDocument`                           | By extension: `.pdf`, `.idml`, `.paged`, `.png`, `.jpg`, `.xml`.  |
| `doc.render(path, options?)`, `doc.package(folder, options?)`        | `paged.renderDocument`, `paged.packageDocument`  | What `paged render` and `paged package` write.                    |
| `doc.fillTemplate(values)`                                           | `paged.fillTemplate`                             | What `paged template fill` does.                                  |
| `doc.dataMerge(source, options?)`                                    | `paged.dataMerge`                                | What `paged data merge` does; see Production jobs.                |
| `doc.preflight(options?)`                                            | `paged.preflight`                                | What `paged preflight` reports.                                   |
| `doc.signOff({ by })`                                                | `paged.signOff`                                  | What `paged sign-off` does: approves the publication contract.    |
| `doc.exportSnippet(items, path)`, `doc.placeSnippet(path, options?)` | `paged.exportSnippet`, `paged.placeSnippet`      | What `paged snippet export` and `place` do.                       |
| `doc.activate()`, `doc.within(f)`                                    | `paged.activateDocument`, `paged.selectDocument` | Make it the active document; run `f` with `paged.*` acting on it. |

The option objects are the host's option types, the ones the command line's
flags fill: an unknown key throws `invalidOptions`. Paths are sandbox paths: on
the command line the working directory is `/` unless `--mount VPATH=DIR` or
`--mount-read-only VPATH=DIR` name the folders the script reaches. PDF profiles
are paged's: `standard`, `print`, `print-marks`, `print-coated`, `print-x1a`, `print-x3`, `screen`
(`paged.exportProfiles("pdf")`). `print` and `print-marks` write PDF/X-4,
`print-x1a` PDF/X-1a:2001 and `print-x3` PDF/X-3:2002, both with the vector
flattener at the high preset (engine ADRs 1335–1337); every PDF/X level needs a
CMYK output intent: `outputIntent` names a registered profile, else the working
space's is used, as `paged export --profile print` does. `standard: "pdfx1a"` or
`"pdfx3"` without a `flattener` refuses a document that holds transparency, naming
its pages and objects.

`print-coated` (engine ADR 1511) is PDF/X-4 for sheet-fed offset on coated paper: PSO Coated
v3 (FOGRA51) as the output intent, 3 mm of bleed, pictures above 450 ppi resampled to 300.
`doc.preflight({ profile: "print" })` checks a document against the same defaults, or against
the printer's own in `print` (`{ print: { inkLimitPct: 280, bleedPt: 14.17 } }`). The profile
is not in the repository: `scripts/fetch-profiles.sh --eci` fetches it.

`press`, `proof` and `small` (engine ADR 1355) are plain PDFs for a press (colour
converted to the output intent), for proofs (a tagged structure) and of the smallest
size. They set the options a print preset needs, which every surface names alike:
`pdfVersion` (`1.4` to `1.7`), the pictures' targets and thresholds by kind
(`downsamplePpi`/`downsampleAbovePpi` for colour, `grayDownsample*`, `monoDownsample*`),
`imageCompression` (`keep`, `zip`, `jpeg`, `auto`) with `jpegQuality`,
`fontSubsetBelow` (embed a font whole from that share of glyphs used), each printer's
mark alone (`cropMarks`, `registrationMarks`, `colorBars`, `pageInfo`, `marksOffset`),
`hyperlinks: false` and `includeSlug`.

Colour and effects (engine ADR 1377): `colorDestination` says where `convertToDestination`
converts (`outputIntent`, the default, or `srgb`: every colour as the sRGB the document
shows, as `small` does); `iccProfiles` which colour spaces carry their ICC profile (`all`,
the default; `rgb`; `tagged`, only pictures that carry one; `none`, device colour); and
`effectDpi` with `effectCompression` (`zip`, the default, or `jpeg` at `jpegQuality`) how
shadows, glows and feathers are drawn. Only a PDF/X carries an output intent. A document's
transparency blends in its own blending space (`TransparencyPreference BlendingSpace`, engine
ADR 1376).

Images (engine ADRs 1356, 1534) are PNG, JPEG, WebP, TIFF, GIF, BMP, TGA, JPEG XL or SVG, by the
path's extension or `format` (`png`, `jpeg`, `webp`, `tiff`, `gif`, `bmp`, `tga`, `jxl`, `svg`):
`pages` (`1-3,5`), `all`, `spreads` (each image a spread), `item` (one item alone,
cropped to what it draws), `dpi`, `quality`, `colorSpace` (`rgb` or `gray`), `bleed`
and `transparent` (any but a JPEG). An SVG is one page or one item without a resolution; it takes
`svgText` (`outlines` or `text`), `minify` and `precision`. The first file is the path, the others after it
(`out/spread-3.jpg`), or into a folder the path names as `page-NNN.png`. A CMYK image
is refused: export a PDF for CMYK. An image's pixel size is its size at `dpi` rounded to
the nearest pixel, as InDesign sizes its image exports (an A4 page at 72 ppi is 595 × 842).

A new document (engine ADR 1357) starts from a document profile: a page size's name,
`print-a4` or `print-letter` (facing pages, 36 pt margins, one column, a 12 pt gutter),
or the operator's (a configuration home's `profiles/documents/<name>.json`, a
`NewDocument` that may name a profile of its own); `paged.exportProfiles("newDocument")`
lists them. `orientation`, `margins`, `columns`, `gutter`, `bleed` and `slug` override it.

Black overprints: `documentOverprintBlack` (on unless a document turns it off, kept in IDML
as InDesign keeps it) makes every solid fill and stroke of the black ink alone at 100 %, text
included, overprint what lies under it, in the overprint preview and in every PDF, flattened
or not; placed art keeps its own (engine ADR 1357). `doc.documentOverprintBlack = false` knocks black
out again.

The page size new pages take is `documentPageWidth` and `documentPageHeight` (File ▸ Document
Setup, kept in IDML as `<DocumentPreference PageWidth PageHeight>`); each page keeps its own
bounds (engine ADR 1378).

### The session's role

`paged script job.js --role author` runs a script as a template's author (`author`, `editor`,
`filler` or `viewer`; default `editor`), on every document it is given, opens or makes: only
an author writes a template's policy or tags its fields. `paged invoke`, `paged session` and `paged mcp` take
the same option. A script cannot read or change the role (engine ADR 1001).

### Links and fonts

A document keeps its pictures as links and draws them from disk (engine ADR 1330): a link's own
path, the open options' `linkMap` (`FROM=TO`, and a host's mounts), the document's folder and its
`Links/`, then `linkFolders`. Its faces come from the open options' faces, the document's
`Document fonts/`, `fontFolders`, then the system's fonts unless `noSystemFonts` (engine ADR 1331).
A path in the open options is a sandbox path, as the document's own is: a relative one starts at
the sandbox's root.

A PDF opens as a document: `pdf: { mode, maxPages, comments }` says how. `mode` is `editable` (live
text, pictures and drawing, the default) or `image` (every page as a picture of itself), `maxPages`
reads only the first pages, and `comments: false` leaves the review comments out. The flags are
`--pdf-mode`, `--pdf-max-pages` and `--no-pdf-comments`.

A workbook opens with its first shown sheet on the pages. The numbers and dates of a CSV are read as
the file shows them: with a decimal point, unless its fields are parted by semicolons and have decimal
commas; `csvLocale: "de-DE"` (`--csv-locale`) says the language. `frame.place("figures.xlsx",
{ sheet: "Costs", range: "B2:D9" })` puts cells where the frame stands, `{ chart: 1 }` a chart.

```js
const doc = paged.open("jobs/flyer.idml", {
  linkFolders: ["/assets"],
  fontFolders: ["/fonts"],
});
for (const link of doc.links) {
  if (link.status === "missing") link.relink("/assets/placeholder.jpg");
  else if (link.status === "outOfDate") link.update();
}
doc.links.filter((l) => l.format === "EPS").forEach((l) => l.embed());
const missing = doc.fonts.filter((f) => f.status !== "installed"); // { family, style, status, origin, path, … }
```

| Member                                     | Calls                                                     | What                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `doc.links`                                | `paged.documentLinks`                                     | Each placed file: `id` (its frame), `name`, `uri`, `path`, `status`, `size`, `modified`, `format`, `drawn`. |
| `link.relink(path)`, `update()`, `embed()` | `paged.relinkLink`, `paged.updateLink`, `paged.embedLink` | Another file (one undo step, the picture keeps its size); the file read again; its bytes into the document. |
| `doc.fonts`                                | `paged.documentFonts`                                     | Each font the text asks for: `status` (`installed`, `substituted`, `missing`), `origin`, `path`.            |

`paged links list|relink|embed` and `paged fonts` are the same functions on the command line.

### XML

A document's XML structure is one tree (engine ADR 1358): its tags, a root, and elements that tag
a story, a page item or a range of a story's text, or stand in no story with text of their own.
An element is live by its id; every write is one undo step. Importing, exporting and XPath read
and write files and so need a document host.

```js
const doc = paged.open("/in/template.idml");
doc.importXml("/in/data.xml", { mode: "merge" }); // the template's stories take the data's text
const letter = doc.xmlRoot.xmlElements.itemByName("Letter");
letter.add("Note", "\nPS: see you soon"); // a new tagged range at the story's end
letter.setAttribute("sku", "b2");
for (const price of doc.evaluateXPath("//item[@sku='b2']/price"))
  price.text = "4.50";
doc.xmlRoot.xmlElements.itemByName("Photo").place("rectangle:u1f"); // its href placed as a link
doc.export("/out/data.xml"); // or doc.exportXml(path, { from, characterReferences })
```

| Member                                                                                | Calls                                                                                                | What                                                                                                                      |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `doc.xmlTags`                                                                         | `paged.xmlTags`                                                                                      | `{ name, color }` of each tag.                                                                                            |
| `doc.xmlRoot`, `doc.xmlElements`, `element.xmlElements`                               | `paged.xmlElement`                                                                                   | The root; arrays of elements that also answer `item(i)` and `itemByName(tag)`.                                            |
| `element.tag`, `attributes`, `text`, `placed`, `parent`, `index`                      | `paged.xmlElement`                                                                                   | Read afresh each time; `tag` and `text` are writable (`paged.retagXmlElement`, `paged.setXmlText`).                       |
| `element.add(tag, text?, index?)`, `remove()`, `untag()`, `setAttribute(name, value)` | `paged.insertXmlElement`, `paged.removeXmlElement`, `paged.untagXmlElement`, `paged.setXmlAttribute` | A child element; the element and its content gone; the element gone and its content kept; an attribute (none removes it). |
| `element.place(frame)`, `frame.markup(id)`                                            | `paged.placeXml`, `paged.markupItem`                                                                 | The element's text becomes a text frame's story, or it tags a graphic frame and its `href` is placed.                     |
| `doc.importXml(pathOrText, options)`, `element.importXml(…)`                          | `paged.importXml`                                                                                    | `XmlImportOptions`: `mode` (`merge`, `append`), `under`, `ignoreWhitespace`, `textOnly`, `cloneRepeats`.                  |
| `doc.exportXml(path, options)`, `element.exportXml(…)`                                | `paged.exportXml`                                                                                    | `XmlExportOptions`: `from`, `characterReferences`.                                                                        |
| `doc.evaluateXPath(expression)`, `element.evaluateXPath(…)`                           | `paged.evaluateXPath`                                                                                | Elements, attribute values and texts, in document order; a subset of XPath 1.0, anything else refused.                    |

Merging matches the file's root with the element imported into and its children by tag, in order:
a story element takes the file's content as its story's text, a repeated element is added after
the last of its tag, an element the structure lacks is added at the end. A file that is not
well-formed is refused with its line and column. `paged xml import|place|export|xpath` are the
same functions on the command line.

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
`itemById(id)`, `itemByRange(from, to)` (both included, each an index — from the
end when negative —, a name or an object), `where(selector | predicate)` (a
selector filter: `where('[label.Label="price"]')`, `where("[name^=Head]")`),
`toArray()`, iteration, `map`, `forEach`, `filter`. Collections are read afresh
on every access.

| Owner           | Collections                                                                                                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| document        | `pages`, `spreads`, `masters`, `stories`, `frames` (every page item on the spreads), `layers`, `swatches`, `paragraphStyles`, `characterStyles`, `objectStyles`, `sections`, and the page-item kinds below |
| page            | `frames` (a group as one item), `allFrames` (group members too), the kinds                                                                                                                                 |
| spread          | `pages`, `frames` (every item), the kinds                                                                                                                                                                  |
| story           | `paragraphs` (text ranges), `frames` (the thread, head first)                                                                                                                                              |
| frame (a group) | `frames` (its members), `allFrames`, the kinds                                                                                                                                                             |
| layer           | `frames`, the kinds                                                                                                                                                                                        |
| master          | `frames`, `allFrames`, the kinds                                                                                                                                                                           |

The page-item kinds (engine ADR 1340) are `textFrames`, `rectangles`, `ovals`,
`polygons`, `graphicLines` and `groups`: an owner's own items of that kind.

### Adding

`add(properties)` makes an item where the collection makes items, and writes
every other property to it in the same step (engine ADR 1340):

| Collection                                                                                           | Made by                                                                          | Takes at creation                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `textFrames`, `rectangles`, `ovals`, `polygons`, `graphicLines` of a page, spread, document or layer | `paged.insertTextFrame`, `insertFrame`, `insertOval`, `insertPath`, `insertLine` | `frameBounds` (in the script's units and origin), on the page (a spread's, the document's first page; a layer's items on the document's first page, on the layer) |
| `groups` of a page, spread or document                                                               | `paged.createGroup`                                                              | the items, as the argument (`doc.groups.add([a, b])`) or `items`                                                                                                  |
| `layers`                                                                                             | `paged.layerInsert`                                                              | `layerName`                                                                                                                                                       |
| `swatches`                                                                                           | `paged.createSwatch`                                                             | `name`, `space`, `value`, `model`, `tint`                                                                                                                         |
| `objectStyles`, `paragraphStyles`, `characterStyles`                                                 | `paged.createObjectStyle`, …                                                     | `name`, `basedOn`                                                                                                                                                 |
| `pages`                                                                                              | `paged.insertPage`                                                               | `after` (a page; the end when absent)                                                                                                                             |
| `masters`                                                                                            | `paged.createMaster`                                                             | `name`, `widthPt`, `heightPt` (the document's page size when absent), `duplicateOf`                                                                               |

```js
const page = doc.pages[0];
const box = page.rectangles.add({
  frameBounds: [20, 20, 60, 100],
  label: "logo",
  frameStrokeWeight: 1,
});
const group = doc.groups.add([
  box,
  page.ovals.add({ frameBounds: [70, 20, 90, 40] }),
]);
const top = doc.layers.add({ layerName: "Overlay" });
box.itemLayer = top; // a reference row is written with an object
doc.swatches.add({
  name: "Brand",
  space: "CMYK",
  value: [100, 60, 0, 10],
  model: "Spot",
});
box.frameFillColor = "Brand";
```

An item knows its `page`, `spread` (the pasteboard included) and `group` (the
group holding it; null at the top level); `visibleBounds` are its bounds grown by
the part of its stroke outside its path. A group's `frameBounds` are its
members'; a group's methods move its members with it.

### Transforming and fitting

`frame.transform(change, about?)` (`paged.transformItem`, engine ADR 1341) moves,
rotates, scales, shears or reflects an item about a reference point, as one
mutation of its transform (a group's members follow it):
`change` is `{ translate: [dx, dy], moveTo: [x, y], rotate: deg, scale: [sx, sy],
shear: deg, reflect: "horizontal" | "vertical" | "both", matrix: [a, b, c, d, tx,
ty] }` (lengths in the script's units, `moveTo` in its units and origin, angles
counter-clockwise); `about` is an `AnchorPoint` name of the item's bounding box
(`"CenterAnchor"`; its top-left when absent), `[x, y]`, or `{ anchor, own: true,
stroke }` for an anchor of the item's own turned box, grown by its stroke.
`frame.fit(mode)` (`paged.fitFrame`) fits a graphic frame's picture with the
engine's fitting (`Proportionally`, `FillProportionally`, `ContentToFrame`,
`CenterContent`, `ContentAwareFit`, at the frame's fitting reference point) or
the frame to its picture (`FrameToContent`); `frame.place(path, options)` puts a
file into it.

```js
box.transform({ rotate: 30 }, "CenterAnchor");
box.transform({ moveTo: [10, 10] });
const photo = page.rectangles.add({ frameBounds: [100, 20, 200, 180] });
photo.place("in/photo.jpg", { fit: "FillProportionally" });
photo.fit("FrameToContent");
```

### Labels

`label` is an item's own label (IDML's script label). Any other key is a label of
the script's own on an item, a page or the document — `frame.set("labels[job]",
"4711")`, `doc.get("labels[client]")` — plain text, kept as IDML keeps
`insertLabel`'s (engine ADR 1343); `x-paged:<plugin>` keys stay the plug-ins',
with their JSON envelope. A run that acts for a plug-in (`paged.runAs(id)`,
the first statement of a plug-in's `host.model` run) writes that plug-in's
own `x-paged:<id>` key and plain labels, never another plug-in's key, and a
later `runAs` cannot change whom it acts for (engine ADR 1343, amendment 1).

`everyItem()` operates on every item at once: a read answers an array, a write
sets every item as one `paged.batch` per document (all or nothing), a method
call answers an array (an empty one when there are no items).

```js
doc.frames.where("textFrame").everyItem().frameFillColor = "Color/Paper";
const widths = doc.pages.everyItem().pageBounds;
```

## Text

A story, a text frame (the text it shows) and any range of a story's text are text
(engine ADR 1345). A range is a `text` object (`storyRange:<story>@<start>..<end>`): offsets
count characters, not paragraph marks, as every story range does; its properties are the
story's character and paragraph rows and `content`, read and written for the range, resolved
on every access.

| Collection                              | Holds                                                                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `characters`                            | each character                                                                                                                               |
| `words`                                 | runs between white space and dashes, punctuation included (`"Héllo,"`)                                                                       |
| `lines`                                 | the composed lines, partitioning the text (overset text the layout did not set has none)                                                     |
| `paragraphs`                            | the paragraphs it touches, whole                                                                                                             |
| `textStyleRanges`                       | runs of one formatting (the characters' and their paragraph's)                                                                               |
| `insertionPoints`                       | every place a caret stands; between two paragraphs one at the end of the first and one at the start of the second (`@17..17#0`, `@17..17#1`) |
| `texts`                                 | the text as one range                                                                                                                        |
| `tables`, `anchoredFrames`, `footnotes` | what stands in the text (ADR 1348): tables, anchored frames, footnotes' reference characters                                                 |

`story.range(start, end)` is a range by offset (an insertion point when they are equal).
A range's `content` is replaced in one undo step; at an insertion point the text goes where
the insertion point stands. `frame.frameText` is written too: the frame's share of its thread
is replaced, the rest kept.

```js
const story = doc.stories[0];
story.words[1].content = "BETA";
story.paragraphs[0].characterFontSize = 14;
story.insertionPoints[0].content = paged.specialCharacters.autoPageNumber + " ";
frame.frameText = "New copy for this frame.";
```

**Find and change** (ADR 1346). The document, a story, a text frame and any text have
`find(text, options)` — the matches, as `text` objects — and `change(find, replace,
options)`, which replaces every match as one undo step and answers the replaced text. The
receiver is the scope. Options are `paged.find`'s: `mode` (`literal`, Word's `wildcards`,
`regex` with Word's `^p` specials, or `pattern`, an ECMAScript RegExp taken as written over
the text with paragraphs separated by `\n` and a forced line break U+2028; `$&`, `$0`, `$1`…
and `$$` in its replacement), `matchCase`, `wholeWord`, `paragraphStyle`, `characterStyle`,
`limit`, and for `change` `replaceParagraphStyle` and `replaceCharacterStyle`.

```js
doc.change("(\\d+)\\s*EUR", "€$1", { mode: "pattern" });
const hits = story.paragraphs[2].find("[A-Z]\\w+", {
  mode: "pattern",
  matchCase: true,
});
```

**Special characters and breaks** (ADR 1347): `paged.specialCharacters` names what paged
stores for each (`forcedLineBreak`, `autoPageNumber`, `emSpace`, `discretionaryHyphen`, …);
`paged.breaks` names a break as the `paragraphStartParagraph` the paragraph after a paragraph
break takes (`pageBreak` is `NextPage`).

**Tables, footnotes, anchored frames** (ADR 1348): a story's `insertTable({ rows, cols })`
appends a table; `table.cells`, `insertRow`, `deleteRow`, `insertColumn`, `deleteColumn`,
`delete`; a cell's `cellText` reads and writes its text, `setSpan(rows, columns)` merges. A
text's `insertFootnote(text)` puts a footnote at its start (`paged.collection("footnotes")`
reads the notes; the document's `documentFootnote*` rows number them) and
`insertAnchoredFrame(width, height, imageUri?)` anchors a frame there, answering it.

## Units and origin

Lengths are read and written in `paged.units` — `pt` (the default), `mm`, `cm`,
`in`, `pc`, `ci` (ciceros, 12.787875 pt as InDesign measures them), `ag`
(agates, 14 to the inch), `px` (at `paged.dpi`, 72 by default), or `ruler`: the
document's ruler units, across for x and widths, down for y and heights.
Positions (the rows IDML keeps as `GeometricBounds`: `frameBounds`,
`pageBounds`, and `visibleBounds`) are relative to `paged.origin` — the item's
`page` (the default), its `spread`'s top-left, the spread's `spine`, or `ruler`:
the document's ruler origin moved by its zero point, as its rulers show them (a
page's own bounds from its spread's top-left; at the spine origin the zero point
moves only the pages). They go through the item's transform: an IDML frame
stores its bounds in its own coordinates and its `ItemTransform` places them (a
rotated or skewed item's bounds are not written; transform it). A call can name
its own: `frame.get("frameBounds", { units: "mm", origin: "spread" })`.
Method arguments that are bounds on a page (`page.insertTextFrame(bounds)`)
follow the same settings.

The document's rulers are rows of the document (engine ADR 1342), read from IDML's
`<ViewPreference>` and `ZeroPoint` and written back where InDesign keeps them:
`documentRulerOrigin` (`SpreadOrigin`, `PageOrigin`, `SpineOrigin`),
`documentHorizontalUnits` and `documentVerticalUnits` (`Points`, `Picas`,
`Inches`, `InchesDecimal`, `Millimeters`, `Centimeters`, `Ciceros`, `Agates`,
`Pixels`) and `documentZeroPoint` (`[x, y]`).

## Production jobs

The jobs of a production server are the host's, one implementation on every
surface (engine ADRs 1350–1353): the command line, `paged.*` scripts and
`paged serve` take the same option types.

```js
const card = paged.open("in/card.idml");
// Data merge: the record template on the first page (or `page`), the source
// read by InDesign's Data Merge rules (comma for .csv, tab for .txt).
const merged = card.dataMerge("in/people.csv", {
  recordsPerPage: "multiple",
  arrange: "rows",
  rowSpacing: 6,
  columnSpacing: 12,
  records: "1-20",
});
console.log(merged.records.length, merged.pages.length, merged.overset);
card.export("out/cards.pdf", { profile: "print" });

// Preflight against paged's profile `basic`: errors, warnings, findings, and
// every rule with whether it was checked. Its links and fonts are what
// `card.links` and `card.fonts` report: a missing or modified (`outOfDate`)
// link, a font substituted or missing.
const report = card.preflight({ profile: "basic" });
if (!report.ok) console.warn(report.findings.map((f) => f.message));

// The publication contract (preflight's profile `contract` checks it, without
// approving), approved as a named person: `approved`, `awaitingSecond` where the contract asks for
// two people, or `blocked` with the reasons and nothing written. The name is
// recorded as typed (engine ADR 1388). A plug-in's script may not sign.
const signed = card.signOff({ by: "Ada Reader", note: "prices checked" });
if (signed.status === "blocked") console.warn(signed.reasons);

// Page items as an IDML snippet (`.idms`) and back, on another document.
card.exportSnippet(["textFrame:u100"], "out/headline.idms");
const other = paged.open("in/flyer.idml");
other.placeSnippet("out/headline.idms", { page: "1", at: [36, 36] });

// A package for print with InDesign's choices: no report, a PDF by profile.
card.package("out/package", { noReport: true, pdf: { profile: "screen" } });
```

| Job        | Options (`DataMergeOptions`, `PreflightOptions`, `PlaceSnippetOptions`, `PackageOptions`)                                                                                                                                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data merge | `recordsPerPage` (`single`, `multiple`), `arrange` (`rows`, `columns`), `rowSpacing`, `columnSpacing`, `removeBlankLines`, `records` (`"all"`, `"3"`, `"1-3, 7"`, `"5-"`), `template` (`consume`, `keep`), `page`, `fit`, `imageFields`, `delimiter`, `encoding` (`auto`, `utf8`, `utf16le`, `utf16be`, `windows1252`, `macroman`) |
| Preflight  | `profile` (`basic`)                                                                                                                                                                                                                                                                                                                |
| Snippet    | `page` (its id, or its number from 1, as a string), `at` (`[x, y]` of the first item's top left, in points); without `at` the items keep their positions                                                                                                                                                                           |
| Package    | `instructions`, `noPaged`, `noIdml`, `noLinks`, `noFonts`, `noReport`, `pdf` (the PDF options `doc.export` takes)                                                                                                                                                                                                                  |

A data source can also be given whole, `doc.dataMerge({ records: { fields,
rows } })`, which works inside one document too (the editor's data module merges
so). paged.data's bindings are the host's as well: `doc.dataBindings()`,
`doc.dataApply({ sources, record })` and `paged.dataBatch(job)` are `paged data
bindings`, `apply` and `batch`. `doc.dataApply({ sources, key: { sku: "P-101" } })`
names the record by its key (`--key sku=P-101`); a binding resolved at a key, or at a
record of a query that declares its `key` fields, keeps the key, and a later apply
without `record` or `key` finds that record again wherever the data has moved it
(PM-0023). `evaluationDate` (`--date`, `YYYY-MM-DD`) is the day `TODAY()` evaluates to,
else the day of the run, and `locale` (`--locale`) formats the values (engine ADR 1381).

InDesign Server scripts reach the same jobs through `dataMergeProperties`,
`exportFile(ExportFormat.INDESIGN_SNIPPET, …)`, `place` of an `.idms`,
`app.preflightProcesses` and `packageForPrint` (engine ADR 1354).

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

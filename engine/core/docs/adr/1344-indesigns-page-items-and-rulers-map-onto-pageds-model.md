# ADR 1344 — InDesign's page items, layers, masters, swatches and rulers map onto paged's model; coverage is weighted by the census

- **Status:** Accepted 2026-12-07. Amends
  [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md) (the type
  `null`; the census's weighted coverage in `ids-dom.json`) and
  [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md) (its "left" list).
- **Scope:** Phase 2B, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md):
  `paged-compat-ids-dom` (`dom/classes/`: PageItem, Rectangle, Oval, Polygon, GraphicLine,
  Group, Layer, MasterSpread, Swatch, Color, ObjectStyle, ParagraphStyle, CharacterStyle,
  ViewPreference, DocumentPreference, MarginPreference, and the new members of Application,
  Document, Spread, Page, TextFrame; `dom/enums/`: FitOptions, AnchorPoint, ColorModel,
  ColorSpace, UndoModes, ScriptLanguage, CoordinateSpaces, ResizeMethods, BoundingBoxLimits,
  StrokeAlignment, PageSideOptions, RulerOrigin, LocationOptions, the rest of
  MeasurementUnits — every number recorded from InDesign 20.0.1; `src/dom/items.rs`,
  `coll.rs`, `doc.rs`, `convert.rs`; `src/model.js`: `add`, `invoke`, `create`; the census
  coverage in `src/gen/render.rs` and `es::runtime_member_names`), the conformance cases
  (`corpus/ids-scripts/`), `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

ADR 1327 mapped InDesign's documents, pages, stories and text frames onto paged's object model
and left, among others, the page-item kinds and `add`, the ruler origin, the document's ruler
units behind `AUTO_VALUE`, ciceros and agates, and a group member's bounds. ADRs 1340–1343
gave paged's own model what those need.

## Decision

1. **The mapping.** Each InDesign member is a member of paged's model or a call of it:
   - the kinds' collections and `pageItems`/`allPageItems` on Document, Spread, Page, Layer,
     MasterSpread and Group, with `add` (paged's collection add: the properties paged takes at
     creation mapped — `geometricBounds`, a layer's `name`, a colour's `name`, `model`,
     `space`, `colorValue`, a master's `namePrefix`/`baseName`, a page's `LocationOptions` and
     reference — the rest set through the new object's own members), `itemByRange`,
     `getElements`; `app.documents.add` onto `paged.create`;
   - PageItem: `geometricBounds`, `visibleBounds`, `label`, `insertLabel`/`extractLabel`
     (paged's `labels[key]`), `name`, `itemLayer`, `visible`, `locked`, `nonprinting`,
     `fillColor`/`strokeColor` (a swatch or its name; None reads as InDesign's None swatch),
     `fillTint`, `strokeWeight`, `strokeAlignment`, `appliedObjectStyle`,
     `applyObjectStyle`, `rotationAngle`, `parentPage`, `move`, `resize`, `duplicate`,
     `remove`, `fit(FitOptions)`, `place`, the arrangement, `ungroup`, `properties` read and
     written as a whole, `constructor.name`;
   - Layer, MasterSpread, Swatch, Color, the styles; ViewPreference (`rulerOrigin` and the
     measurement units onto the document's rulers), DocumentPreference, MarginPreference,
     `zeroPoint`, a page's `appliedMaster`, `side`, labels; `app.doScript` of JavaScript (a
     function called with its arguments, or source evaluated; a run is one undo step).
2. **What the adapter keeps: InDesign's alone**, each observed in InDesign 20.0.1 and held by
   a case: units — the script preferences' unit, `AUTO_VALUE` paged's `ruler` units, ciceros
   and agates as InDesign measures them; every position from the document's ruler origin and
   zero point; enumerations onto IDML's spellings both ways; `rotationAngle` counter-clockwise
   (paged's row turns the other way) and turned about the top-left of the item's own stroked
   box; `move(to)` placing the top-left of the outer (stroked) bounds; a new graphic item
   taking the document's `[Normal Graphics Frame]` style and its stroke and fill (a text frame
   `[Normal Text Frame]`'s), as InDesign's page-item defaults give them; a picture placed into
   a frame at its size, centred (paged's `CenterContent`); `pageItems` listed by kind (groups,
   ovals, rectangles, lines, polygons, text frames), each front first, as `PageItem`s;
   `allPageItems` front first, each group followed by its members; `appliedMaster` null
   without a master (the description's new type `null`).
3. **Conformance.** Eleven cases recorded with InDesign 20.0.1, on `templates/rulers.idml`
   (authored here by `setup-rulers.jsx`: facing pages, a single-page and a two-page spread)
   and `basic.idml`: `units-spread-origin`, `units-page-origin`, `units-spine-origin` (every
   measurement unit, `AUTO_VALUE` in mixed ruler units, the zero point at its origin and
   moved; `geometricBounds`, `visibleBounds` and the pages' bounds read, bounds written, moved
   to and by, resized), `page-items`, `groups`, `layers`, `masters`, `place-fit` (its page as
   PDF; the case's PDF thresholds are loosened with the reason: InDesign writes each picture
   cropped, paged whole under the clip), `swatches`, `labels-keyed`, `every-item`. The ratchet
   rises from 15 to 26 of 26.
4. **Coverage is weighted by the census.** `dom-gen` computes `census.weightedMembers` in
   `ids-dom.json`: of the members the census keeps, weighted by the scripts that use each, the
   share this runtime serves — an object-model member bound to what runs, a described
   enumeration's name or value, a collection-protocol member, or a member the scripting
   runtime answers itself (ECMAScript's built-ins, `$`, `File`, `Folder`, as a fresh context
   lists them). The census counts names, not their receivers (ADR 1321), so a name is served
   when any of these answers it; the file lists what serves the usage and the forty most used
   members not served. It is a ratchet: `dom-gen` refuses to let it fall without
   `--allow-fall`, and a test holds it at 60 % or more. It stands at 65.5 %.

## Evidence

- `crates/paged-compat-ids-dom/tests/conformance/`: 26 of 26 (`ids-conformance.json`).
- `crates/paged-compat-ids-dom/tests/dom.rs`: ciceros and agates in the script's unit.
- `crates/paged-compat-ids-dom/tests/description.rs`:
  `the_census_s_weighted_coverage_is_computed_and_held`.
- `crates/paged-compat-ids-dom/tests/run.rs`: a member paged does not support (AppleScript
  through `doScript`) still throws 55, counted.

## Consequences

- ADR 1327's "left" items closed here: the ruler origin, `AUTO_VALUE`, ciceros and agates, a
  group member's bounds (a group's bounds are its members'; its transform moves them), `add`
  and the page-item kinds. Still left: a writable `frame.frameText` in paged's model (Phase
  3B), presets and image exports (Phase 4), INDD through its sibling IDML (Phase 3A), a page's
  `place` (a frame of the picture's size made first), `move` onto a page, spread or layer.
- A polygon added by InDesign is its default six-sided one; paged's is the bounds' rectangle
  (the cases read its bounds, which agree).
- InDesign's `pageWidth`/`pageHeight`, the windows and the text ranges are among the forty
  most used members not served; the census decides what comes next.

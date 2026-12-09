# ADR 1371 — ExtendScript's UnitValue, reflection, `__count__` and XML objects; an item's corner options

- **Status:** Accepted 2026-12-09. Amends
  [ADR 1326](1326-extendscript-runs-as-extendscript-and-conformance-is-measured.md) (the ExtendScript layer) and
  [ADR 1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md) (page items) and
  [ADR 1358](1358-xml-import-placement-export-and-xpath.md) (where the XML reader and XPath
  live).
- **Scope:** Phase 8, coverage track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md):
  `paged-compat-ids-dom` (`src/es/prelude.js`: `UnitValue`, `Reflection`, `ReflectionInfo`,
  `reflect`, `__count__`; `src/es/file.rs`, the `cannotConvert` native; `src/es/mod.rs`, the
  runtime's listing and `ERROR_MEMBERS`; `src/dom/mod.rs`, a DOM object's `reflect`;
  `dom/errors.toml`, error 44; `dom/enums/CornerOptions.toml`; `dom/classes/PageItem.toml`, the
  eight corner members; `src/es/xml.js`, `src/es/xml.rs`, `src/es/dialect.rs`, the attribute
  step; `dom/errors.toml`, error 62), `paged-host-api` (`xml_read`, `xpath`, the `xml`
  feature) and `paged-host` (their re-export), the conformance cases `unit-value`,
  `corner-options` and `xml-objects`, `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

After ADR 1370 the census queue named members a server script cannot do without and paged
already has the capability for: ExtendScript's `UnitValue` (`as`, `convert`, `baseUnit`), the
reflection every ExtendScript object answers (`obj.reflect.properties`), the property count
`__count__`, the members a caught error has of its own (`e.number`, `e.line`), and a page
item's corner effects (`topLeftCornerOption`, `topLeftCornerRadius`, …), which paged's model
holds as `frameCornerOption*` and `frameCornerRadius*`. After the census became transitive
(ADR 1370, item 6), E4X's XML objects (`toXMLString`, `xpath`, `children`, `text`) weigh
most among the members a server script uses that paged has the capability for: XML import
reads XML and evaluates XPath already.

## Decision

1. **UnitValue** is ExtendScript's, written in the prelude: `UnitValue(value, unit)`,
   `UnitValue("3 mm")`, `UnitValue(other)` and a `MeasurementUnits` value as the unit, with
   and without `new`. The units are ExtendScript's fifteen (`in`, `ft`, `yd`, `mi`, `mm`, `cm`,
   `m`, `km`, `pt`, `pc`, `tpt`, `tpc`, `ci`, `px`, `%`), each by its abbreviation or its
   English name in the singular and plural, in any case (`inches`, `Points`, `traditional
   pica`); any other unit is `?` and keeps its value (`millimetre`, `q`), text without a known
   unit is `? 0`. `as(unit)`
   and `convert(unit)` go through points; pixels and percent through `baseUnit` (one point
   unless set). An unknown target unit is error 44 "Cannot convert" (new in
   `dom/errors.toml`, observed); `type` is read only (46). The `unit-value` case holds every
   spelling, form and error against InDesign 20.0.1.
2. **A UnitValue is its number in arithmetic.** ExtendScript overloads `+`, `-`, `*`, `/` and
   the comparisons on UnitValue (`UnitValue("1 in") + UnitValue("1 cm")` is in inches);
   ECMAScript has no operator overloading, so paged's UnitValue takes part in an expression
   through `valueOf`, its value in its own unit. Comparisons of values in one unit agree; mixed
   units and the arithmetic's unit do not. The case compares in one unit only; a script that
   adds UnitValues of different units gets the wrong number, and this ADR is where that is said.
3. **Reflection.** Every object answers `reflect`: a `Reflection` (`name`, `description`,
   `help`, `sampleCode`, `sampleFile`, `properties`, `methods`, `find(name)`) of
   `ReflectionInfo`s (`name`, `type`, `dataType`, `isCollection`, `description`, `help`). An
   object of InDesign's DOM answers from the adapter's description: its class's name, its
   properties and methods with their access and types. Any other object answers its class
   (`Object`, `Array`, `Function`, `UnitValue`, `Error`, …) and its own enumerable properties,
   then the four every ExtendScript object has (`__proto__`, `__count__`, `__class__`,
   `reflect`). Descriptions and help texts are empty: InDesign's are Adobe's.
4. **`__count__`** is how many properties a `for … in` over the object lists, inherited ones
   with them; 0 for a primitive; read only (46). Observed, InDesign 20.0.1. Two differences are
   known: InDesign counts a function's `prototype` (1, paged 0), and its DOM objects count
   their properties (`app.__count__` is 217), which paged's do not enumerate.
5. **An error's own members.** Every error a script catches has `number`, `line`, `fileName`
   and `source` (ADR 1326); the census counts them as the runtime's (`ERROR_MEMBERS`, held by
   a test). The runtime's listing keeps its names in an object without a prototype: an
   inherited accessor (`reflect`) swallowed the assignment of its own name, and the census
   missed it.
6. **Corner options.** A page item's eight corner members map onto paged's rows:
   `topLeftCornerOption` onto `frameCornerOptionTopLeft` and so on, the radii onto
   `frameCornerRadius*` in the script's unit. `CornerOptions` has InDesign's six values with
   the numbers observed in InDesign 20.0.1 (`NONE`, `ROUNDED_CORNER`,
   `INVERSE_ROUNDED_CORNER`, `INSET_CORNER`, `BEVEL_CORNER`, `FANCY_CORNER`) and IDML's
   spellings, which are paged's. A number where the enumerator belongs is error 30477, as in
   InDesign. The `corner-options` case writes a rectangle's corners one by one and a text
   frame's through `properties`, reads them back in points and millimetres, and compares the
   page's PDF.
7. **ExtendScript's XML objects.** `XML`, `XMLList` and `QName` are E4X's, written in
   `src/es/xml.js` over two natives (`src/es/xml.rs`): the text is read by the engine's XML
   reader and queried by its XPath subset, the ones XML import and
   `evaluateXPathExpression` use (ADR 1358). Both move from `paged-host` into
   `paged-host-api` (`xml_read`, `xpath`, behind its `xml` feature, which the wasm builds
   leave off), so the adapter reaches them; `paged-host` re-exports them under their old
   paths, and `xpath::evaluate_tree` runs the subset over a tree read from text. A script
   reaches the children by name (`x.Item`, a Proxy), by method (`children`, `child`,
   `elements`, `descendants`, `text`, `attribute`, `attributes`, `parent`, `childIndex`,
   `name`, `localName`, `nodeKind`, `length`, `hasSimpleContent`, `hasComplexContent`,
   `copy`, `appendChild`, `contains`), by E4X's attribute step (`x.@id`, `x.@*`, which the
   dialect rewrites to the method calls) and by `xpath`; `toXMLString` and `toString` write
   it back with E4X's pretty printing (`XML.prettyPrinting`, `prettyIndent`). What InDesign
   20.0.1 answers where E4X says otherwise is followed: an `XMLList` is also an instance of
   `XML`, `parent()` of a root or a copy is `null`, text that is not well-formed is
   `SyntaxError` 62 (`xmlSyntax`). Comments and processing instructions are not kept (the
   reader drops them; `ignoreComments = false` is refused and counted). Not here: XML
   literals, `for each`, `..`, the filter `.(…)`, writes to a child by name, and namespaces
   (the reader drops prefixes). Where paged differs and the case leaves it out: `typeof` of an
   XML object is `"object"` (InDesign's `"xml"`), two reads of one node are `===` (in
   InDesign only `==`), `elements(name)` answers the children so named (InDesign 20.0.1
   answers none, for any name), a child whose name is a method's (`x.name`) answers the
   method, and XPath beyond the subset (`count()`, `starts-with()`) is refused, naming what.
   The `xml-objects` case reads a find-change query's XML, recorded with InDesign 20.0.1.

## Consequences

- Scripts that convert measurements with UnitValue, list an object's properties through
  `reflect`, or round a frame's corners run; the conformance cases hold them to InDesign's
  answers.
- The UnitValue arithmetic difference (2.) stays until ECMAScript can express it; it is not
  counted as unsupported, because the expression does not fail. A script that depends on it is
  found by its output, not by the adapter.

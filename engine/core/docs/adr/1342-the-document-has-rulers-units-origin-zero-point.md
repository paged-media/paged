# ADR 1342 — The document has rulers: units, an origin and a zero point, kept through IDML

- **Status:** Accepted 2026-12-07. Amends
  [ADR 1322](1322-pageds-object-model-references-collections-every-item-units.md) (units and
  origins).
- **Scope:** Phase 2B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-model`
  (`preferences.rs`: `ViewPreference`; `DesignMap.view_preference`, `zero_point`),
  `idml-import` (`<ViewPreference>` and `<Document ZeroPoint>`), `idml-export`
  (`preferences::patch_view_preference`, `patch_zero_point`), `paged-mutate` (the property
  paths `DocumentRulerOrigin`, `DocumentHorizontalUnits`, `DocumentVerticalUnits`,
  `DocumentZeroPoint`), `paged-introspect` (their rows on `doc`; the derived row
  `frame.visibleBounds`), `paged-canvas` (their reads; protocol 85), `paged-script`
  (`object_model.js`: units `ci`, `ag`, `ruler`; origins `spine`, `ruler`; `UNITS`,
  `RULER_UNITS`, `POSITIONS`, `ORIGINS`).

## Context

InDesign shows positions in the document's ruler units, from its ruler origin (the spread's,
each page's or the spine), moved by its zero point; scripts that leave the measurement unit
at `AUTO_VALUE` read and write in those, and scripts set the origin and zero point to make
their numbers predictable. paged stored none of it: an IDML's `<ViewPreference>` passed
through export untouched and unread, `AUTO_VALUE` read points (ADR 1327), the object model's
`spread` origin meant the IDML spread's own coordinates (its centre), and ciceros and agates
were refused.

## Decision

1. **The rulers are document rows.** `documentRulerOrigin` (`SpreadOrigin`, `PageOrigin`,
   `SpineOrigin`), `documentHorizontalUnits` and `documentVerticalUnits` (IDML's measurement
   units: `Points` … `Pixels`) and `documentZeroPoint` (`[x, y]` pt), set by `Set` on the
   document (undoable; nothing on the page moves), read as they apply (unset: the spread
   origin, points, `[0, 0]`). Imported from `<ViewPreference>` and `<Document ZeroPoint>`,
   written back where InDesign keeps them, byte-identical when unchanged; the `.paged` part
   carries them (skipped when unset). New paths an older worker cannot apply: protocol 85.
2. **Units.** `ci` (a cicero as InDesign measures it, 12.787875 pt) and `ag` (an agate, 14 to
   the inch) join; `ruler` reads and writes in the document's ruler units, across for x and
   widths, down for y and heights (a bounds value's left and right across, its top and bottom
   down; a point `[x, y]` across then down).
3. **Origins** are measured from a point in the spread: `page` (the item's page's top-left,
   the default), `spread` (the spread's top-left — its pages' — no longer the IDML spread's
   own origin), `spine` (where its left-hand pages meet its right-hand ones; a lone page's
   binding edge), and `ruler`: the document's ruler origin moved by its zero point, as InDesign
   shows them (a page's own bounds from its spread's top-left, whatever the origin; at the
   spine origin the zero point moves the pages' bounds only, not an item's, as InDesign 20.0.1
   does).
4. **`frame.visibleBounds`**: an item's bounds grown by the part of its stroke outside its path
   (half a centred stroke, all of an outside one, none inside or without a stroke colour; a
   group's, its members' on the spread), a position row like `frameBounds`.

## Evidence

- `crates/idml-export/src/preferences.rs`: `the_rulers_are_written_where_indesign_keeps_them`.
- `crates/paged-script/tests/it/object_model_items.rs`:
  `units_and_origins_follow_the_document_s_rulers` (page, spread and spine origins on a
  left-hand and a right-hand page, the rulers' origin, zero point and mixed units, ciceros,
  agates, picas, pixels, a refused origin, the rulers through an IDML save and reopen).
- `crates/paged-script/tests/it/object_model.rs`: the origins of ADR 1322's tests at their new
  meaning; a write under the rulers.
- ADR 1344's three matrix cases: every unit × the three origins × the zero point at its origin
  and moved × a single-page and a two-page spread, against InDesign's recording.

## Consequences

- A script that read `{ origin: "spread" }` from an IDML got the IDML spread's centre-based
  coordinates; it now gets the spread's top-left-based ones (the same for paged's own
  documents, whose first page starts at the spread's origin).
- Other measurement units InDesign has (Q, Ha, American points, bai, mils, U) are not paged's:
  InDesign itself refuses them as the script preferences' unit.

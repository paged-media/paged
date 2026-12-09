# ADR 1374 — Transparency settings are paged's blending rows; records reach read-only objects

- **Status:** Accepted 2026-12-09. Amends
  [ADR 1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md) (page items).
- **Scope:** Phase 8, coverage track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md). Adapter only:
  `paged-compat-ids-dom` (`dom/classes/TransparencySetting.toml`,
  `FillTransparencySetting.toml`, `StrokeTransparencySetting.toml`,
  `ContentTransparencySetting.toml`, `BlendingSetting.toml`, `GeneralPreference.toml`; the four
  settings on every page item, `app.generalPreferences`; `dom/enums/BlendMode.toml`;
  `src/dom/transparency.rs`; `items::write_record`), the conformance case `transparency`,
  `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

Scripts make an item translucent or multiply it onto what is below
(`item.transparencySettings.blendingSettings.opacity = 40`), often in the record of a new
item. paged's model has the rows already (ADR 135): `frameOpacity` and `frameBlendMode` for
the whole item, `frameFillOpacity`/`frameFillBlendMode`, the stroke's and the content's, read
and written on every surface. Scripts also save, set and restore
`app.generalPreferences.ungroupRemembersLayers` around an ungroup, and read
`uiBrightnessPreference` to colour their dialogs.

## Decision

1. **Four settings, one blending setting.** Every page item answers `transparencySettings`,
   `fillTransparencySettings`, `strokeTransparencySettings` and `contentTransparencySettings`,
   each with `blendingSettings`, whose `blendMode` and `opacity` are the setting's two rows
   (`frame{,Fill,Stroke,Content}Opacity` and `…BlendMode`). An unset row reads as InDesign's
   default, `NORMAL` and 100. The specifiers are InDesign's
   (`…/@fill-transparency-settings/@blending-settings`), a setting's `parent` the item, a
   blending setting's its setting.
2. **`BlendMode`** has InDesign's sixteen values with their observed numbers, written in
   IDML's spelling; paged's modes InDesign lacks (Photoshop's `Dissolve`, the linear and vivid
   lights) read as their names. `opacity` takes a number from 0 to 100 and refuses anything
   else (30477, "Real (0 - 100)", a string too); `blendMode` takes the enumerator or its
   number (30477, "BlendMode enumerator").
3. **A record reaches a read-only object.** In a `properties` record or a new item's record, a
   record given for an object member InDesign keeps read only
   (`transparencySettings: {blendingSettings: {opacity: 25}}`) writes that object's
   properties, as InDesign does; written on its own, the member stays read only (30474).
   One writer (`items::write_record`) serves `properties =` and `add(record)`.
4. **The general preferences** are kept for the session, like every application preference:
   `ungroupRemembersLayers` (default true) and `uiBrightnessPreference` (0.5). InDesign
   20.0.1 ungroups a script's group the same either way: grouping by script moves the members
   onto the topmost member's layer, and ungrouping leaves them there (observed). An error's
   expected type reads "Boolean" for a boolean, as InDesign spells it.

## Consequences

- The `transparency` case sets, reads and refuses the four settings in InDesign 20.0.1 and in
  paged, and compares the page's PDF.
- Known gaps: the effects of a transparency setting (drop shadow, feather, glows, bevel, satin;
  paged has their rows, ADR 135) and a blending setting's `isolateBlending` and
  `knockoutGroup` (paged's `groupIsolateBlending` and knockout rows) are not bound yet; an
  unbound member is an unknown member, not a silent one. paged's `group` leaves each member on
  its own layer, where InDesign moves them onto the topmost member's layer; a script that
  groups items of several layers then ungroups them sees them on their own layers in paged.
  InDesign snaps `uiBrightnessPreference` to its brightness steps; paged keeps the number
  written.

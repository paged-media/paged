# ADR 1341 — An item transforms and fits in one call each, with the engine's own fitting

- **Status:** Accepted 2026-12-07.
- **Scope:** Phase 2B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-script`
  (`item_ops.rs`: `paged.transformItem`, `paged.fitFrame`, and `paged.moveFrame` and
  `paged.resizeFrame` moved there), `paged-canvas` (`model/resources.rs`:
  `CanvasModel::fit_frame_mutation`, `picture_pixel_size`), `paged-host-api` (the test host's
  `place`), the object model's `frame.transform` and `frame.fit`, `paged-introspect`
  (`hostFunctions`).

## Context

paged could set an item's stored transform (`frameTransform`, `paged.moveFrame`) and its
bounds, and fit a picture when it is placed (the host's `place` with `fit`), but a script
could not rotate, scale, shear, reflect or move an item about a point, nor fit a frame's
picture (or the frame to its picture) after the fact. A group's transform is stored relative
to its parent group while its members' are composed into spread space
(`paged_mutate::group_frame`), so a transform written naively doubles moves inside groups.
InDesign's scripts `move`, `resize`, set `rotationAngle` and `fit` constantly (the census:
`move` 50 scripts, `fit` 45).

## Decision

1. **`paged.transformItem(item, change, about?)`** composes, in the item's spread's
   coordinates, `change`'s linear parts (`matrix`, `scale`, `shear`, `rotate`, `reflect`,
   applied in that order, angles counter-clockwise) about a point, then its moves
   (`translate`; `moveTo` puts the point at a place). `about` is an `AnchorPoint` name of the
   item's bounding box, a point, or `{ anchor, own: true, stroke }`: an anchor of the item's
   own (turned) box, grown by its stroke. One mutation: a leaf's stored transform
   (`SetElementProperty frameTransform`), or a group's (`SetGroupTransform`, its stored
   transform re-expressed in its parent's frame), whose members follow.
2. **`paged.fitFrame(frame, mode)`** is `CanvasModel::fit_frame_mutation`: the picture's
   pixel size (its cached original's, else its embedded bytes'), then
   `paged_model::fitting::fit_transform` at the frame's fitting reference point
   (`Proportionally`, `FillProportionally`, `ContentToFrame`, `CenterContent`,
   `ContentAwareFit`) written as `imageContentTransform`, or for `FrameToContent` the frame's
   bounds made the picture's box. The same function serves the test host's `place` (a raster
   picture's bytes, then its fit); paged-host's place keeps its own call of `fit_transform`
   (link resolution is Phase 3A's).
3. In the object model: `frame.transform(change, about)` (its `translate` in the script's
   units, `moveTo` and a point in its units and origin) and `frame.fit(mode)`.

## Evidence

- `crates/paged-script/tests/it/host_functions/frames.rs`: `transform_item` (refusals; a
  rotation, a move and a group's move each undone and redone exactly), `fit_frame` (a picture
  fitted, then the frame to it).
- `crates/paged-script/tests/it/object_model_items.rs`:
  `an_item_transforms_about_its_reference_point`,
  `a_picture_fits_its_frame_and_the_frame_its_picture`,
  `a_group_holds_its_members_and_moves_with_them` (a nested group turned about its centre).
- InDesign's `move`, `rotationAngle`, `resize`, `fit` and `place` against these: ADR 1344's
  conformance cases.

## Consequences

- A transform is paged's, whatever surface asks: the editor's gestures keep their own
  mutations; a script's, a plug-in's and the adapter's go through this one.
- An item rotated or skewed still refuses a bounds write (ADR 1327); transform it instead.

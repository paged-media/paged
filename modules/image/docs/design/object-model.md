# The object model (layers, masks, adjustments, smart objects as typed objects)

2026-10-06. Design note for paged.image's contribution to the plugin
object-model contract (ADR 323, `contribute.objectModel` /
`host.objects`). Code: `glue/src/object-model/`. Tests:
`glue/test/object-model.spec.ts`, `glue/test/object-model-manifest.spec.ts`,
`image-engine/tests/it/object_schema.rs`.

**Problem.** An image frame's layer stack lived in the engine's single
layer slot and the image panel. A data binding, a script, the Node CLI or
another panel could not name a layer, read its opacity or replace its
pixels. Every command took an untyped payload.

## Kinds and addresses

Addresses are `plugin:media.paged.image/<kind>/<id>`.

| Kind          | Id                  | Rows                                                                                                                 | Source of the rows                                                |
| ------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `image`       | `<frame>`           | 5 (all read-only: width, height, layerCount, revision, pending)                                                      | hand                                                              |
| `layer`       | `<frame>/<layerId>` | 12 + `content` (name, visible, opacity %, blendMode, order, locked, clipped, kind, id, hasMask, bounds, pixelSource) | hand; `blendMode` members generated from the `compose.*` registry |
| `mask`        | `<frame>/<layerId>` | 2 + `content` (enabled, bounds)                                                                                      | hand                                                              |
| `adjustment`  | `<frame>/<layerId>` | 89                                                                                                                   | **generated** (see below)                                         |
| `smartObject` | `<frame>/<layerId>` | 5 (source, sourceWidth, sourceHeight, scale, renderPending)                                                          | hand                                                              |

`<frame>` is the frame's `Self` id and `<layerId>` the engine's stable
layer id (it survives reorders). Both are **session handles**: InDesign
renumbers `Self` ids and drops the container parts. A stored reference
selects by name, for example
`rectangle[label.x-paged:oid=…] > plugin:media.paged.image/layer[name="Badge"]`.

### The generated adjustment schema

`image-engine/tests/it/object_schema.rs` writes
`glue/src/object-model/generated/image-schema.json` from two sources:

- the kernels' `ParamsLayout`, through `image_kernels::lookup`;
- the stored block, `AdjustParams::to_wire`, which gives each value's slot
  and default.

The only hand-written part is the binding of a wire slot to a kernel field.
The test checks it in both directions:

- every bound kernel field exists with the component count of its WGSL type;
- every field of a bound kernel is either bound or named internal;
- every wire slot is covered exactly once;
- every slot is live: perturbing it round-trips through `from_wire` and
  `to_wire`.

The liveness check found the two gated values: `posterize.levels` and
`threshold.threshold` are only kept while their gate is on. Their rows say
so (`gatedBy`).

The file is a test output. Nothing enters the wasm, so the committed
artifact's source hash does not change.

## Reading and writing without the engine's layer slot or a GPU

A frame's image is read and written by the engine's `object` module (image
ADR 497): `Frame::open` takes the placed picture, the frame's label and the
document's parts, `read` answers a path, and `plan` carries out a batch on a
copy of the layers and answers what to store. The bundle reaches it through
`object-engine.ts`, the native host directly (engine ADR 1571).

**Writes** use the session store's label-hash pattern (ADR 462). The
content-addressed parts come first: the manifest, the buffers and a record
at `f/<frame>/r<rev>-<hash>.json`. Then ONE engine batch moves the frame's
`x-paged:media.paged.image` marker. Undo reverts the marker, so a write is
one undo step, and redo still lands on a revision whose parts exist.

- The marker is the plugin's ONE label on the frame: exactly
  `x-paged:media.paged.image`, whose value is the envelope
  `{"v": 2, "data": {…marker}}` that core and the SDK registry require.
- The planner is the PLUGIN-level `batch` of the contribution (SDK
  0.2.43). Layers, masks, adjustments and smart objects share one stack,
  so every op of a batch, whatever its kind, is applied to one copy of each
  frame's stack in batch order: one planner call, one write. (Planned per
  kind, the second kind's plan would start from the stack before the
  first's and drop its change; the registry now refuses that conflict.)
- `hostOf` answers the canonical item address (`rectangle:<id>`), read from
  the scene tree, so it is async; the same address is the write's label
  host.
- A page or doc scope (`page:#2 > plugin:media.paged.image/layer`) is
  resolved by the registry through `hostOf`; the plugin's `list` sees only
  item and plugin scopes.
- `content` (the pixels) and the `asset` rows `layer.pixelSource` and
  `smartObject.source` are `heavy`: `getAll` reads them only with
  `{ content: true }`.

**The picture.** Every write composes it in the same batch, on the CPU fold
(image ADR 480), and places it with `replaceImageBytes` when it changed.

- The native build also runs the direct adjustments (Gradient Map, Selective
  Color, Color Lookup) and fill layers from their scalar twins. The browser
  build asks for a device for those and refuses without one.
- A Develop layer and a layer in Dissolve need a device everywhere. A smart
  object with smart filters is drawn again only in the open session. Such a
  write is refused with the reason, and nothing is stored.
- A document of an earlier version may still hold a revision stored with
  `pending: true`: its frame shows the picture before it, and the editor
  finishes it when the frame opens there.

## Typed commands

All 39 commands have a typed twin with the same id, so the untyped
baseline for `media.paged.image` drops from 39 to 0.

- 35 twins keep their behaviour, acting on the image in the edit context.
  They take no arguments.
- `addLayer {image, name}`, `addLayerMask {layer}`,
  `addLayerMaskHideAll {layer}` and `convertLayerToSmart {layer}` name
  their target and run headless through `host.objects`.
- `replaceLayerPixels {layer, source}` is new.

## Data sets (Photoshop variables)

A Photoshop data set is one apply per record. Each `Binding::Property`
(ADR 558) lowers to a `host.objects.batch`, which is one undo step:

- **Visibility variable**: target `…/layer[name="Badge"]`, path `visible`,
  coerced to `bool` by the row's schema.
- **Pixel-replacement variable**: target `…/layer[name="Photo"]`, path
  `pixelSource` (an `asset`), or `content` (bytes).
  - The bundle has no network door. The binding layer resolves a file path
    or URL to bytes or a `data:` URL.
  - The replacement is placed as is, centred.
  - The last applied source reads back from `pixelSource`.
- **Text-replacement variable**: there is no target. A raster type layer
  is pixels (see the gaps).

Persistence follows ADR 559 §6. The recipe goes in an `x-paged:bind` label
on the host frame (`hostOf` = the frame's canonical item address, e.g.
`rectangle:<id>`). The target is a selector over
layer names. The frame's image carries the last applied values, or the
previous ones while a bake is pending.

The spec drives two records through `host.objects`. The binding itself is
Wave 5.

## Panel fields that should become a shared `PropertyField`

Done: the schema panel "Image properties" (`glue/src/panels/properties-panel.ts`)
declares a property row for EVERY writable row of the layer, mask, smart-object
and adjustment kinds (`IMAGE_PANEL_FIELDS`; a spec holds it to the schemas).
Adjustment parameters are grouped into sections (tone, hue/saturation and its
six ranges, colour balance, black & white, channel mixer, levels per channel,
photo filter, curves, filters). The indexed scalars stay flat rows with
labels ("Greens saturation", "Green from constant"). The two curves rows keep
the typed list field: they are nullable (null = off), and the host's items
editor cannot start a list from null. The list below was the original survey.

- **Layers** (host Layers panel through the binding provider):
  - `layer.visible`, `layer.locked`, `layer.name`;
  - `layer.opacity` and `layer.blendMode`, which the host panel cannot
    show today because `LayerSummary` has neither;
  - `layer.clipped`, `mask.enabled`.
- **Tone section**: exposure, brightness/contrast, saturation, white
  balance, levels, blur σ, sharpen, hue rotate, vibrance, posterize,
  threshold, black & white, photo filter, colour balance, channel mixer,
  per-channel levels, curves. These map to the `adjustment.*` rows when the
  target is an adjustment layer.
  - The panel's uncommitted preview chain is session state. The field needs
    a transient (preview) mode.
- **Hue/Saturation section**: `adjustment.hueSaturation.*`.
- **Smart-object section**: `smartObject.source` (replace contents).
  - Scale stays a command, because it is a GPU re-render.
- **Not object properties**: tool options (brush size, hardness, flow,
  spacing, wand tolerance), the foreground and background colours, and the
  selection.

## Gaps

| Gap                                                                                                                                  | Class                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| No text layer: type is rasterised into pixels, so the text-replacement variable has no target                                        | not modelled (by design)                                                                 |
| Non-identity composites are not baked headless; stored `pending`                                                                     | constitution (GPU-only); needs a GPU realm, for example the Node CLI on a WebGPU runtime |
| Smart-object re-render and `scale` writes (the engine draws a placement on the CPU since ADR 482; the manifest edit still defers it) | `renderPending`, `scale` read-only                                                       |
| Pixel replacement only "as is" (no fit, fill or conform)                                                                             | GPU resample                                                                             |
| `http(s)` pixel sources                                                                                                              | no fetch door (manifest `network: false`); the caller resolves                           |
| A placed _layered_ PSD reads flat until opened in the editor                                                                         | engine door: no stateless PSD→manifest export                                            |
| No `group` kind; `order` is refused in a grouped stack                                                                               | plugin follow-up                                                                         |
| A write to the frame that is open in the image edit context is not merged into the live session                                      | plugin follow-up (the session should observe its marker)                                 |
| Adjustment rows carry no ranges or units                                                                                             | `ParamsLayout` has none (frozen ABI; needs an amendment or registry ranges)              |
| 35 typed twins take no target and act on the edit-context session                                                                    | plugin follow-up (explicit targets)                                                      |
| 16-bit layers: `content` read refused; replacement is 8-bit                                                                          | plugin follow-up                                                                         |
| After an InDesign round trip, the parts are gone: the frame opens flat from its baked image (the marker survives and points nowhere) | by design (ADR 559: parts are a cache)                                                   |

# 1571: The layers of placed pictures are read and written on every surface

- Status: Accepted 2026-12-30
- Extends: engine ADR 1539 (modules' commands without an editor), 1540 and 1570; applies image ADRs 462,
  491, 496 and 497, and PM-0026

## Context

The image module keeps the layers of an edited picture in the document: content-addressed parts under
`paged/media.paged.image/`, a record per revision, a label on the frame that names it (image ADR 462). In the
editor every layer, mask, adjustment and smart object is an object with an address. A script, a job, the command
line and MCP answered `no object kind plugin:media.paged.image/…`.

## Decision

1. **`paged-host/src/modules/image.rs` is the image module of ADR 1539's registry.** Its kinds and commands are
   read from the bundle's `manifest.json`. What a path reads and an operation does is `image_engine::object`
   (image ADR 497), the code the editor's bundle runs through its wasm.
2. **The host does four things**: it finds the frames (rectangles, ovals and polygons of the spreads, those in
   groups and inside other frames too), hands over a frame's picture, label and stored parts, writes what a
   plan leaves as one batch (`ReplaceImageBytes` when the picture changed, `SetPluginMetadata`), and keeps the layers
   of the pictures read last (32, at most 256 MB). A frame it kept is used only while its label and the hash of its
   picture are the same, so an undo or a relink is seen.
3. **Fourteen commands name what they change and run here.** The other 291 are entries of menus, tools and
   dialogs that act on the image open in the editor; they are refused as `unmapped` with that reason. A test holds
   the split to the manifest: a command with arguments runs here, one without does not.
4. **Everything is computed on the CPU.** A result never depends on the computer's graphics. What the CPU cannot
   compose is refused with the reason, and nothing is written.
5. **A creation says where**: `Op::Create` of the registry carries the call's `within`.
6. **`content` is declared.** The pixels of a layer and of a mask were a row the plug-in host added from the kind's
   registration; they are now in the manifest, so a host that only reads the manifest has them too.

## Consequences

- `paged.batch([{ op: "create", kind: "plugin:media.paged.image/adjustment", within: "rectangle:u5", props: { "exposure.ev": 0.5 } }])`
  gives in a job the picture, the parts and the label the editor gives, byte for byte.
- A document edited natively opens in the editor with its layers, and the other way round.
- A picture that is only linked is placed in the document when one of its layers is written, as in the editor.
- Listing the images of a document opens each picture, as the editor does.
- With the actions of ADR 1570, the native `paged` grows by about 1 %: 2.4 MB on Windows (257.1 to 259.6), 0.9 MB
  in the compressed file a package carries. It links no graphics device.
- Template fields of the module (`picture`, `adjustmentPreset`, `layerVisibility`) are still filled in the editor.

## Evidence

- `paged-host/tests/it/image.rs`: the shared results, a script's edits with undo, redo, save and reopen, refusals
  that write nothing, a linked picture.
- `modules/image/glue/test/headless/native-document.spec.ts`: the editor's bundle reads, edits and opens a document
  a native script edited; `paged-host/tests/it/image.rs` holds that document to what the host makes.

# ADR 494 — Type and smart filters stay editable through a canvas change and an edit

- **Status:** Accepted 2026-12-23. Amends [ADR 474](474-type-layers.md) and
  [ADR 482](482-smart-objects-in-full.md).
- **Scope:** `paged-psd`'s `text_layer.rs`; `image-engine/src/layers/{type_layer,mask_target}.rs`,
  `image-engine/src/smart.rs`; `glue/src/{type-layer,type-overlay,smart-session}.ts(x)`,
  `glue/src/object-model/canvas-ops.ts`.

## Context

- Turning, flipping or straightening the canvas made every type layer pixels.
- The headless canvas operations moved a type layer's pixels but not its source, so the next edit drew
  the text where it had been.
- Editing a PSD's text dropped its rotation and every setting the source has no field for: kerning,
  OpenType features, a stroke on the glyphs.
- A smart filter in a mode other than Normal kept the whole object from being drawn, and the filter
  mask could only be set from a selection.

## Decision

1. **A type source has a transform**: two by two, about the frame's origin, after Warp Text. Its scale
   is in the sizes, so an upright source stores nothing and older sessions read the same. Every canvas
   operation but a perspective crop maps frame, sizes and transform. A turn by quarters or a flip keeps
   the pixels it moved, exactly. A resampling one leaves the render due, for the next edit.
2. **Turned text is drawn once.** The transform goes into the control points of the warp mesh, so a
   warped and turned text is resampled one time. Quarter turns are moved pixel for pixel and need no
   GPU.
3. **What a PSD says beyond the model is kept per run**, as engine data, and written back. Its lengths
   follow the text's scale. A setting that names a line-breaking table is not kept, because those
   tables are written new.
4. **A smart filter blends in any mode** (`paged-blend`). The mode mixes the colours; the alpha is the
   filter's, because a filter replaces its input and is no second layer.
5. **The filter mask is a paint target**, like a layer mask or a channel: brushes and fills write it,
   one undo step each. The filters run once when it is chosen, and strokes mix the two results that
   pass left. When the object changed since, its filters run again instead.
6. **A perspective crop** cannot be held by a text transform. The type becomes pixels in the crop's
   own undo step, and the status names the layers.
7. **An armed tool follows the picture's size.** A tool reads where the picture lies in its frame when it
   is picked. A canvas change, or the undo of one, now updates the placements handed out
   (`refitHeld`), so the next click or stroke lands where it points.

## Consequences

- Kept settings are not drawn: a text with a glyph stroke loses the stroke on screen when it is edited,
  and has it again in Photoshop once Photoshop updates the layer.
- Laid-out text starts on a whole pixel, so a straightened text can move by up to half a pixel when it is
  edited.
- Choosing the filter mask needs WebGPU, as the filters do.
- Smart objects and their filters are still 8 bits per channel.

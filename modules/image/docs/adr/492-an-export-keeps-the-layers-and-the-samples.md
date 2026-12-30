# ADR 492 — An export keeps the layers and the samples

- **Status:** Accepted 2026-12-23. Amends [ADR 460](460-document-is-not-the-store.md),
  [ADR 468](468-export-as-and-metadata.md) and [ADR 479](479-depth-and-colour-modes.md).
- **Scope:** `glue/src/file-output.ts`, `glue/src/decode-worker.ts`, `glue/src/decode-pool.ts`,
  `image-engine/src/{smart,psd_write,export,ingest,display,color_mode}.rs`.

## Context

- The layered PSD and TIFF exporters wrote into the PSD the picture was opened from. A PNG with
  layers added, and any picture reopened from its frame, has none, so nothing was exported.
- With adjustments of the panel that are in no layer, or a layer the writer refuses, the PSD exporter
  wrote one flattened layer instead. The person asked for the layers.
- An export with pending adjustments went through an 8-bit buffer: a 16-bit ramp of 1,024 levels came
  out with 256. "Apply to file" always wrote 8 bits.
- The decode worker handed a float image over as 8 bits and still called it float. Its report that a
  source's depth had been reduced was lost.
- An RGB PSD in a space of its own (Display P3, Adobe RGB) was taken for sRGB, and the files written
  from it were tagged sRGB, which changes its colors. So was a 16-bit PNG or TIFF.
- A 16-bit or float photo with an orientation tag was narrowed to 8 bits to be turned.

## Decision

1. **A stack without a PSD is written into a new one,** a PSB when a side is over 30,000 px. A layered
   TIFF is made from that. The stack's mode, depth, resolution and profile go with it.
2. **The layered exporters never flatten.** Adjustments that are in no layer, and layers that cannot be
   written, refuse the export, say why and name the remedy. "Apply to file" is the flattened one.
3. **An adjusted export is encoded from an image at the source's depth,** and "Apply to file" writes
   16 bits when the image has them and the format holds them.
4. **The worker hands over float samples,** the display treatment and the depth report. The document
   registers all three.
5. **A PSD's own RGB space stays.** The layers keep their numbers, as the file's untouched layers must,
   and the profile is kept with the stack, in the stored layers too. Each file written from it carries
   that profile. A target that cannot carry it (Gray, CMYK, a format without profiles, no embedding)
   gets the pixels converted. The panel says that the preview shows the numbers as sRGB.
   Converting the layers on open was the alternative; it would rewrite every untouched layer of the
   file on the next save.
6. **A 16-bit PNG or TIFF is converted to sRGB on open,** as an 8-bit one is, at 16 bits. Turning an
   image moves its samples at their own depth.

## Consequences

- The canvas shows a Display P3 PSD a little less saturated than Photoshop does. Its files are right.
- Changing the mode of such a document converts out of its own space first.

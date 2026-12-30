# ADR 493 — A commit keeps the print intent

- **Status:** Accepted 2026-12-23. Amends [ADR 462](462-sessions-persist-in-parts.md) and
  [ADR 481](481-n-channel-planes-and-the-ink-fold.md).
- **Scope:** `glue/src/session.ts` (`commitNow`), `glue/src/object-model/pgil.ts`,
  `image-engine/src/{export,ingest,planes,layers_persist,readouts}.rs`,
  `image-engine/src/layers/fold/ink.rs`.

## Context

- A commit put an untagged RGB PNG in the frame. For a CMYK picture the PDF exporter then converted
  sRGB back to the press: pure black became four inks and the file's own numbers were gone.
- "Commit" with nothing edited did this too, to a file nobody had touched.
- The stored layers kept the mode and the profile but not the inks, so a reopened picture derived them
  from RGB.
- A flat CMYK JPEG, TIFF or PSD opened as an RGB document.
- A separate print file beside the frame's picture was considered. The PDF exporter already passes a
  placed CMYK TIFF's inks, alpha and profile through, so the frame's own picture can be that file, and
  there is one picture to keep in step instead of two.

## Decision

1. **A commit with nothing edited writes nothing.** Placing a new picture is not such a commit.
2. **The frame of a CMYK document with a profile holds a CMYK TIFF** (LZW, 8 or 16 bits, its alpha
   unassociated, the profile and the resolution embedded). The numbers are the ink fold's. A plan that
   does not fold in inks is composited in RGB and converted through the profile, as it is shown.
3. **An RGB document in a space of its own** (ADR 492) is a PNG that carries its profile. Any other
   document stays an sRGB PNG.
4. **A layer's inks are stored** with it: manifest version 11, one slot after a layer's record, with
   the bits of a sample and `255 − ink` as C, M, Y, K. The TypeScript codec writes them back while the
   layer's pixels are the ones they were read with, and drops them otherwise.
5. **A flat CMYK file with a profile opens as a CMYK document** with its own inks.
6. A CMYK file without a profile has no space to stay in. Its frame gets RGB, and the status says so.

## Consequences

- Measured on Photoshop 27.10's documents: the committed inks are at most 1 of 255 from its merged
  plates, a flat file's are its own, and a stored session folds to the same numbers.
- A 16-bit CMYK file is still read at 8 bits, which the panel states.
- An older build does not open a version 11 session's layers; the frame still shows its picture.

## Amendment (2026-12-24): the PDF, checked in the editor

The frame's file was right, but while the picture stayed selected the PDF took the live RGB picture over
it. Engine ADR 108 and editor ADR 1259 (both amended) close that. The journey
`image-print.journey.spec.ts` exports a PDF of a CMYK picture as placed, turned but not committed,
committed, and reopened: four inks each time, and the same samples from the edit on.

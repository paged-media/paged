# ADR 704 — PPTX export regenerates slides and carries masters, layouts and themes

- **Status:** Accepted 2026-10-05.
- **Scope:** `pptx-export`, `packages/slide-host-model`, the exporter in `packages/slide-bundle`

## Context

Once a deck is native, edits land on the engine's model. Patching them back into the original
XML (the Word plugin's approach) would need a mapping from every native edit to a byte range;
for slides, where shapes are created, moved, regrouped and restyled freely, that mapping is most
of an exporter anyway.

## Decision

- An **unedited** deck (its fingerprint equals the one recorded at import) exports as the original
  bytes.
- Otherwise slides are **regenerated** from a read model of the native document. Slide masters,
  layouts and themes are copied from the original package through the layout map whenever the
  master spread they came from is unchanged; an edited or new master spread becomes a new layout.
- Placeholder-tagged items become placeholders again, writing only what differs from the layout.
  Shapes whose geometry still matches their stored preset become preset geometry. Paragraph
  styles `Body Ln` become list level n. Notes, transitions and timing come from plugin metadata.
- What cannot round-trip is listed in the export dialog.

## Consequences

- Any native edit can be exported; fidelity depends on the read model, not on a patch mapping.
- Byte-level identity holds only for unedited decks.

## Amendment (2026-10-24): identity per slide

[ADR 711](711-powerpoint-parity-program.md): byte identity holds per slide. A slide the
document did not change keeps its part, its relationships and its notes byte for byte, even when
other slides were edited. Within an edited slide, an unchanged shape keeps its original XML.
Export reads the document through `host.documents.exportPaged`.

## Amendment (2026-10-29): masters and layouts written

[ADR 712](712-two-level-masters-and-placeholders-as-overrides.md): masters and layouts are
written where the document changed them (name, Preserve, shapes and placeholders, a
placeholder's text style, a deleted layout), and kept byte for byte otherwise.

## Amendment (2027-01-02): identity per property of an edited text

One letter typed into a title rewrote its paragraph from the document, and what the document does
not hold was lost: an outline or a shadow of the letters, tab stops, the kerning threshold, an East
Asian font, the language of a run; line spacing in percent became a fixed one. Now an edited
paragraph keeps the XML of every property that was not changed (`kept.rs`): its `a:pPr`, the
`a:rPr` of each run whose text stood there, and its `a:endParaRPr`. A typed letter takes the
properties of the run it is in, and a paragraph begun with Enter those of the one before. Only a
changed property is written anew. A shape whose text was edited keeps its place to the EMU, a
turned one too.

## Amendment (2027-01-02): a deck gets its notes master with its first notes

Notes written in a deck without a notes master, which a new presentation and many decks of other
programs are, were not in the file, and Save said so. The export makes the master as PowerPoint does
(`notes.rs`): the notes page's six placeholders on the deck's notes size, and a theme part of its
own. It is made only when a slide gains notes and the deck has none.

## Amendment (2027-01-02): transitions written

A transition that was set or changed here was not in the file, and nothing said so. Now
`transition.rs` writes it where it differs from the deck's: an effect ECMA-376 knows as
`p:transition`, a later one or a duration in an `mc:AlternateContent` with a fallback, as PowerPoint
does. The effect's other attributes and its sound stay the deck's while the effect is the same. A
direction the effect does not take is left out, and PowerPoint's ribbon names (*Shape*, *Uncover*,
*Clock*, *Cube*, *Box*) become the effects they are in the file (`circle`, `pull`, `wheel`, `prism`),
by which names a deck opened again shows them.

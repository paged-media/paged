# ADR 1585 — Carlito and Arimo stand in for Calibri and Arial

- **Status:** Accepted
- **Date:** 2027-01-02
- **Relates to:** ADR 1330 (the host's font sources), ADR 1389 (a load's font alerts), ADR 1584
  (view surfaces)

## Context

Most Word, Excel and PowerPoint files are set in Calibri or Arial. Neither may be shipped, and a
browser does not have them, so their text was set in Inter, which is wider: lines broke elsewhere,
a table grew, numbers filled a column as `####`.

Two families under the SIL Open Font License were drawn to the same widths: Carlito for Calibri,
Arimo for Arial. Over the letters up to U+024F (Carlito's regular, bold and italic and Arimo's
regular and italic against the originals), one letter's width differs (`ƒ`), and the line metrics
are equal.

## Decision

1. **One table, in the engine.** `paged_renderer::stand_in` says which family stands in for which.
   Every host resolves through it, so the editor, the command line, a PDF and a view surface set a
   document in the same face.
2. **Its own face first.** A family's own face, registered or from the host's sources, always wins;
   the stand-in comes next, and the document's default face last.
3. **A stand-in is a substitute.** The face reports, the alerts and the document's mark of
   substituted text treat it as one and name it. The document still says `Calibri`.
4. **The engine asks, the host fetches.** `standInsWanted` names the faces the open document or the
   view surface would use and does not have. The editor ships both families (3.7 MB in six files)
   and fetches a file the first time it is asked for. A PDF export waits for the files under way.
   A host without them sets the text in the default face, as before. The editor also gives the page's
   own fields the face, so a cell being typed in looks as it does drawn.
5. **Calibri Light is set in Carlito too**, which has no light weight: its widths are nearer than any
   other family's.

## Consequences

- The command line does not ship the two families. It uses them where a font folder or the system has
  them.
- Aptos, the default of newer Office versions, has no free equivalent and stays in the default face.

# ADR 1351 — Page items are written and placed as IDML snippets

- **Status:** Accepted 2026-12-07.
- **Scope:** new crate `paged-snippet` (`idms.rs`: a package flattened into a snippet and a
  snippet unflattened onto a page; `lib.rs`: `export_snippet`, `place_snippet`);
  `paged-script` (`paged.exportSnippet`, `paged.placeSnippet`; the document's `exportSnippet`
  and `placeSnippet`); `paged-cli` (`paged snippet export | place`; the parity table). Phase 5
  of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); builds on
  [ADR 193](193-page-item-snippets.md).

## Context

InDesign moves page items between documents as snippets: `.idms` files, an IDML package
flattened into one XML document under `<Document>` — the resources, the layers, one `<Spread>`
holding the page items (no `<Page>`) and the stories. Scripts export them
(`exportFile(ExportFormat.INDESIGN_SNIPPET)`) and place them (`place(file, point)`), and
template libraries keep them. paged's copy and paste (ADR 193) has its own JSON snippet, which
InDesign does not read.

## Decision

1. **A snippet is IDML.** `paged-snippet` reads and writes `.idms` through the IDML reader and
   writer the engine already has, so it means what a document means:
   - **Export.** The items (of one spread) are copied as ADR 193 copies them — the items whole,
     their stories, the styles, swatches and conditions they name — pasted in place onto a blank
     page of their page's size, the blank written as IDML, and the package flattened: the
     Graphic, Fonts and Styles parts' resources, the transparency defaults, the layers, one
     `<Spread>` with the page items, the stories, the colour groups.
   - **Place.** A snippet is unflattened onto a page of the target page's size (the resources
     into their parts, the page items into a spread with one page, each story into its part),
     opened by the IDML reader, copied whole and pasted — one undo step — in place (the items
     keep their position relative to the page) or with the snippet's top-left at a point.
2. **Positions are InDesign's.** A snippet's items sit in their spread as on InDesign's single
   page, centred on the spread's origin: the export moves them there from wherever the page sat,
   and a snippet is unflattened onto a page so placed. A snippet InDesign wrote therefore lands
   where InDesign puts it at its original location, and one paged wrote where InDesign expects.
3. **Every surface.** `paged snippet export DOC --items A,B -o OUT.idms` and `paged snippet place
   DOC SNIPPET [--page P] [--at X,Y] -o OUT`; `paged.exportSnippet(items, path?)` (the text, or the
   file through the host) and `paged.placeSnippet(path | { snippet }, { page, at })` on any
   document, the editor's included; a document's `exportSnippet` and `placeSnippet`.
   `PlaceSnippetOptions` is the one option type.

## Evidence

- `crates/paged-snippet/src/lib.rs`: page items round-trip through a snippet (the text and the
  page-relative bounds, in place and at a point); what is not a snippet is refused.
- `crates/paged-cli/tests/it/script_conformance.rs`: `snippets` — export and place through both
  doors, byte for byte; goldens of `paged snippet`.
- ADR 1354's conformance cases: InDesign places paged's snippet, and paged places InDesign's,
  where InDesign does.

## Consequences

- A snippet carries what IDML carries: module content (a sheet, a drawing) is not in it.
- `paged read snippet` (ADR 193's JSON for the clipboard) is unchanged.

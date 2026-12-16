# ADR 1385 — Repeat with data is a host operation: copies filled, measured by the composer, set in columns and rows

- **Status:** Accepted 2026-12-13. Amended 2026-12-16: a picture may stand in text.
- **Scope:** `paged-renderer` (`BuiltDocument::fitted_bounds`), `paged-canvas`
  (`CanvasModel::laid_out_bounds`), `paged-data-lower` (`repeat`: `plan_repeat`, `settle_copy`;
  `merge::field_text`), `paged-merge` (`compose`, `ComposeSpec`: the one composition),
  `paged-host` (`data::compose`: the records of the document's own query), `paged-host-api`
  (`DocumentHost::data_compose`, `DataComposeOptions`), `paged-script` (`paged.dataCompose`,
  `doc.dataCompose`, with `records` on the document's model), `paged-cli` (`paged data compose`);
  plug-ins reach it through `host.model` (a write). Named by [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md)
  (D5: composition is a host operation); supersedes, for a repeat group, [data ADR
  554](../../../../modules/data/docs/adr/554-record-flow-pagination.md)'s "height is a model, not a
  measurement".

## Context

A catalogue of product cards has cards of different heights: a long name wraps, a short one does
not. The data module's catalogue repeats whole pages; its record flow estimates a record's height
as its field count times a line height; Data Merge's Multiple Records sets fixed cells. None of
them measures a card, and none runs headless from the document alone except Data Merge. The
build fitted every auto-sizing text frame to its text, but kept the fitted boxes to itself: no
read answered how tall a frame came out.

## Decision

1. **The composer's heights are readable.** The build keeps the boxes it fitted auto-sizing text
   frames to (`BuiltDocument::fitted_bounds`), and `CanvasModel::laid_out_bounds(id)` answers an
   item's spread-space box as laid out: an auto-sizing frame at its fit, a group as the union of
   its members, anything else as authored.
2. **A repeat group is a group and a query.** The template is a group on a page; its text
   frames hold Data Merge placeholders (`<<field>>`, engine ADR 1350). Each record of the query, in
   the query's order, gets a copy of the whole group (every member: a background, a rule, a
   picture keep their design), and each placeholder of the copy is replaced in place by the
   record's field as Data Merge prints it (`merge::field_text`), so it keeps the placeholder's
   style. Image placeholders are not filled yet.
3. **Each copy is measured, in a sandbox.** All copies are pasted and filled in a copy of the
   document (engine ADR 1310) and built once. Inside a copy (`settle_copy`): a text frame the
   composer fitted keeps its authored top (it grew about its reference point and is moved back),
   what sits below it, across from it, moves by the change in its height, and a member that
   encloses others (a card's background) stretches to keep them inside. The copy is as tall as
   its members then reach.
4. **Copies are set in rows.** `columns` copies to a row, `columnGap` between them; a row is as
   tall as its tallest copy and the next starts `rowGap` below it. The first row starts at the
   template's place; a row that does not fit above the page's bottom margin starts the next page
   at its top margin. Pages are added after the template's, with its master. A copy is never
   split; a copy taller than an empty page is refused by name ("copy 1 is 60.0 pt tall; a page
   holds 38.0 pt") and nothing is written.
5. **A run replaces the last one.** The template stays, hidden; copy 1 takes its place. Every
   member of a copy carries the stamp `{kind: "repeat", layout, record}` (with the record's key
   where the query names key fields, and the page when the run added it), so the next run removes
   exactly what the last one made and the pages it added that are left empty, then composes
   again. A run is one undo step; an error takes everything back.
6. **One operation on every surface.** `paged_merge::compose(model, records, spec, keys)` is the
   composition, beside Data Merge's `merge`. `DocumentHost::data_compose` with
   `DataComposeOptions` (group, query, columns, columnGapPt, rowGapPt, and the data run's sources,
   date and locale) reads the records of the document's own query and composes them: `paged data
   compose DOC --group G --query Q [--columns N] [--column-gap PT] [--row-gap PT] [--source
   ID=FILE] -o OUT [--json]`, `paged.dataCompose(options)`, `doc.dataCompose(options)`. With
   `records` (records given whole, and `key`, the fields naming one) a script or a plug-in's
   `host.model` document composes on the document's model with no host, as `dataMerge({ records
   })` merges: how the editor repeats the records its data module queried. The answer: the
   copies, the pages, what was removed, and each copy's record, key, page and measured height.

## Consequences

- The data module's catalogue and record flow keep their writers for now; moving them onto this
  operation (D9, one writer) is their own step. The editor's Repeat with data command and its
  inspector (data ADR 571, editor ADR 1245) build on this operation.
- The layout is given on each run, not stored: a recipe entry for it (D1, `layouts`) comes with
  the editor's command.
- The auto-size reference point cannot be set by a mutation; the settling step reads where the
  fit put the frame, so any reference point works.
- Copies overlap while they are measured; members with text wrap could measure differently than
  where they are set. Records are filled by Data Merge's field reading (a DECIMAL prints as the
  CSV gives it, `44.9`); formatting a value is a binding's job, not a placeholder's.
- Tests: `paged-data-lower` `repeat::tests` (rows, pages, too tall, settling),
  `paged-canvas/tests/it/laid_out_bounds.rs`, `paged-cli/tests/it/repeat_group.rs` (the lighting
  fixture's `author-cards.js`: a long title grows its card, copies continue on an added page and a
  second run replaces them, a copy taller than a page is refused), `paged-script/tests/it/
  data_compose.rs` (records given whole, composed with no host; bad options refused).

## Amendment — 2026-12-13: the layout is kept in the recipe

A run keeps its layout in the document's recipe (PM-0023 D1): `DocumentPayload::layouts`, one
`RepeatLayout { group, query, columns, columnGapPt, rowGapPt }` per group, a later run for the
same group in place of the earlier one (`paged-data-session` `core/layouts.rs`; the label reader
restores it with the other document-only recipe keys). So a worker composes it again without
being told:

- `paged data apply` (and with it `paged data candidate` and `paged data publish`) composes every
  kept layout as its last step, over the run's records, after the bindings are written; the
  report lists each one's answer under `layouts`. A layout that cannot be composed is named there
  with its reason, fails the run and is the preflight finding `data.layout.failed` ([ADR
  1384](1384-a-data-runs-findings-are-preflight-findings.md)), so a strict run is withheld. A
  recipe with layouts and no bindings is applied.
- `paged data compose DOC -o OUT` with no `--group` composes every kept layout; with `--group G`
  alone, the group's kept query, columns and gaps; with `--query`, the run as given, kept for the
  next one. `DataComposeOptions` likewise: no group and no query is every kept layout, a group with
  no query the kept one.
- The editor's Repeat with data keeps the layout through the data module's session ([data ADR
  571](../../../../modules/data/docs/adr/571-repeat-with-data.md)); records given whole to
  `doc.dataCompose` are not kept by the composition itself, the module keeps the layout it ran.

A **preview** composes in a copy of the document and answers the report only: `ComposeSpec::preview`,
`DataComposeOptions.preview`, `paged data compose --preview` (no `-o`). Each placement names its
page by index too (`pageIndex`), since a preview's added pages have no id in the document. Nothing
is written and no layout is kept; the editor's Repeat section lists each copy's page and height
from it before a run.

**Pictures.** A copy's picture placeholders are filled as Data Merge fills them: a member of the
template that a hyperlink to `IMG_<field>` starts from (InDesign's mark, `template::
image_placeholders`), or one the caller names (`ComposeSpec::image_fields`, frame id → field;
`--image-field FRAME=FIELD`, `imageFields`), is linked to its record's reference (`PlaceImage`,
fitted by `fit`, default `Proportionally`), a relative reference resolved against `image_base`
(`--image-base`, `imageBase`; on a host run, by default beside the first source's file). A copy's
members are the template's, in its order, so the template's placeholder names its copies'. An
empty reference leaves the frame as designed; each placement lists the pictures it linked
(`images`). The fields and the fitting are kept with the layout, the base is the run's. An image
placeholder inside text (`<<@photo>>` in a story) is still left as it is.

The consequence "the layout is given on each run, not stored" no longer holds, and decision 2's
"Image placeholders are not filled yet" holds only for placeholders inside text. Tests:
`core::layouts::tests` (kept by group, saved, restored, omitted when empty),
`repeat_group.rs`'s `a_kept_layout_is_composed_again_by_apply_and_by_compose` (with a preview of
nine copies on two pages), `each_copys_picture_is_linked_from_its_record` (the link resolves beside
the source; an apply places the pictures again) and `data_compose.rs`'s
`a_preview_measures_the_copies_and_writes_nothing` and
`a_copys_picture_placeholder_is_linked_to_its_records_picture`.

## Amendment — 2026-12-14: a catalogue is the composition's second kind

PM-0023 D5 names the composition's kinds: a group repeated (this record) and a page repeated. The
page kind is data ADR 560's catalogue, until now written by the data module's TypeScript; it is
now written by the engine (D9) and reached the same way as the group kind.

- `paged_merge::catalogue(model, page, copies, preview)` makes the catalogue of a template page:
  the page labelled `{ catalogue: <page id> }`, the last run's copies (the pages carrying that
  label) removed, the page copied once per further instance, and each copy's template fields
  filled through `CanvasModel::lower_template_fields_in`, the template form's own lowering
  (engine ADR 1001) over the fields on that copy. One undo step; an error takes everything
  back; a preview writes in a copy. `copies_from_plan` reads a data engine's catalogue plan;
  a value the plan refused, or a column it does not know, is an error naming the first.
- `paged data compose --page P --query Q [--field FIELD=EXPR]… [--by COLUMN]…` and
  `DataComposeOptions { page, fields, by }` plan the catalogue on the host from the recipe's
  bound template fields (and those given, which join them) over the run's records
  (`plan_catalogue`), then write it. The catalogue is kept in the recipe beside the layouts
  (`DocumentPayload::catalogue`: the bound fields and each page's last run; the label reader
  restores it), so `paged data apply`, `candidate` and `publish` make every kept catalogue
  again as their last step (`catalogues` in the report; a failure fails the run and is
  `data.layout.failed` with the item `page:<id>`), and `paged data compose` with no group and no
  page makes every kept layout and catalogue.
- `doc.dataCompose({ page, plan })` writes a plan a plug-in's data engine made on the document's
  model, with no host: how the editor's catalogue runs (data ADR 560 amendment).

Tests: `paged-script` `data_catalogue.rs` (a plan written onto copies of the template page, the
second run replacing the first's copies; a refused value and a value longer than the field
allows writing no page), `paged-cli` `catalogue.rs` (eight copies from the lighting fixture's
products, the kept catalogue made again by an apply of the next data with nine, and previewed by
a compose with no page), `core::layouts::tests` (the catalogue read in the shape the editor's
session part saved it and written back) and `paged-preflight`'s data rules.

## Amendment (2026-12-16): a picture may stand in text

A `<<@field>>` written in a text was left as it was by a repeated group and by a design a record
is dropped on, and printed as the picture's file name by a merge. It is now the record's picture,
an inline graphic frame standing where the placeholder stood (`paged_merge::inline_picture`, the
one rule of the three):

- **The type says the size.** The frame is a square as high as the placeholder's type, the picture
  fitted in it (`fit`, default `Proportionally`): a designer sizes the picture by sizing
  `<<@field>>`. No option is needed.
- **A frame standing in the text is a placeholder too**, when InDesign's `IMG_<field>` hyperlink
  starts from it or the caller names it (`imageFields`): it keeps the size and the place it was
  drawn at.
- **An empty reference** puts no picture in the text; a frame the designer drew stays as drawn in
  a repeated group. Remove Blank Lines counts an empty picture as an empty field.
- The measure pass fills the pictures too, so a copy's height includes them.

A picture in text can be placed by name like one on the page: `PlaceImage` and
`ReplaceImageBytes` reach a frame standing in a story, as `RelinkImage` did
([ADR 1313](1313-an-anchored-picture-has-an-embedded-lane.md)), and such a frame has a fitting
(`AnchoredFrame::frame_fitting`, IDML's `<FrameFittingOption>`, read, drawn and written; without
one, the picture fills its box as before). A dropped design's report names the frame it made for
each picture (`dataApply` with `variableSpans`, a span's `picture`), and the binding's picture is
placed in it by the image writer.

A copy of a text takes the graphic frames standing in it along, each under an id of its own
(`<story>_an<k>`): a repeated group, a merged page, a duplicated or pasted item. A text that holds
a text frame, a table or a footnote is still refused by name, as those carry stories of their own.

A merge's own estimate of an overset text does not count the pictures; the layout's answer, which
the report also uses, does.

Tests: `paged-merge` `inline_pictures.rs`, `paged-mutate` `duplicate_nodes.rs`
(`a_picture_in_the_text_is_copied_with_it`), `data-lower`'s merge tests, `paged-canvas`
`anchored_picture_crop.rs` (`a_fitted_anchored_picture_keeps_its_proportions`), `idml-export`
`minted_inline_objects.rs` (`an_inline_pictures_fit_comes_back`).

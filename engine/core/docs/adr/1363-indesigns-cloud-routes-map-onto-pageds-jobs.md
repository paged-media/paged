# ADR 1363 — InDesign's cloud routes map onto paged's jobs

- **Status:** Accepted 2026-12-08.
- **Scope:** the new crate `crates/paged-compat-ids-cloud` (`schema`, `map`, `status`, `service`),
  mounted by `paged jobs serve --ids-cloud`; `paged-compat-ids-dom` (`pdf_preset_options`: a
  preset's PDF options from the DOM's one preset table). Phase 6, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md). The custom script
  routes are [ADR 1364](1364-custom-scripts-are-bundles-run-by-the-adapters-runners.md).

## Context

Adobe documents REST routes for InDesign's server-side work as part of Firefly Services: a
rendition of a document, a data merge, the merge's tags, a document's information, link remapping,
custom scripts, each an asynchronous job whose inputs and outputs are presigned storage URLs, its
status polled. Clients written against those routes should reach paged by changing a base URL and a
credential. PM-0022 says the routes are an adapter: it maps shapes, names and errors onto paged's
job API ([ADR 1360](1360-pageds-job-api-runs-the-command-lines-functions-asynchronously.md)); the
work is the job API's.

**The source.** The routes were read from Adobe's published API reference,
<https://developer.adobe.com/firefly-services/docs/indesign-apis/api/>, which renders the OpenAPI
description of the public repository the site is built from, `AdobeDocs/ffs-indesign-API`
(`static/indesignapi.json`, read at the repository's head commit `8a7eb9b7b5`; the file last changed
2026-12-01), with the guides beside it
(<https://developer.adobe.com/firefly-services/docs/indesign-apis/guides/>, among them
`working-with-custom-scripts-api/` and `writing-scripts-for-custom-scripts-api/`). **Checked on
2026-12-08**: the pages answered, and the description's routes are the ones below. Nothing of
Adobe's text or examples is in this repository: the shapes are written from the description in this
crate's own words, and the tests use fixtures of their own.

## Decision

1. **The routes** (all under the server's base URL; paged's own API key, never Adobe's identity
   service):

   | Route | paged |
   |---|---|
   | `POST /v3/create-rendition` | an `export` job: PDF with the preset's PDF options, or PNG/JPEG pages |
   | `POST /v3/merge-data`, `POST /v4/merge-data` | a `dataMerge` job |
   | `POST /v3/merge-data-tags` | an `info` job: the record template's fields |
   | `POST /v3/document-info` | an `info` job: pages by spread, links, fonts |
   | `POST /v3/remap-links` | a `relink` job; the document saved under its name |
   | `GET /v3/status/{id}?size&page` | the job's status as the documented events |
   | `POST /v3/convert-indesign-to-idml`, `POST /v3/convert-pdf-to-indesign` | refused (`unsupported_option`): paged reads IDML, and the conversion of InDesign's own format happens once, in InDesign, with `paged ids converter` |
   | `GET /ids-cloud/unsupported` | paged's own: the refused options, counted by route and field |

2. **The request shapes** are typed (`schema`): every field the description gives, so a request
   reads whole, and `deny_unknown_fields`, so a field it does not give is a 400 rather than a
   silent no-op. The description's limits hold: a request body of at most 1 MB (413
   `payload_too_large`), at most 1000 assets and outputs together, an output's `storageType` one of
   `Azure`, `Dropbox`, `AWS`. `remap-links` requires its `x-aem-token` header, which paged never
   uses or passes on.
3. **Every field is one of three** (the table in `docs/automation/jobs.md` lists each):
   **mapped** onto the job's parameters (`pageRange` → `pages`, `pdfPreset` → the preset's PDF
   options, `includeHyperlinks` and `useDocumentBleeds` over them, `resolution` → `dpi`,
   `recordRange` → the merge's records, `createSeparateFiles` → one PDF a page,
   `outputFileBaseString` and `outputFolderPath` → the output names, `generalSettings.fonts` → the
   open's font folders and missing-font rule, `generalSettings.links.replaceLinks` → relinks by
   URI); **paged's behaviour**, where paged always does one thing (a PDF has no thumbnails; the
   raster is anti-aliased) and the matching value is accepted; **not
   applicable** to the requested output, as the description itself says (a PDF's `resolution`). A
   documented default paged follows is applied (`createTaggedPDF` true, `includeBookmarks`
   false, a raster at 72 dpi, JPEG quality `medium`).
4. **A value paged cannot honour is refused, never dropped**: 400 with `error_code`
   `unsupported_option` and a message naming each field and why (`params.jobOptionsFile: the
   cloud routes read no .joboptions file yet: name a pdfPreset`). Each refusal is counted by route
   and field (`GET /ids-cloud/unsupported`, and the server's log), so an operator sees what clients
   ask for that paged does not do. A raster option the build's `RenderOptions` does not have is
   refused by the same rule; JPEG, gray, spreads, the bleed and a transparent background, which
   Phase 4 delivers (engine ADR 1356), are found in `RenderOptions` and mapped.
5. **Documents.** An `.idml` target is opened as it is. An `.indd` or `.indt` target is read from
   the IDML `paged ids converter` wrote beside it, sent as an asset too (`<name>.indd.idml`, else
   `<stem>.idml`), as the scripting adapter's `app.open` reads one (engine ADR 1332); without it
   the request is refused naming the converter. A document written back under an InDesign name
   (`application/x-indesign`, a remapped `.indd`) holds paged's own document (PM-0022 §3).
6. **Presets.** `pdfPreset` names a preset as the description does (without brackets);
   `paged_compat_ids_dom::pdf_preset_options` reads its settings from the scripting adapter's one
   preset table (engine ADR 1359), the same options `exportFile` through the preset exports with,
   every setting explicit over the profile of the preset's PDF/X level, so a request's own field
   (`createTaggedPDF` false, say) wins over the preset's. A preset the table gains reaches the
   routes with no change here; a setting paged cannot honour is refused by name.
7. **Accepted.** A job answers 202 with `{jobId, statusUrl}`, the `link` header naming the status
   URL and `retry-after: 1`. A full queue answers 429 with `retry-after: 10`.
8. **Status** (`GET /v3/status/{id}`): `not_started` (queued), `running` (its phase as `message`),
   `succeeded`, `failed` (failed or cancelled), and `partial_success`: the operation succeeded and
   an upload failed after its work was done. `outputs` list each file with the client's own URL
   when an output names it, else paged's signed URL, `size` at a time from `page` 0 with `paging`
   links. `data` is the route's report in its documented names: a rendition's `outputs` (`input`,
   `renditions` with `pageIndex` and `path`); document info's `numPages`, `numSpreads`, `pageInfo`,
   `linkInfo` (`link_missing`, `link_out_of_date`, `link_embedded`), `fontInfo`; the merge tags'
   `tags` (`name`, `type`, `pageItemIds` when asked).
9. **Errors** answer the documented shape `{"message", "error_code"}`. The description names the
   field, not its values, so the codes are paged's, in the description's style:
   `invalid_request`, `unsupported_option`, `unauthorized`, `payload_too_large`, `not_found`,
   `method_not_allowed`, `too_many_requests`, `conflict`; a job's errors in its status
   `forbidden_url`, `asset_transfer_failed`, `timeout`, `output_not_found`, `file_not_found`,
   `missing_fonts`, `script_error`, `cancelled`, `internal_error`, each with the `source` it concerns
   and that output's `url`.

## Consequences

- Clients of the routes reach paged with a base URL and paged's key; what paged does differently is
  answered, named and counted rather than silently ignored.
- The tests (`paged-compat-ids-cloud/tests/it`) hold the fixtures' round trip, each route's mapping,
  the error shapes, the refusals and their count, and every route end to end against a local
  presigned-URL stub; `paged-cli`'s `jobs_surfaces` holds one rendition byte-identical over the
  cloud route, the job API, SOAP and `paged export`.
- Not mapped yet, and refused by name until they are: page-item and story information in
  `document-info`, QR code tags, copyfitting and rules files of the advanced merge, zipped merge
  outputs, `.joboptions` files. The conversion routes stay refused by decision.

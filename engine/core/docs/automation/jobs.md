# Jobs and the cloud routes

paged runs long work as **jobs**: a client submits an operation with its inputs and where its outputs
go, polls its status, and fetches the outputs from storage or from paged. The job API is paged's own
([ADR 1360](../adr/1360-pageds-job-api-runs-the-command-lines-functions-asynchronously.md)); it
fetches and uploads under the one fetch policy
([ADR 1361](../adr/1361-the-one-fetch-policy-lives-in-the-job-api.md)), keeps its jobs in a store with
retention and limits, asks for API keys and signs its output URLs
([ADR 1362](../adr/1362-a-job-store-with-retention-limits-keys-and-signed-urls.md)). Beside it, the
same server can answer the REST routes of InDesign's cloud APIs, mapped onto those jobs
([ADR 1363](../adr/1363-indesigns-cloud-routes-map-onto-pageds-jobs.md), custom scripts
[ADR 1364](../adr/1364-custom-scripts-are-bundles-run-by-the-adapters-runners.md)). Progress:
[status.md](status.md) (Phase 6 of PM-0022).

## Run it

```bash
paged jobs serve                                        # http://127.0.0.1:8090, keys off (loopback only)
paged jobs serve --fonts ./fonts --instances 4 --job-timeout 600
paged jobs serve --allow-origin https://bucket.example.com --allow-origin 'https://*.blob.example.net'
paged jobs serve --bind 0.0.0.0 --api-key-file keys.txt --public-url https://jobs.example.com
paged jobs serve --ids-cloud                            # also the InDesign cloud routes at /v3 and /v4
```

- **Instances.** One a CPU by default (`--instances N`): N jobs run at once, each in a supervised
  child process (`--isolation thread` for development), restarted after a crash or a time limit.
  Each starts warm (its fonts indexed, its engine run once) with `--spares` (1) children ready
  behind it, so a restart costs the next job no start-up (engine ADR 1365).
- **Store.** `--store DIR` (default `paged-jobs` in the temporary folder), made the server's own
  (mode 0700; a link, or a folder another user made, is refused). An ended job and its
  outputs are kept `--retention` hours (24); at most `--max-jobs` jobs (1000; the one that ended first
  makes room), `--max-queued` waiting (256; one more is 429) with
  `--max-queued-bytes` between them (1 GiB, inline inputs included; one more is 429), `--max-input-bytes` of inputs a job
  (1 GiB). Records live in memory: a restart forgets them and removes their folders. An output is
  a plain file the job wrote below its `out/`; a link there is not served.
- **Links.** A job's documents read their links below the mounts and `--link-folder`s only; a link
  elsewhere is missing (engine ADR 1366).
- **Fetching.** Nothing is fetched until `--allow-origin` lists an origin (exact, `https://*.domain`
  or `*`); never from a loopback, private or link-local address unless
  `--allow-private-addresses` (a local test server only). `--fetch-timeout` (120 s) bounds each
  exchange. `--mount VPATH=DIR` and `--mount-writable VPATH=DIR` expose server folders to `local`
  inputs and outputs.
- **Keys.** `--api-key-file` (one a line) or `$PAGED_API_KEYS` (comma-separated); sent as
  `Authorization: Bearer <key>` or `x-api-key`. Without keys the server refuses any address but
  loopback.
- **Signed URLs.** Outputs are served at URLs signed for `--url-ttl` seconds (3600), with a random
  key each start unless `--signing-key-file` (32 bytes or more) keeps them valid across restarts.
- **Admin endpoint.** `--admin-port` on loopback (`--admin-bind` for another address, which needs
  `--admin-key-file` or `$PAGED_ADMIN_KEY`).
- `--home`, `--spares` and the document options (`--fonts`, `--font-family`, `--link-folder`, …)
  are `paged serve`'s. The servers' security review is [security.md](security.md).

## A job

```json
{
  "operation": "export",
  "inputs": [
    {
      "path": "doc.idml",
      "url": "https://bucket.example.com/doc.idml?X-Sig=…"
    },
    { "path": "Links/photo.png", "local": "/in/photo.png" },
    { "path": "note.txt", "data": "aGVsbG8=" }
  ],
  "params": {
    "document": "doc.idml",
    "format": "pdf",
    "pdf": { "profile": "print-x1a" }
  },
  "outputs": [
    { "path": "doc.pdf", "url": "https://bucket.example.com/doc.pdf?X-Sig=…" }
  ],
  "meta": { "yours": "kept and answered" },
  "requestId": "catalogue-2026-12-13"
}
```

Each input names one source: `url` (fetched under the policy), `local` (a mounted folder) or `data`
(base64). Paths are relative paths of plain names; `out/` is the operation's. An output is a file the
operation wrote, sent to a presigned PUT `url` (with its length, no redirect) or a writable mount
(`local`); every output is also served at paged's signed URL.

`requestId` (optional, 1 to 200 printable ASCII characters) names the request: sent again with the
same spec, it answers the job the first made instead of starting another, so a retry after a lost
answer runs nothing twice; with another spec, it is refused (409 `request-id-reused`). The status
answers it with `requestDigest`, the SHA-256 of the spec without the id. Jobs are kept in memory:
the id is known while its job is (engine ADR 1360, amendment of 2026-12-13).

### Operations

| Operation     | Parameters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Writes                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `export`      | `document`, `format` (`pdf`, `idml`, `paged`, or an image format: `png`, `jpeg`, `webp`, `tiff`, `gif`, `bmp`, `tga`, `jxl`, `svg`), `to`, `pdf` (the export options: `profile`, `standard`, `tagged`, `bookmarks`, …), `pages` (`3`, `1-3, 5`), `separate` (a PDF a page), `dpi` and `render` (a raster's options: `spreads`, a spread an image named by its first page; `item`, one item alone; `quality`, `colorSpace`, `bleed`, `transparent`), `numbering` (`page`: `<stem>-<page>`; `sequence`: `<stem>2`, …) | the file(s)                                                                                                                          |
| `dataMerge`   | the document's, `source` (CSV or tab-delimited), `options` (`records`, `recordsPerPage`, `arrange`, `rowSpacing`, `columnSpacing`, `removeBlankLines`, `fit`, …), and the write parameters (`format` default `paged`)                                                                                                                                                                                                                                                                                               | the merged document                                                                                                                  |
| `dataPublish` | the document's, `options` (`paged data publish`'s: `sources` (files of the job), `record` or `key`, `evaluationDate`, `locale`, `allowOrigins`, `proof` (a candidate's JSON of the job) or `approved` (the pages the document was signed off for; sources, locale and date not given are the signed document's)), and the write parameters (`format` default `paged`)                                                                                                                                               | released: the published document and `<to>.manifest.json` after it; withheld: none, and `publish.reasons` says why (engine ADR 1386) |
| `relink`      | the document's, with `relink`: `[{"link"                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | "uri", "to"}]`; the write parameters (by default the document's own format and name)                                                 | the relinked document |
| `info`        | the document's, `pages` (default on), `links`, `fonts`, `preflight` (`true` or options), `fields` (the record template's merge fields)                                                                                                                                                                                                                                                                                                                                                                              | — (the result)                                                                                                                       |
| `package`     | the document's, `options` (`paged package`'s), `to` (default `package`)                                                                                                                                                                                                                                                                                                                                                                                                                                             | the package folder                                                                                                                   |
| `script`      | `script` (a file of the job), `runner` (`paged` by default; `ids-extendscript`, `ids-uxp`, `ids-capability` with the InDesign adapter), `args`, `options`; the document's, optional                                                                                                                                                                                                                                                                                                                                 | what the script writes below `/out`                                                                                                  |

The document's parameters: `document`, `open` (`fontFolders`, `linkFolders` of the job,
`missingFonts`: `fallback` or `fail`, `pdf`: how a PDF opens, `mode`, `maxPages`, `comments`) and `relink`. A parameter an operation does not take fails the
job (`invalid-params`); an option the build does not have, `unsupported`.

### Status

```json
{
  "id": "…",
  "operation": "export",
  "state": "running",
  "progress": { "phase": "fetch", "done": 1, "total": 3 },
  "submittedAt": "…",
  "startedAt": "…",
  "finishedAt": null,
  "result": {},
  "error": null,
  "warnings": [],
  "outputs": [
    {
      "path": "doc.pdf",
      "size": 51234,
      "sha256": "…",
      "url": "…signed…",
      "sentTo": "https://bucket.example.com"
    }
  ]
}
```

`state` is `queued`, `running` (`phase`: `fetch`, `run`, `upload`), `succeeded`, `failed` or
`cancelled`. An error is `{code, message, path}`; a failed upload after others went through is the
error, the rest are `warnings`.

### Routes

| Route                                                 | Answer                                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `POST /jobs`                                          | 202 and the status (`Location: /jobs/{id}`); 400, 409 (`request-id-reused`), 429 (`queue-full`, `store-full`), 503 |
| `GET /jobs`                                           | `{"jobs": [...]}`, newest first, without results                                                                   |
| `GET /jobs/{id}`                                      | the status, its outputs' URLs signed now                                                                           |
| `GET /jobs/{id}/outputs`                              | `{"outputs": [...]}`                                                                                               |
| `GET /jobs/{id}/outputs/{path}?expires=…&signature=…` | the file (no key: the signature is the credential); 403 `url-expired`, `bad-signature`                             |
| `POST /jobs/{id}/cancel`, `DELETE /jobs/{id}`         | the status; 409 `ended`                                                                                            |
| `GET /healthz`                                        | `"ok"` (no key)                                                                                                    |

Errors answer `{"error": {"code", "message", "path"}}`.

### Error codes

| Code                                   | Meaning                                                             |
| -------------------------------------- | ------------------------------------------------------------------- |
| `invalid-spec`                         | the job does not read: a path, a source, an output                  |
| `unknown-operation`                    | no such operation                                                   |
| `invalid-params`                       | a parameter the operation does not take, or a wrong value           |
| `unsupported`                          | an option this build does not have                                  |
| `origin-not-allowed`                   | a URL's origin (or a redirect's) is not listed                      |
| `address-refused`                      | plain http to a host but loopback, or an address that is not public |
| `too-large`                            | an input past `--max-input-bytes`, or a fetch past its cap          |
| `timed-out`                            | a fetch or an operation past its time                               |
| `transfer-failed`                      | a fetch or an upload was answered with an error                     |
| `no-client`                            | the build has no network client                                     |
| `not-found`, `link-not-found`          | a file, a mount, a link                                             |
| `missing-fonts`                        | `missingFonts: fail` and a face is missing                          |
| `output-missing`                       | an output names a file the operation did not write                  |
| `script-error`, `script-failure`       | a script threw, or answered failure                                 |
| `denied`                               | a `local` output outside a writable mount                           |
| `queue-full`, `store-full`, `stopping` | the server cannot take the job now                                  |
| `busy`                                 | the server holds as many request bodies as it may (503)             |
| `request-id-reused`                    | the `requestId` made another request's job                          |
| `unauthenticated`, `unauthorized`      | no key, an unknown key                                              |
| `url-expired`, `bad-signature`         | a signed URL refused                                                |
| `internal`, `io`, `unavailable`        | paged's own failure                                                 |

## The command line

```bash
paged jobs submit job.json --wait                     # print "<id> succeeded export"
paged jobs submit job.json --out results/             # wait, then download the outputs
paged jobs status <id> [--json]
paged jobs result <id> --out results/
paged jobs cancel <id>
paged jobs list [--json]
```

An input `{"path": "doc.idml", "file": "local/doc.idml"}` in a job file is read from the client's disk
(relative to the job file) and sent inline. `--server` (or `$PAGED_JOBS_URL`, default
`http://127.0.0.1:8090`) names the server, `$PAGED_API_KEY` the key.

## The cloud routes (`--ids-cloud`)

The routes of InDesign's cloud APIs as Adobe documents them (the source and the date it was checked
are in [ADR 1363](../adr/1363-indesigns-cloud-routes-map-onto-pageds-jobs.md)), on the same server,
with paged's API key as the bearer token or `x-api-key`. Each request is a job of paged's;
`GET /v3/status/{id}` answers it in the documented events.

| Route                                                                                                                                             | paged                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `POST /v3/create-rendition`                                                                                                                       | `export`                                                       |
| `POST /v3/merge-data`, `POST /v4/merge-data`                                                                                                      | `dataMerge`                                                    |
| `POST /v3/merge-data-tags`                                                                                                                        | `info` (fields)                                                |
| `POST /v3/document-info`                                                                                                                          | `info`                                                         |
| `POST /v3/remap-links`                                                                                                                            | `relink` (the `x-aem-token` header is required and never used) |
| `GET /v3/status/{id}?size&page`                                                                                                                   | the job's status                                               |
| `POST`/`GET /v3/scripts`, `GET`/`DELETE /v3/scripts/{name}`, `PUT /v3/scripts/{name}/app-version`, `GET /v3/app-versions`, `POST /v3/{id}/{name}` | custom scripts (ADR 1364)                                      |
| `POST /v3/convert-indesign-to-idml`, `POST /v3/convert-pdf-to-indesign`                                                                           | refused: convert once in InDesign with `paged ids converter`   |
| `GET /ids-cloud/unsupported`                                                                                                                      | the refused options, counted                                   |

Every route: `assets[].source.url` is fetched to `assets[].destination` (default: the URL's file
name); `outputs[]` upload the output folder's `source` to `destination.url` (`storageType` `Azure`,
`Dropbox` or `AWS`); at most 1000 of them together; a body of at most 1 MB. A target `.indd` or
`.indt` is read from the IDML `paged ids converter` wrote, sent beside it (`<name>.indd.idml` or
`<stem>.idml`), and refused without it. `generalSettings`: `fonts.fontsDirectories` → `open.fontFolders`,
`fonts.missingFontStrategy` → `open.missingFonts`, `links.replaceLinks` (the target document's,
by `currentURI`) → `relink`; `linkID` is refused (paged names a link by its frame);
`assetCache` is accepted (paged keeps no input between jobs); `appLogs` only for a custom script.

**Mapped / paged's behaviour / not applicable / refused** — each field a request may set:

| `create-rendition` field                                                                                                 | PDF                                                                               | PNG / JPEG                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `targetDocuments`                                                                                                        | one document                                                                      | one document                                                   |
| `outputMediaType`                                                                                                        | `application/pdf`                                                                 | `image/png`, `image/jpeg`                                      |
| `pageRange`                                                                                                              | `pages`                                                                           | `pages`                                                        |
| `pdfPreset`                                                                                                              | the preset's PDF options, as `exportFile` through it takes them (engine ADR 1359) | not applicable                                                 |
| `createTaggedPDF`                                                                                                        | `pdf.tagged` (default true)                                                       | not applicable                                                 |
| `includeBookmarks`                                                                                                       | `pdf.bookmarks` (default false)                                                   | not applicable                                                 |
| `createSeparateFiles`                                                                                                    | `separate`                                                                        | not applicable (a file a page)                                 |
| `outputFileBaseString`, `outputFolderPath`                                                                               | the output's name                                                                 | the outputs' names (`<base>.png`, `<base>2.png`, …)            |
| `resolution`                                                                                                             | not applicable                                                                    | `dpi` (default 72)                                             |
| `quality`                                                                                                                | not applicable                                                                    | JPEG quality (`low` 30, `medium` 60, `high` 80, `maximum` 100) |
| `colorSpace`                                                                                                             | not applicable                                                                    | `rgb`, `gray`; `cmyk` refused                                  |
| `exportingSpread`                                                                                                        | `false` (paged's behaviour: a PDF has its pages)                                  | `render.spreads`: a spread an image                            |
| `useDocumentBleeds`                                                                                                      | `true`: the document's bleed; `false`: the preset's (else none)                   | `render.bleed`                                                 |
| `transparentBackground`                                                                                                  | not applicable                                                                    | `render.transparent` (PNG)                                     |
| `includeHyperlinks`                                                                                                      | `pdf.hyperlinks`, over the preset's                                               | not applicable                                                 |
| `simulateOverprint`, `optimizeForFastWebView`, `embedPageThumbnails`, `exportNonprintingObjects`, `exportGuidesAndGrids` | `false` (paged's behaviour)                                                       | `simulateOverprint` false                                      |
| `includeInteractiveElements`, `exportWhichLayers`                                                                        | `do_not_include`, `export_visible_printable_layers` (paged's behaviour)           | not applicable                                                 |
| `antiAlias`, `embedColorProfile`, `renderingStyle`                                                                       | not applicable                                                                    | `true`, `false`, `baseline_encoding` (paged's behaviour)       |
| `jobOptionsFile`, `colorSettingsFile`                                                                                    | refused                                                                           | not applicable                                                 |

| `merge-data` field                                                                         | paged                                                                                                                                                   |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `targetDocument`, `dataSource`                                                             | the template and the source (files of the assets)                                                                                                       |
| `outputMediaType`                                                                          | `application/x-indesign` (default; paged's document under the `.indd` name), `application/pdf`, `image/png`, `image/jpeg`                               |
| `recordRange`                                                                              | `options.records` (`all` the default)                                                                                                                   |
| `allowMultipleRecordsPerPage`                                                              | `options.recordsPerPage: multiple`                                                                                                                      |
| `multipleRecordLayoutOptions`                                                              | `arrangeBy` → `arrange`; `rowSpacing`, `columnSpacing` (points) → the spacings; the four margins refused (paged lays records out in the page's margins) |
| `imagePlacementOptions`                                                                    | `fittingOption`: `proportional` (default), `fill_proportional`, `fit_content_to_frame`; the others refused; `centerImage` and `linkImages` false        |
| `removeBlankLines`                                                                         | `options.removeBlankLines`                                                                                                                              |
| `exportSettings`                                                                           | `pdfPreset` as a rendition's; `quality` for JPEG; `jobOptionsFile` refused; `linkImages` false                                                          |
| `outputFileBaseString`, `outputFolderPath`                                                 | the output's name; `/v3` writes into `range1/` as the basic merge does                                                                                  |
| `convertUrlToHyperlink`                                                                    | false (paged's behaviour)                                                                                                                               |
| `hyphenationSettings`, `pagesPerDocument`                                                  | refused                                                                                                                                                 |
| `/v4` only: `rulesFile`, `recordsPerFile`, `outputCompressMediaType`, `outputCompressName` | refused (on `/v3` they are invalid)                                                                                                                     |
| `/v4` only: `copyfittingSettings`, `presignedUrlsInDataSource`                             | accepted disabled; enabled refused                                                                                                                      |

| Route             | Fields                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `merge-data-tags` | `targetDocument`; `filter` (`all`, `text`, `image`; `qr` refused); `includePageItemIdentifiers` → `pageItemIds`; `dataSource` refused (paged reads the tags from the document)                                            |
| `document-info`   | `targetDocument`; `pageInfo` (default on), `linkInfo`, `fontInfo` → `numPages`, `numSpreads`, `pageInfo`, `linkInfo`, `fontInfo`; `pageItemInfo`, `textStoryInfo` refused when enabled                                    |
| `remap-links`     | `targetDocument` (one; more refused); `dataSource[]`: `sourceURI` → the links with that URI, `destinationURI` a file of the assets (a remote asset URI refused); the document written under its name (an `.idml` as IDML) |

**Answers.** A job: 202 `{"jobId", "statusUrl"}`, `link: <statusUrl>`, `retry-after: 1`. A full
queue: 429, `retry-after: 10`. The status: `not_started`, `running` (its phase as `message`),
`succeeded`, `failed` (failed or cancelled), `partial_success` (the work done, an upload failed);
`outputs` (the client's URL when an output names it, else paged's signed URL; `size` a page from
`page` 0, with `paging`); `data` in the route's names; `errors` with `error_code`, `message`,
`source` and the output's `url`.

| Route error                                                                  | `error_code`                        |
| ---------------------------------------------------------------------------- | ----------------------------------- |
| a request that does not read, a missing or wrong field, an origin not listed | `invalid_request` (400)             |
| an option paged does not take                                                | `unsupported_option` (400), counted |
| no key, an unknown key                                                       | `unauthorized` (401)                |
| a body past 1 MB                                                             | `payload_too_large` (413)           |
| no such job, script or route                                                 | `not_found` (404)                   |
| a method the route does not take                                             | `method_not_allowed` (405)          |
| a script version not above the registered one                                | `conflict` (409)                    |
| the queue is full                                                            | `too_many_requests` (429)           |

| Job error (paged's code)                | `error_code` in the status |
| --------------------------------------- | -------------------------- |
| `origin-not-allowed`, `address-refused` | `forbidden_url`            |
| `transfer-failed`, `no-client`          | `asset_transfer_failed`    |
| `too-large`                             | `payload_too_large`        |
| `timed-out`                             | `timeout`                  |
| `output-missing`                        | `output_not_found`         |
| `not-found`                             | `file_not_found`           |
| `missing-fonts`                         | `missing_fonts`            |
| `script-error`, `script-failure`        | `script_error`             |
| `invalid-params`, `invalid-spec`        | `invalid_request`          |
| `unsupported`                           | `unsupported_option`       |
| cancelled                               | `cancelled`                |
| anything else                           | `internal_error`           |

### Custom scripts

`POST /v3/scripts` registers a ZIP (multipart field `file`, at most 5 MB) with a `manifest.json`:
`manifestVersion` `1.0.0`, a `name` (3–255 of `A-Z a-z 0-9 - _ . /`), a `version` `x.y.z`,
`host.app` `indesign` with an `appVersionStrategy`, and one `capability` entry point (default
`script.js`, ExtendScript). A run (`POST /v3/{id}/{name}` with `assets`, `params`, `outputs`) is a
`script` job: the script gets `app.scriptArgs.getValue("parameters")` (or `get`), the JSON of
`{assets: [{path}], params, jobID, workingFolder: "/"}`, and answers a JSON string
`{"status": "SUCCESS", "assetsToBeUploaded": [{"path"}], "dataURL": "data.json"}` (or
`"FAILURE"` with `errorCode`, `errorString`). The listed files become the job's outputs, the data
file the status's `data` and `dataURL`. A script pinned to an InDesign version other than paged's
object model's (`GET /v3/app-versions`) is refused.

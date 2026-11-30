# The resource policy — enforced

November 2026. Status: **enforced** since 2026-11-29. This note records how the switch works,
what was decided before it was flipped, what each directive admits and why, and the reports the
decision rests on.

## One source

The editor sends three content security policies, all enforced: the network wall
(`connect-src`, ADR 218), Trusted Types (ADR 273) and the resource policy, which bounds what
elements load (scripts, workers, styles, pictures, fonts, media, frames). The resource policy's
value and its mode live in one module, `apps/canvas/src/boot/network-policy.ts`:

- `RESOURCE_POLICY_ENFORCED` — the switch, `true`. `true` sends the policy as
  `Content-Security-Policy`; `false` would send it as `Content-Security-Policy-Report-Only`.
- `RESOURCE_POLICY_HEADER` — the header name the switch gives.
- `resourcePolicy({ connect, dev })` — the value, for a build's `connect-src`.
- `rewriteHeaders(headers, connect)` — the build's rewrite of `_headers`.

Everything that sends the policy reads these:

| Where                                             | How it follows                                                                                                                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/canvas/public/_headers` (committed)         | `scripts/trusted-types.test.mjs` fails unless the file carries `resourcePolicy()` once, under `RESOURCE_POLICY_HEADER`, and under no other header                                                         |
| the build's output `_headers`                     | `vite.config.ts` `writeBundle` writes the wall's line and the resource policy's line (header name and value) from the module, with the build's `connect-src`                                              |
| the dev and preview servers                       | `vite.config.ts` sends `resourcePolicy()` under `RESOURCE_POLICY_HEADER`: always when enforced; while report-only, only when `PAGED_CSP_REPORT_LOG` is set (a report-only violation logs a console error) |
| `scripts/trusted-types.test.mjs` (the line count) | two enforced lines while report-only, three when enforced, computed from the switch                                                                                                                       |

Switching is one decision, `RESOURCE_POLICY_ENFORCED`. The committed `_headers` line changes its
header name in the same commit (the file stays readable and reviewable as shipped; the test fails
until it matches), and a build's output follows the module either way.

A build that admits data origins (`PAGED_DATA_ORIGINS`, `PAGED_SERVER_URL`) writes them into the
resource policy's `connect-src` too. Enforced policies intersect, so a resource policy that kept
the floor would block the origins the wall admits.

## Pictures and media on another origin (decided 2026-11-29)

A picture or a medium a document names on another origin is **read through the network wall**: a
script fetch, which the enforced `connect-src` already bounds to the editor's origin, `blob:`,
`data:`, the module host and the data origins the build lists. The element gets local bytes, a
`blob:` URL. `img-src` and `media-src` admit the editor's origin, `blob:` and `data:` and nothing
else, so one reviewed list of remote origins, the wall's, holds for every way the editor reaches
the network. Listing origins in `img-src` and `media-src` as well was the alternative; it would
have been a second list to keep equal to the first, and an element's request is not a request a
bundle's consent can gate.

The reader is one function, `readThroughWall` (`platform/shared/helpers/src/through-the-wall.ts`):

- the editor's own origin, `blob:` and `data:` pass as they are;
- another origin's answer becomes a `blob:` URL, made in the window the caller names, which the
  caller releases when the element no longer shows it;
- a refusal is said, and by whom: the caller's own gate (a consent the user has not given), or
  the wall, which the browser reports as an enforced `connect-src` violation
  (`securitypolicyviolation`); either is told apart from an answer that did not come (offline,
  an HTTP error, a timeout, too many bytes, or a server that does not allow the read: CORS).

A script fetch needs the server's CORS; an element did not (under `credentialless` it loaded the
answer without it). A remote host that sends none is unreachable now, and says so. The fetch
carries no cookies.

| Call site                                                                                   | What it does now                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| paged.data's outlier scan (`data-bundle/src/panels/data-workflow.tsx`, `measureImageRatio`) | reads a bound picture on another origin only for an origin the user consented to (the gate `assets.ts` asks before it places one), decodes it from a `blob:` URL and frees it. One that cannot be had is a **missing** outlier with its cause: no consent, the wall, no answer. Data ADR 566, amendment 2026-11-29.                                                                                                                                  |
| paged.slide's show (`slide-bundle/src/show/media-player.ts`)                                | reads a linked medium through the wall into a `blob:` URL of the surface's own window (the presentation popup's, when it plays there), frees it when the slide is left and cancels a read in progress. One refused or unanswered is missing (`data-media-state="missing"`, `data-media-missing`), the poster stays. The bundle declares no `network` capability: its reach is the deployment's wall, as the element's was. Slide ADR 718, amendment. |
| the sample cover (`apps/canvas/src/samples/SampleCover.tsx`)                                | read through the wall like the catalog, the faces and the document it comes with; `img-src` no longer lists the module host, and a `VITE_SAMPLES_URL` or an embedder's `samplesUrl` on another host needs no entry beyond the wall's, which its catalog needs anyway. Editor ADR 1243, amendment 2.                                                                                                                                                  |

**Large media.** The show reads a linked medium's whole file before it plays. A `blob:` URL is
bytes already read, so the element cannot ask the remote host for the range it plays next, and
Media Source Extensions, which could stream, play only fragmented files of codecs named up front.
A presentation that links a long film waits for its bytes; one that
carries the medium (Insert ▸ Video…, or a deck whose media are embedded) plays from its part as
before.

**The engine never loads a URL.** Its pictures arrive as bytes: a bound asset is placed as a
`data:` URI the data asset pipeline fetched through the wall (core ADR 208, data ADR 563), links
resolve from the container, and no engine crate fetches. The video export plays only the media
the document carries; a linked medium shows its poster there, as it did.

## What each directive admits

The value is `resourcePolicy()`; a build's `connect-src` replaces the floor's, and the Vite dev
page adds `'unsafe-inline'` to `script-src` (its React refresh preamble is an inline script).

| Directive     | Admits                                                                                   | Who needs it                                                                                                                                                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default-src` | `'self'`                                                                                 | everything not named below                                                                                                                                                                                                                                                                  |
| `script-src`  | `'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:` and the module host                      | the entry modules (`index.html`, `embed.html`, `oauth-callback.js`), the engines' wasm (`'wasm-unsafe-eval'`), the scripting playground's `new Function` (`packages/shell/src/demo/runner.ts`, `session.ts`; Trusted Types approve its source), `blob:` glue, and the module host (ADR 220) |
| `worker-src`  | `'self' blob:`                                                                           | the render worker (`packages/client`), the plugin worker (`apps/canvas/src/plugin-worker.ts`), a bundle's kernel (`packages/shell/src/bundles/loader.ts`); the Trusted Types default policy admits own-origin, own `blob:` and module-host URLs only                                        |
| `style-src`   | `'self' 'unsafe-inline'`                                                                 | the entry page's `<style>`, the code editor's `<style>` (`packages/ui/src/code/CodeEditor.tsx`), style attributes, the web preview's inline `<style>`                                                                                                                                       |
| `img-src`     | `'self' blob: data:`                                                                     | document pictures, thumbnails and covers as bytes; another origin's picture is read through the wall (above)                                                                                                                                                                                |
| `font-src`    | `'self' blob: data:`                                                                     | the self-hosted IBM Plex and Newsreader faces; a document's faces registered from bytes (`FontFace` over bytes, the web preview's `data:` `@font-face`)                                                                                                                                     |
| `media-src`   | `'self' blob: data:`                                                                     | the show's media from bytes, the video export's `<video>` over bytes (`output/video/audio.ts`), the insert probe (`media.ts` `probeMedia`); a linked medium on another origin is read through the wall                                                                                      |
| `connect-src` | the wall (`connectSrc`): `'self' blob: data:`, the module host, the build's data origins | restated so `default-src` does not narrow it; enforced policies intersect, so the build writes the same list into both lines                                                                                                                                                                |
| `frame-src`   | `'self'`                                                                                 | `embed.html` in the embedding demo (`apps/canvas/src/demos/iframe.ts`); the web preview's `srcdoc` frame (below)                                                                                                                                                                            |
| `object-src`  | `'none'`                                                                                 | no `<object>` or `<embed>` in the sources                                                                                                                                                                                                                                                   |
| `base-uri`    | `'self'`                                                                                 | no `<base>` in the sources                                                                                                                                                                                                                                                                  |
| `form-action` | `'self'`                                                                                 | the editor's forms carry no `action`; a submission that is not prevented goes to the page itself                                                                                                                                                                                            |
| `report-uri`  | `/api/csp-report`                                                                        | the Pages Function in a deployment; the dev and preview servers' own route, which appends to `PAGED_CSP_REPORT_LOG`                                                                                                                                                                         |

**Two documents inherit the policy.** The web preview's `srcdoc` frame (`sandbox=""`) carries
its own, stricter policy (`web-model` `PREVIEW_CSP`: inline style, `data:` pictures, faces and
media, nothing else) beside the page's it inherits; everything `PREVIEW_CSP` admits the page's
policy admits too, so the inherited one refuses nothing in it. A `srcdoc` frame is no fetched
navigation, so `frame-src` is not asked about it. The presentation window is an `about:blank`
popup (`packages/shell/src/registries/presentation.ts`) that inherits the page's policy; what the
show draws there is a canvas, `blob:` thumbnails, `blob:` media made in that window
(`media-player.ts` takes the popup's own `URL` and `Blob`) and inline styles.

## The reports

Collected as ADR 273 collected Trusted Types': the editor's Playwright projects as CI runs them
(`chromium`, `journeys`, `integration`, lean, six shards of two workers against the production
build under `vite preview`), dispatched with the `csp_report` input of
`.github/workflows/editor-tests.yml`. The preview server then sends the resource policy (while it
is report-only it is sent only then) and appends every report the browser posts to
`PAGED_CSP_REPORT_LOG`; each shard counts its log in the job summary and uploads it as
`csp-reports-<shard>` (`scripts/csp-reports.mjs`). The Trusted Types policy's reports land in
the same log; the wall's line names no report route, so a fetch it refuses is reported by the
resource policy's restated `connect-src`.

| Run (2026-11-29)                                                    | Tests                             | Reports, by disposition and directive                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| main before this change, report-only (`editor / tests` 46271932366) | 1,834 passed, 30 skipped          | 4: `enforce require-trusted-types-for` 3 (the Trusted Types spec's own probes: `innerHTML`, a string timer, a foreign worker URL); `report connect-src` 1 (`network-consent.spec.ts`'s probe of the wall, `https://example.com/d03-probe`)                                          |
| this change, report-only (46271804731)                              | 1,836 passed, 1 flaky, 30 skipped | 6: the same 3 and 1; `report img-src` 1 (`resource-policy.spec.ts` AC-RP-1's own probe, `https://elsewhere.example/picture.png`); `report connect-src` 1 (the linked-medium journey's link to `https://far.example/talk.mp4`, fetched by `readThroughWall` and refused by the wall) |
| this change, enforced (46275599921)                                 | 1,837 passed, 30 skipped          | 6: the same six, each now `enforce`: `require-trusted-types-for` 3, `connect-src` 2 (the wall's probe, the journey's refused link), `img-src` 1 (AC-RP-1's probe, refused)                                                                                                          |

Every report comes from a test's own probe; no picture, medium, face, style, script, worker or
frame the editor loads was reported or, enforced, refused, in the page, in the web preview's `srcdoc` frame (the web
specs and AC-RP-2 drive it) or in the audience window (the `slide-presenter` journey opens it).
The flaky test is `page-lenses.spec.ts` (a camera compared after the lens's way back), which
passed on its retry and loads nothing the policy bounds. The linked-medium
journey is the browser's evidence for the reader: in Chromium, under the real wall, a link to an
origin no build lists comes back refused by the wall, and one on the module host (answered by
the test, with CORS) plays from a `blob:` URL.

With the policy enforced, a fetch the wall refuses is now also reported (by the restated
`connect-src`), so a deployment's `/api/csp-report` sees the wall's refusals as well as the
resource policy's.

## Still open

- **The deployed site's reports were not read.** Its report route (`functions/api/csp-report.ts`)
  writes one line per report to the Pages project's live log and keeps nothing, so only a live
  tail shows them; the test suites are the record, as they were for ADR 273.
- **The Vite dev page under enforcement ran only in part.** The dev server sends the three
  policies enforced (checked locally: the headers, and the dev page's own scripts, the Vite
  client and the React refresh preamble, run in headless Chromium without a violation), but the
  editor did not boot in that run, which had no engine wasm; CI's suite runs the production
  build. A violation in development now fails where the page loads it, as Trusted Types' do.
- **A remote host needs CORS.** A picture or medium on a listed origin whose server sends no
  `Access-Control-Allow-Origin` was shown by an element before and is unreachable now (the data
  asset pipeline already required it, and the sample cover asked for it with `crossOrigin`).
- **Linked media stream no longer.** The show reads a linked medium's whole file first (above);
  streaming one through the wall would need a Service Worker that answers range requests from
  fetched bytes.
- **The video export leaves linked media out**, as before: it reads only the media the document
  carries.

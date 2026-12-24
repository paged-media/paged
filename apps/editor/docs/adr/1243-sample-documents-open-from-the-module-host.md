# ADR 1243 — Sample documents open from the module host

- **Status:** Accepted 2026-11-17; amended 2026-11-20 and 2026-11-29 (a cover is read through the network wall).
- **Scope:** `apps/canvas/src/samples/catalog.ts` (the catalog, its parser, `openSample`),
  `samples/SampleLink.tsx` (the `?sample=<id>` link), `panels/empty-canvas.tsx` (the Sample
  documents list), `app/mount.tsx` (mounting the link), `locales/de.json`;
  `test/unit/samples-catalog.test.ts`; `.github/workflows/editor-samples-publish.yml`. Rests on
  the module host of
  [ADR 220](220-wasm-modules-are-hosted.md) and on the one open path of the shell (`openDocumentFile`).

## Context

A visitor who opens the editor for the first time sees an empty canvas. The demo, the website
and the product films need finished publications instead: long documents with threaded
stories, styles, masters and pictures, which show what the editor is for in the first second.
Such documents are large (tens of megabytes with their pictures) and some are licensed for
showing, not for redistribution in source form. A `.paged` names the faces it is set in but does
not carry them; the host registers them.

## Decision

1. **The catalog lives on the module host, not in the repository.** `catalog.json` (version 1)
   lists each sample: id, title, summary, page count, size, a cover picture, the `.paged` and the
   font files it is set in, and a credit line, all paths relative to the catalog. The build's
   `VITE_SAMPLES_URL` names another catalog; the default is
   `https://modules.paged.media/samples/catalog.json`, already inside the page's `connect-src`.
2. **Opening a sample is opening a document.** `openSample` fetches the sample's faces, registers
   each one (`registerFont(family, bytes, style)`, the upright face as `null` so a variable face
   answers every weight), then fetches the document and hands it to the shell's
   `openDocumentFile`, the same path a dropped file takes. A face that does not arrive stops the
   open before the document loads: a sample set in a fallback face would misrepresent it.
3. **Two ways in.** The empty canvas lists the samples under "Sample documents" with their covers
   and page counts. A link with `?sample=<id>` opens that sample as soon as the editor is up, so
   the website and the films land on the document.
4. **Offered where a catalog is expected:** the demo build (play.paged.media), or any build given
   `VITE_SAMPLES_URL`. No other build asks the module host for it: the editor's network wall
   admits no request it was not asked for. An unreachable or malformed catalog is no samples,
   not an error; the empty canvas stays as it was.

5. **Published like the films** ([ADR 224](224-films-are-recorded-by-the-editor.md)): the files travel as
   the assets of a draft release and `editor / samples-publish` puts them under `samples/` on the
   host. Every name but the catalog's carries its content hash and is never overwritten; the
   catalog goes last, so it names only files already there, and is cached for minutes.

## Consequences

The samples change without an editor release. What a sample may show is decided where it is
published, on the module host. The editor never ships a sample's bytes, and the repository holds
no third-party document or font.

## Alternatives considered

- **Bundle the samples with the build.** Every deployment would carry tens of megabytes most
  visitors never open, and every new sample would be a release.
- **Embed the faces in the `.paged`.** The format does not carry faces; the host registers them,
  and the catalog is where a host learns which.

## Amendment 1 (2026-11-20): the samples say whose they are

The samples are other publishers' publications, shown for illustration. The empty canvas now
names each one's publisher under its title (the catalog's `credit`, which until now was carried
but never shown), and under the list one line of text says that the sample publications are used
for illustrative and demonstration purposes only, come from archive.org and remain their
publishers' property, and that their type is set in Google Fonts standing in for the publishers'
own (`src/samples/SampleNotice.tsx`, `test/unit/sample-notice.dom.test.tsx`).

The notice is text beside the pictures, never part of a cover, a still or a film frame; a page
that shows a sample (the website, the documentation, a film's disclosure) carries the same notice
in its own text. The editor names no sample: the words come with the catalog.

## Amendment 2 (2026-11-29): a cover is read through the network wall

The cover was an `<img>` of the catalog's host, which the resource policy had to list in its
`img-src` (the module host; a `VITE_SAMPLES_URL` or an embedder's `samplesUrl` on another host
was not). It is now read like the catalog, the faces and the document: a fetch through the
editor's network wall (`readThroughWall`, `@paged-media/helpers`), shown from a `blob:` URL that
is freed with the cover (`src/samples/SampleCover.tsx`). A catalog the wall admits has covers it
admits, and `img-src` names no other origin. A cover that cannot be had keeps its box, marked
`data-empty-sample-cover="missing"`. Tests: `test/unit/sample-cover.dom.test.tsx`.

## Amendment 3 (2026-12-24): opening a sample shows and reports

The faces and the document are downloaded before the load begins, and for those seconds nothing
showed; a failed download reached only the console. Now `src/samples/opening.ts` opens a sample
for the cover and the `?sample=` link alike: the empty canvas names the one on its way, one opens
at a time, and a failed download is a report with Retry. A link to a sample the catalog does not
list says so. An unreachable catalog is still no samples. Tests: `test/unit/sample-opening.test.ts`.

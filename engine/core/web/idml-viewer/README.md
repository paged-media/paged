# @paged-media/viewer

Standalone IDML viewer for the browser — camera, pages, input lanes and
events over the engine's WebGPU `ViewerSession`, which ships in this package
as `@paged-media/viewer/session`. Rendering is WebGPU-only (the session
rejects without `navigator.gpu`).

```ts
import {
  createViewer,
  createSessionFromBundledWasm,
} from "@paged-media/viewer";

const viewer = await createViewer({
  canvas: document.querySelector("canvas")!,
  session: createSessionFromBundledWasm, // wasm ships inside this package
});

viewer.on("pageChanged", ({ page }) => console.log("page", page + 1));
await viewer.load("/files/brochure.idml"); // URL | ArrayBuffer | Uint8Array | Blob
```

## Surface

- **Load** — `load(source)`, repeatable; failures throw a `ViewerError`
  with `code: "PARSE_ERROR" | "UNSUPPORTED" | "GPU_UNAVAILABLE" |
"ENGINE_FAILED"` and the engine's structured diagnostics attached. A load still pending when the
  viewer is disposed, or when a later `load` starts, settles without effect.
- **Camera** — `zoom`, `setZoom(z, { anchor })`, `zoomIn/zoomOut`,
  `fit("page" | "width")`, `minZoom/maxZoom`, `scroll`, `scrollTo`,
  `scrollBy`. Zooming about an anchor keeps the document point under it
  fixed.
- **Pages** — `pageCount`, `currentPage`, `goToPage(n)`,
  `layoutMode("single" | "continuous" | "spreads")`,
  `renderPageThumbnail(n, { width })` (RGBA8 readback).
- **Events** — `on("loaded" | "pageChanged" | "zoomChanged" |
"scrollChanged" | "error", cb)` → unsubscribe function. `loaded` carries
  `warnings`: what of the document the viewer does not draw as made, below.
- **Failures** — a lost GPU is asked for again; when the browser grants none
  the viewer emits `GPU_UNAVAILABLE` once and tries again with the next
  frame. `ENGINE_FAILED` is fatal: the engine stopped in the middle of a
  call, so the viewer emits it once, refuses every later call with it and
  draws no more. `dispose()` stays safe.
- **Input** — wheel and trackpad-pinch zoom-to-cursor, drag-pan (mouse,
  pen, one finger), two-finger pinch zoom on touch screens, double-click
  zoom, keyboard (`+`/`-`/`0`, arrows, PgUp/PgDn, Home/End); each lane
  disableable via `input: {...}`. While the pointer lanes are on, the
  canvas has `touch-action: none`.
- **Size** — the viewer follows the canvas's CSS size (`ResizeObserver`)
  and `window.devicePixelRatio` and presents again; `resize()` does the
  same on request. A `devicePixelRatio` option fixes the ratio. Size the
  canvas with CSS: its `width` and `height` attributes become the device
  pixels of the drawing surface. A canvas that has its size from the
  attributes gets it as an inline style when the first `load` binds it, and
  keeps it. A hidden canvas (`display: none`) is not drawn; the viewer fits
  and draws the page when it shows.
- **Teardown** — `dispose()` detaches all listeners and frees the wasm
  session, its GPU device and the pictures decoded for its document; a
  `renderPageThumbnail` after it rejects with `DISPOSED`.

Fonts: register faces before `load` with
`viewer.registerFont(family, style, bytes)` — same contract as
`paged render --font-family`. Text in a family that is not registered shows
in Inter, which the wasm carries, as `paged render` shows it.

Colour profiles: a document names the CMYK profile it was made for. Register
it before `load` with `viewer.registerColorProfile(name, bytes)`, under the
name the document gives it (`"Coated FOGRA39 (ISO 12647-2:2004)"`). Without
it CMYK colours are converted by formula, which is visibly off, and `load`
says so. No profile ships with the package: their issuers license them.

With the same faces and profiles the viewer lays every page out exactly as
`paged render` does. What it draws or shows otherwise it lists in `warnings`,
each with a `code`:

| Code                             | What                                                                                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effect_unsupported`             | Add Noise and colour-adjustment effects: the art shows without them                                                                                                         |
| `approximated`                   | layer blurs, the blend modes only Photoshop has, overprinting ink, transparency groups that blend with what lies under them                                                 |
| `idml.import.cmykProfileMissing` | the document's CMYK profile is not registered                                                                                                                               |
| `idml.import.fontSubstituted`    | a face is not registered                                                                                                                                                    |
| `idml.import.*`                  | a picture that is missing or does not decode, art drawn from its preview, a clipping path, a nested frame that was left out: the entries the editor's import report has too |
| `web_frames`                     | frames that hold HTML show the content last baked for them                                                                                                                  |
| `model_fallback`                 | a `.paged` whose native part does not read was opened from its IDML parts                                                                                                   |

Pages are drawn where the document places them, else in one column, one
page under the other. With `layoutMode: "spreads"` (a `createViewer` option
too) the pages of a spread sit side by side and the spreads make the
column: in a document with facing pages, page 1 alone on the right, then
left and right pages in pairs (`SessionPageRect.xPt` is negative for a
left-hand page).

## Embedding your own session

`createViewer` takes any object satisfying `ViewerSessionLike` (the
typed contract of the wasm session), so you can init the wasm yourself
— e.g. from a custom URL or a worker — and hand it in. Tests do exactly
this with a fake.

The wasm exports most session methods under their Rust names
(`register_font`, `page_layout`, …). `ViewerSessionApi` is the same surface
in camelCase and `adaptSession(session)` returns it for either naming;
`createViewer` accepts both. The snake_case members of `ViewerSessionLike`
are marked `@deprecated` for direct calls and stay for as long as the wasm
exports them.

The session itself is the `./session` entry: the wasm-bindgen module of
the engine's `paged-sdk` crate, with its wasm at
`@paged-media/viewer/session/paged_sdk_bg.wasm`. It replaces the
`@paged-media/sdk` package (same API):

```ts
import init, { ViewerSession } from "@paged-media/viewer/session";
import wasmUrl from "@paged-media/viewer/session/paged_sdk_bg.wasm?url";

await init({ module_or_path: wasmUrl });
const session = await ViewerSession.new();
```

The session is renderer-core only: it links none of the engine's editing,
canvas, scripting or introspection crates. The release workflow checks
that (`engine/core/scripts/viewer-subset-audit.mjs`) before it publishes.

## In the repository

`dist/` (`bun run build`) and `wasm/` are build outputs. `wasm/` comes from
the engine: `bash engine/core/scripts/build-wasm-packages.sh --workspace
session` (or `moon run core:wasm-pkg`). The committed version is
`0.<protocol>.0-dev`; a release tag `v0.<protocol>.<patch>` publishes the
package at the tag's version.

## License

AGPL-3.0-only OR LicenseRef-PMEL — see `LICENSE.md` and `LICENSE` in this
package. Versions published before the relicense (ADR PM-0001) remain
available under MPL-2.0 OR LicenseRef-PMEL.

The session wasm is built from Rust crates of other authors; their licences
and notices are in `THIRD-PARTY-NOTICES.md` in this package.

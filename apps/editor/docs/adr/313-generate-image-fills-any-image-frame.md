# ADR 313 — Generate Image fills any image frame, from the host

- **Status:** Accepted 2026-11-01. Amended 2026-12-18 (ADR 1248, Direct Layout 18.08): a preview first, then an explicit Replace or Place, at the destination fixed when the preview started; see "Amendment (2026-12-18): preview first, then Replace or Place". Amended again 2026-12-18 (ADR 1248, the brief's 08.04): the menu row is Image ▸ Generate ▸ Generate image…, see "Amendment (2026-12-18, second)".
- **Scope:** `apps/canvas/src/ml/generate-image.ts` (`generateImage`, `generateImageHandler`,
  `generationSize`), `ml/service.ts` (`MlService.generateImage`), `ml/scope.ts` (`mlServiceOf`),
  `panels/generate-image-panel.tsx` (panel `paged.generate-image`, Object ▸ Generate image…),
  `insert-commands.ts` (`paged.insert.generateImage`), `app/mount.tsx`, `cockpit-menus.ts`,
  `locales/de.json`. Work package WP8.3 of the image/draw plan. Rests on [ADR 290](290-the-ml-service.md)
  and extensions [ADR 1100](../../../../platform/extensions/docs/adr/1100-the-ml-doors.md).

## Context

The ML service (ADR 290) and the `ml.generate@1` door exist, and the image module uses them on its
own pixels. A document, a deck, a sheet or a publication has image frames too, and a bundle per
module would repeat the same prompt field, size rule and placement. A frame is a page item, so the
host can do it once.

## Decision

**One host feature, not one per module.** Generate Image works on the page's frames, whatever module
made the page:

- **One graphic frame selected** (empty, or already holding a picture): the picture replaces its
  content through `replaceImageBytes`, the lane File ▸ Place uses. One mutation, one undo step.
- **Anything else selected:** a new image frame is minted on the current page, centred, 60 % of the
  page's shorter side on its long side, and filled in the SAME batch (`insertFrame`, `bindCreated`,
  `replaceImageBytes` addressed as `$h:frame`). One undo step, and a refusal leaves no empty frame.

**The model is asked first and the document is touched last.** The picture's shape is the frame's
aspect (or the panel's choice), sized by the doors' rule: long side 1024, both sides multiples of 8
within 64 to 4096. Nothing changes until the model has answered, so a refusal, a cancel or an error
changes nothing and needs no rollback.

**The words of a refusal are the registry's.** The panel shows the rejection as it came: "ml.generate@1:
local image model not running (start paged-ml-host and configure a model in Settings ▸ Models)".

**Where it is.** The panel (`paged.generate-image`, Object ▸ Generate image…) holds the prompt, a
"leave out" field, the shape, Generate and Cancel (an `AbortSignal` to the job). The command
`paged.insert.generateImage` `{ prompt, aspect?, seed?, steps? }` is the same action for a script, a
test and the command palette; it is one of the insert commands, so it is blocked inside an edit
context like they are (leave the frame first).

**The licence gate is untouched.** This feature calls the doors; it bundles, downloads and installs
no model. Qwen-Image 2.1 stays user-installed through Settings ▸ Models (ADR 290).

## Consequences

- Every module's pages get Generate Image with no bundle change. A bundle that wants it inside its own
  content (the image module's Generate panel) keeps its own.
- The service reaches the command through the scope (`mlServiceOf`) when it runs, because the commands
  and the service are set up in different effects.
- Tests: `test/panels/generate-image-panel.dom.test.tsx` (the real engine, the SDK's `fakeMlProvider`,
  one mutation or one batch and one undo, the registry's refusal, the command), and an e2e in
  `tests/e2e/ml-models.spec.ts` through the menu row with a fake local host.
- Not done: a gallery of variations (the image module's Generate panel has one); reference images
  (`ml.edit@1`) for a mockup.

## Amendment (2026-12-18): preview first, then Replace or Place

Direct Layout 18.08 ([ADR 1248](1248-direct-layout-decisions.md)). The panel said "Fit the selected frame"
next to copy that promised a new frame. It also wrote the picture as soon as the model answered, into
whatever the selection was by then.

- **Before the prompt** the panel says where the picture goes: the selected frame with its name, size,
  whether it holds artwork, and its page; or a new frame on the current page. The Destination choice
  (the selected frame, or a new frame on its page) and the shape are shown next to it. "Match frame"
  shows the frame's ratio and appears only when there is a frame. A line says whether a local image
  model answers now (`MlService.canGenerate`).
- **Generate preview writes nothing.** The picture is shown in the panel. Replace picture puts it in
  the frame; Place in new frame puts it in a new frame on the destination's page. Either is one undo
  step. Discard drops it. A cancelled or refused run keeps the prompt and the rest of the request.
- **The destination is fixed when the preview starts.** If the selection moves on before the picture
  is placed, the panel names both destinations: the one the preview started with and the one selected
  now. Replace and Place stay off until the designer chooses one. Nothing changes until the designer
  chooses and places.
- `generate-image.ts` now works in three steps: `imageDestination`, `generationRequest` and
  `placeGeneratedImage`. `generateImage` (the command `paged.insert.generateImage`, a script) runs the
  three at once, so it still fills a frame or makes one in a single write.
- **Placement.** The brief puts the row under Insert ▸ Generate. The menu migration table sends it to
  Image ▸ Generate, and its Window row stays under Objects and images. Menu moves belong to the menu
  track.

**Tests.** `test/panels/generate-image-panel.dom.test.tsx`:
- "DL-18.08": a preview started on page 7, then page 8's frame selected before it finishes. There is
  no write before the choice and none after it. After Replace, there is one write, into page 8's frame
  only.
- the existing tests, which now click Replace or Place after the preview.

`tests/e2e/ml-models.spec.ts` was changed to click Place after the preview. It was not run in this
change.

## Amendment (2026-12-18, second): the row is Image ▸ Generate ▸ Generate image…

Amended 2026-12-18 (Direct Layout MN-5; the brief's 08.04 and chapter 33), see
[ADR 1248](1248-direct-layout-decisions.md). Object ▸ Generate image… moved to Image ▸ Generate ▸
Generate image…, the image module's row (`media.paged.image.command.generateImage`, its permanent
home Plugins ▸ Image). Outside the image that row opens this panel, which says which frame the
picture fills or that a new frame is made (the brief: "keep the frame destination explicit");
inside an entered image it makes candidates for that image, as before. The row names its old
address (`formerPaths`), so a profile or a search that knows `menu:Object/Generate image…` finds it.
An editor without the image module keeps the panel under Window ▸ Objects and images and in
search; no host row stands in a module's menu. The e2e opens it through Plugins ▸ Image.

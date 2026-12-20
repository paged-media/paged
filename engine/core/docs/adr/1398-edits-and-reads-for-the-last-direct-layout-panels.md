# ADR 1398 — Edits and reads for the last Direct Layout panels

- **Status:** Accepted 2026-12-18.
- **Scope:** `paged-model` (a guide's lock, the working colour settings a document keeps, an
  oval's and a polygon's fitting, a run's labels), `idml-import` and `idml-export` (the guide
  lock, an oval's and a polygon's `<FrameFittingOption>`), `paged-mutate` (per-target effect
  fields, the guide lock, the text stroke, fitting on ovals and polygons, a label on a text range,
  a text frame's story), `paged-wire` (the mutations, labelled text ranges in the query index),
  `paged-renderer` (an oval's and a polygon's named fit), `paged-canvas` (the translations, the
  reads, the comment's page, the colour settings on load), `paged-script` (the `paged.*`
  functions), `paged-introspect` (the catalog). Rides protocol 93.

## Context

The last Direct Layout panels and bars found the engine short in ten places. Effects (18.06)
could set a family's fields on the object only, so a shadow on the text could not be reset
without the stroke's and the fill's. Guides (18.09) had no lock. Comments (15.03) could not move a
frame to a page of another spread, and a thread on text said no page. Colour settings (19.04)
were lost by a `.paged` save. Swatches (19.10) could name a text stroke but not set one. The
Frame tools (09.29) could give a rectangle a fitting rule but not an oval or a polygon. A binding
on selected text (22.09) had no lasting target: a text range has no id, and a label could not be
written on one. Type on a path (09.43) refused a story that flows in a frame.

## Decision

1. **Effects per target.** Every InDesign effect field of the object (`frameDropShadowSize`, the
   nine families' fields) has a twin on each of the fill, the stroke and the content target,
   named by inserting the target (`frameFillDropShadowSize`, `frameStrokeDropShadowSize`,
   `frameContentDropShadowSize`). They are not property paths of their own: `set` resolves one to
   `setTargetEffectProperty { elementId, target, path, value }`, which writes the field through
   the object path's setter on that target's effect stack (`Operation::SetTargetEffectProperty`,
   inverse the target's stack snapshot); `get` reads the target; the catalog lists each with its
   object path's schema. The object's own fields and the document's global light are untouched.
2. **Guide lock.** A ruler guide keeps `locked` (IDML `Guide/@Locked`, read and written; the
   delete's inverse keeps it). `setGuideLocked { guideId, locked }`, and the path `locked` on a
   `guide:` address, set it in one undo step; `moveGuide` refuses a locked guide
   (`OperationError::GuideLocked`). `GuideSummary.locked` reads it.
3. **A frame onto another spread.** `moveFrameToPage { frameId, pageId, transform }` moves a page
   item onto a page of any spread, keeping its id, its story and the comments on that story: on
   the same spread its transform alone, else `MoveNode` to the page's spread and the transform in
   the page's coordinates, one batch. A master's page and a group member are refused.
4. **A thread's page.** A comment thread on text now reports `CommentSummary.page` and `at`: the
   page its first character is set on and the caret's place there, so a thread follows its words
   when their frame moves. A story with no line laid out reports its first frame's page, at the
   frame's top-left; overset text reports none.
5. **Colour settings in the document.** `ColorSettings.working` (`cmykProfile`, `rgbPolicy`,
   `intent`, `blackPointCompensation`) is in the designmap a `.paged` save writes: what
   `setColorSettings` last set, or what the file came with. A load takes it back when the host
   names no profile: the rendering intent, the RGB policy, black-point compensation and, once
   registered, the CMYK profile. While the document is open the settings stay beside the scene,
   since `setColorSettings` has no undo step and the scene changes only by what undo can take
   back. IDML keeps its own `<ColorSettings>` as before.
6. **Text stroke.** `characterStrokeColor` and `characterStrokeWeight` are paths of a text range
   and of paragraph and character styles: set, read, undone and reported per run like the fill
   (IDML `StrokeColor`, `StrokeWeight`). Neither the fill, the frame's paint nor the defaults
   change.
7. **Fitting on ovals and polygons.** `Oval` and `Polygon` gain `frame_fitting`; their
   `<FrameFittingOption>` is read and written; `frameFittingType`, `frameFittingReferencePoint`
   and `frameAutoFit` set them; `placeImage`'s `fit` applies to them; and the renderer places a
   picture without a transform of its own by the rule (`named_fit`), clipped to the oval's or
   the polygon's path. `fitFrame` fits at their reference point, and a resize of one set to
   auto-fit refits its picture in the same step, as a rectangle's does (ADR 1397).
8. **A lasting target for a text range.** `setPluginMetadata` takes a `storyRange` element: the
   `x-paged:` label is written on each character of the range (`CharacterRun::labels`, splitting
   runs at the range's ends; inverse the touched paragraphs). The label travels with its words
   through edits around them. The query index lists each labelled span (runs in a row carrying
   the same labels) as a `storyRange` node with those labels, so
   `storyRange[label.x-paged:oid*="…"]` finds the text at its current place, and
   `elementProperties` of a range reports the `pluginMetadata` its characters share.
9. **A framed story onto a path.** `attachTextToPath` accepts a story that flows in text frames:
   the story keeps its id, text, comments and labels and goes onto the path, and its frames take
   a new story of one empty paragraph in its first paragraph's style (`RestoreStory`, the
   internal `Operation::SetFrameStory` per frame, then `AttachTextToPath`; one batch, one undo
   step). A free story is attached as before.
10. **Doors.** The new mutations (`setTargetEffectProperty`, `setGuideLocked`, `moveFrameToPage`)
    reach the editor's typed commands, the plug-in SDK, `editor.*`, the CLI (`paged invoke`) and
    MCP like every wire mutation; `paged.setTargetEffect`, `paged.setGuideLocked` and
    `paged.moveFrameToPage` name them in scripts. The new paths ride `set` and `get` on every
    door.

## Consequences

- New mutations, paths and reply fields are additive; they ride protocol 93.
- The working colour settings are a `.paged` record; an IDML export writes the document's
  `<ColorSettings>` as imported.
- A labelled span is found by its label as long as one character of it is left; text typed at
  its end takes the run's labels as it takes its formatting.
- Not in this ADR: a page diff between two versions of a document (the Library's Compare and the
  variants' previews with differences, Direct Layout 15.08 and 18.10), and a `.paged` container
  part written inside the mutation batch (the Draw libraries). Each needs a second document or a
  part store beside the model on every door; their own change.

## Amendment (2026-12-19): the output intent is the document's

Colour settings (19.04) still had two holes. The output intent was a choice of each export, and
switching the soft proof off dropped its setup with it.

- **Output intent.** `WorkingColorSettings.outputIntent` names the document's output intent, kept
  by a `.paged` save beside the working settings. `setColorSettings` takes
  `outputIntentProfileName`: a registered profile sets it, an empty name clears it, and leaving
  it out keeps the one the document has, so a caller that sets the working space or the rendering
  intent cannot drop it. `doc.outputIntentProfile` reads and sets it; `documentMeta` reports
  `outputIntentProfileName` and `outputIntentActive` (its profile is registered).
- **Exports take it.** An export that names no output intent takes the document's, then the
  working CMYK space. When the document's profile is not registered no other is written in its
  place: the PDF has no output intent and the finding `output_intent_unavailable` says so, and
  PDF/X is refused with the profile's name.
- **The proof keeps its setup.** Proofing off (`setProofSetup` without a profile,
  `doc.proofProfile` null) keeps the condition, the intent and the paper white; on again is the
  same proof. `documentMeta.proofDeviceName` names the condition while proofing is off, and
  `doc.proofIntent` and `doc.proofSimulatePaperWhite` read it. Neither switching nor choosing a
  condition changes the working space or the output intent.
- **The file's own profiles** are reported whatever the working space is:
  `documentMeta.documentCmykProfileName` and `documentMeta.rgbProfileName`. The RGB profile
  cannot be set: the engine reads every RGB value as sRGB.

All additive, in protocol 93. Held by `the_documents_output_intent_outlives_the_preview`
(`crates/paged-canvas/tests/it/panel_gaps.rs`).

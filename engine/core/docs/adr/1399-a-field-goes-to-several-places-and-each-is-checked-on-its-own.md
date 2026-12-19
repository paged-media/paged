# ADR 1399 — A field goes to several places, and each is checked on its own

- **Status:** Accepted 2026-12-18.
- **Scope:** `paged-template` (an export permission, a field's further targets, approved
  overflow remedies, a picture's zoom bounds, their preflight), `paged-mutate`
  (`ApplyFieldRemedy`), `paged-wire` (the mutation), `paged-canvas` (the targets of
  `templateFields`, the value written to each, the zoom check, the export refusal),
  `paged-canvas-wasm` (the exports refused), `paged-script` (`paged.applyFieldRemedy`),
  `paged-introspect` (the catalog). Rides protocol 93 before its release; this ADR does not move
  `PROTOCOL_VERSION`.

## Context

A template's field was one item: a text frame, a picture frame, an item to show or hide. A card
prints the customer's name on the front and the back, in frames of different widths, and a
name that fits the wide frame may not fit the narrow one. The engine reported one `overset` per
field, so the form could not say where the name does not fit, and the only way out it offered
the customer was to shorten the name. The author could not say what the customer may do
instead: take a second line where the frame allows it.

The embedded editor withheld export through its own feature denials (editor ADR 1253). A
script, a plugin or the CLI that asked the engine for a PDF directly was not refused, because
`Permission` named edits and no output. And a picture field let a filler with `image.crop`
scale the picture to anything, so a customer could zoom a logo to a few pixels or crop a photo
past what prints well.

## Decision

1. **An export permission.** `Permission::DocumentExport` (`document.export`) is a
   document-wide permission. Every role holds it by default (a filler and a viewer included), so
   nothing that exported before is refused now; a host withholds it with a session override
   (`["document.export", "deny"]`). Without it a PDF export session and an SVG export are
   refused where the model starts them (`CanvasExportSession::begin`, `export_svg`), and the
   worker refuses `exportIdml`; each answers `exportPdfBegin`, `exportSvg` and `exportIdml` with
   the session's reason. Saving the document (`exportPaged`) and copying elements are not exports.
2. **Several targets.** `FieldDef.targets` lists further items, by IDML name, that take the
   field's value, each with an optional `place` (the author's word for where it is: Front,
   Back); `FieldDef.place` names the holder's place. Text, picture and visibility fields take
   targets. A target that holds no field of its own is the field's: it is a field item (its
   name and its policy are the author's), it is granted what the field grants, and
   `setTemplateFields` writes the value to the holder and to every target, in one undo step
   (a text field's runs and styles to every story, a picture to every frame, a visibility to
   every item). Preflight names a target that is missing, that is the holder, that holds a field
   of its own, or whose kind does not take the field's value.
3. **Fit per target.** A `templateFields` row gains `targets` (the holder first, then the
   further targets in the author's order) and `fits`. A text target reports its story, page,
   `overset`, the `lines` it is set on and the `maxLines` it may take (the remedy's, when one is
   in force, else the field's), and fits when it is not overset and takes no more lines than
   that. A picture target reports its zoom, its effective resolution, its frame, its transform
   and its pixel size, and fits when its zoom is within the field's bounds. A field fits when
   every target does; a field without targets fits when it is not overset. `overset` stays and
   is true when any target is.
4. **Approved remedies.** `Constraints.remedies` lists what the author approves for a text
   field that does not fit; the first kind is `{ kind: "lines", lines }`: the frame may grow to
   that many lines, the type and the value unchanged. `applyFieldRemedy { field, frameId,
   remedy? }` puts an approved remedy in force on one target (auto-sizing to the frame's height,
   recorded in the frame's `x-paged:template-remedy` label with the auto-sizing it replaced), or
   with no `remedy` takes it out of force and restores that auto-sizing. One undo step. It needs
   `text.edit` on the frame, so a filler may apply what the author approved there and nothing
   else: an unapproved remedy, a frame that is not the field's, the remedy already in force, or
   a removal with none in force is refused. A filler still may not set the frame's auto-sizing
   itself.
5. **Zoom bounds.** `Constraints.zoom { min, max }` (percent) bounds a picture field's zoom. 100 %
   is the scale at which the picture just covers its frame (fill proportionally). In a session
   bound by the template, a write of a picture frame's `imageContentTransform` whose zoom leaves
   the bounds is refused as `image.crop`, with the bounds in the reason. The author is not bound.
   Bounds do not grant cropping: a picture field grants its replacement alone, the author allows
   `image.crop` on the item, and the target's `canCrop` says whether this session may, so a form
   offers no crop that would be refused.
6. **Every door.** `applyFieldRemedy` is a wire mutation (its undo label "Make the field fit"),
   `paged.applyFieldRemedy(field, frameId, remedy?)` in a script, a `paged invoke` op on the CLI,
   an MCP tool through the catalog, a core command of the plugin SDK and `editor.mutate` in the
   embedding API; the surface parity matrix holds each of them to the wire.

## Consequences

- A filler's form says, for each place, whether the value fits, and offers only what the
  author approved. A name too wide for the back keeps every letter and its type size.
- `templateFields` grows by `targets` and `fits` on every row; a reader that only knows
  `overset` reads the same answer it did.
- Export is refused in the engine where a host withholds it, so a script or a plugin inside an
  embedded editor cannot route around the host's permission.
- A remedy is a frame's auto-sizing: a frame that grows past its page's edge is the author's
  to prevent by approving only the lines the design has room for.
- The zoom check reads the picture's pixel size: its embedded bytes, the render's decode, or
  a `data:` link probed directly, so a headless session (a script, the CLI) checks a customer's
  upload before any render. A picture placed by a fit and not moved since has no transform of
  its own; its transform and zoom are the ones that fit gives. A picture with no pixel size
  cannot be checked and is not refused.

## Alternatives considered

- **One field per frame, linked by name.** Two fields with the same value would need the form to
  keep them equal and would let a script set them apart; the template's own definition of "the
  same name in two places" would be lost.
- **Shrinking the type as the remedy.** Changes what the author designed; an author who wants it
  can approve it as a later remedy kind. Lines are the remedy the card studies ask for.
- **Refusing export in the editor only.** Left the engine's own doors (scripts, plugins, the
  CLI) open, which is what the host's permission exists to close.

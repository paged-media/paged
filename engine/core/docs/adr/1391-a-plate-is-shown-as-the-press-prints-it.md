# ADR 1391 — A plate is shown as the press prints it

- **Status:** Accepted 2026-12-17.
- **Scope:** `paged-model` (a CMYK spot's alternate), `paged-compose` (`ink_routing`: the Ink
  Manager's routing), `paged-gpu` (`plates`: the plate view, the ink at a point), `paged-renderer`
  (`separate_built_page_routed`, `render_list_region`), `paged-export-pdf` (`effective_spot` reads the routing), `paged-canvas`
  (`ViewSettings.plates`, `RequestSnapshot.plates`, `RequestInkAt`, the routed `inkCoverage`;
  protocol 92), `paged-canvas-wasm` (the `Plates` scene), `paged-host` (`RenderOptions.plates`,
  `plateMode`), `paged-script` (`paged.inkAt`), `paged-cli` (`paged read ink-at`,
  `paged render --plates`). Holds to [ADR 146](146-the-gpu-lane-is-held-to-the-cpu-lane.md) (one
  rendering model), [ADR 1357](1357-a-documents-setup-document-profiles-and-overprint-black.md)
  (`[Black]` overprint) and [ADR 1380](1380-a-cmyk-colour-keeps-its-inks-without-a-profile.md)
  (a CMYK colour keeps its inks without a profile).

## Context

The Separations panel read each page's ink coverage (the CPU rasterizer's ink planes) but could
not show a plate: the canvas draws through Vello on WebGPU, which keeps no ink planes, and the
panel said so. A prepress check needs to see one plate, or a chosen set, as the press prints it —
a cyan object gone from the magenta plate, an overprinting object leaving the plates it does not
carry, a spot converted to process on the process plates, two aliased inks on one plate — and to
read the inks at a point.

The CPU ink planes were built for a coverage number, not for a picture: they record, per pixel,
the highest tint any draw left in each plane (an object on top does not knock out the ink of the
one below), and they ignored the Ink Manager. A second picture made from them would disagree with
the composite where objects overlap.

## Decision

1. **A plate view is a display list.** `paged_gpu::plates::plate_list(list, view, bounds)` rewrites
   a page's display list into its plate view, the way editor ADR 287's view modes are rewrites at
   the lanes' door, so the GPU and the CPU lane draw the same commands. Per plate shown: an
   isolated Multiply group with the paper over `bounds`, every object repainted with that plate's
   tint as grey (`1 − tint`), in paint order:
   - a knockout object paints its tint on the plates it does not carry too (0 %: paper), so the
     object on top wins, as on press;
   - an overprinting object paints only the plates it carries (a process paint its non-zero
     channels, OPM 1; a spot its own plate) and leaves the others as they were;
   - `[Black]` overprints by the document's setting first (`overprint_black`, ADR 1357);
   - soft masks, clips, groups and opacity keep their structure; a picture is a mask of its own
     alpha over the plate's tint.
   In colour (`PlateViewMode::Color`, the default) each plate's grey is screened with the plate's
   ink — a process ink's naive colour, a spot's alternate — and the plates multiply onto each
   other, so cyan and magenta shown together read blue. `Gray` shows the greys alone.
2. **What has no inks is paper, hatched — never ink.** An RGB, Lab or gray solid, a gradient, a
   picture, a mesh and an effect raster carry no ink decomposition. On a plate they are paper, and
   a page-space hatch marks where they cover (a luminosity mask of the unmeasured content). The
   plate view never guesses inks for them: the RIP separates them against the output intent.
3. **The Ink Manager is one routing rule.** `paged_compose::InkRouting` holds the convert-to-process
   set and the aliases, and `destination(name)` answers where a spot prints: on the process plates
   (converted; its CMYK alternate at its tint), on another spot's plate (aliased; chains followed,
   a cycle stopped, a converted target is process), or its own. The PDF export
   (`effective_spot`), the plate view and the ink coverage read this one rule, so a chain `A → B →
   C` now prints on `C` in the PDF as on screen, and an alias to a converted ink prints on the
   process plates (before, the export took one hop). The `inkCoverage` collection is routed too:
   two reds aliased to one another are one plate in its plate list, as the Ink Manager promises.
   A spot swatch defined in CMYK with no CMYK alternate (the editor's swatch editor writes none) is
   its own alternate (`ColorEntry::effective_cmyk`): before, it carried no inks at all, so it had no
   plate and drew nothing without a profile.
4. **The view settings carry the plates.** `ViewSettings.plates: { plates, mode }` (`cyan`,
   `magenta`, `yellow`, `black` or a spot swatch's id) makes the screen draw the plate view; it
   wins over the view mode, since a plate shows overprint as printed. The wasm caches the scene as
   `SceneView::Plates(key)`, the key hashing the plates and the routing, so a changed Ink Manager
   setting redraws (`setInkSetting` answers every page when plates are shown). The CPU tile path
   (`render_screen_tile_png`) and a snapshot at screen width draw the same list.
5. **A plate exports as a raster.** `RequestSnapshot.plates` draws the plate view instead of the
   composite (the CPU rasterizer, over the page and the region asked); `paged render --plates
   cyan,magenta --plate-mode gray` and a script's `doc.render({ plates, plateMode })` reach it
   through `RenderOptions`. A plate is printed on paper: no item, no transparency.
6. **The ink at a point is read off the plate view.** `RequestInkAt { pageId, point }` answers
   `InkAt`: each plate the page uses after routing, its tint at one 144 dpi pixel of the grey plate
   view (knockout and overprint as printed), `totalPct` their sum, and `unmeasuredPct`, the share
   of the pixel that is content of decision 2. Above 0 the total is a floor, and the panel says so.
   Doors: `paged.inkAt(pageId, x, y)`, `paged read ink-at` and `host.document.inkAt` in the
   plug-in SDK; the Separations panel sends `requestInkAt` through the client's `send`.
7. **Coverage keeps its planes.** The `inkCoverage` numbers stay the CPU planes' (their histogram
   and `separatedPct` are what the panel's limit re-threshold reads); where objects overlap they
   count the highest tint, the plate view the printed one. The swatch ink limit stays exact
   palette arithmetic. No area-over-limit highlight is drawn: the Separations brief asks for the
   swatch flag and the page reading, which exist.

Protocol 92: `RequestInkAt` and `InkAt` are new message kinds; `ViewSettings.plates` and
`RequestSnapshot.plates` are additive.

## Consequences

- One rule for the Ink Manager: a setting changes the PDF, the screen, the coverage and the
  readout together.
- `the_plate_view_draws_alike_on_both_lanes` holds the plate view of a page with an overprint, a
  spot and RGB artwork (all plates in colour, one in grey, a converted spot) equal on Vello and
  vello_cpu where the machine has a GPU; the pixel tests of the plate view run on the CPU lane
  everywhere.
- A plate view costs a rewrite of the page's list per plate shown, and the screen rebuilds a page's
  scene when the plates or the routing change; the composite is untouched.
- A picture shows as paper under the hatch on every plate, even a CMYK one: the engine keeps no
  per-channel picture data on the screen path. A pixel of a CMYK image is unmeasured, as it is in
  the coverage.
- `ViewSettings` is no longer `Copy`; its holders clone it.

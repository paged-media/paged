# CLAUDE.md — modules/draw (paged.draw)

Orientation for Claude sessions in **`modules/draw`** of the monorepo
`paged-media/paged` (the `paged-media/plugin-draw` repository until 2026-10-18) — the
paged.draw vector module, a built-in (PM-0017; public; dual-licensed
AGPL-3.0-only OR PMEL, And The Next GmbH; license headers on every source file).

## What this is

The distillation repo for draw capability during the
incubate-then-extract window (the strategy paper is not in this repository). One package here, `draw-bundle` (manifest + `activate(host)`). The generic
geometry and tool machines moved to `platform/shared/vector-geometry` (pure
math) and `platform/shared/vector-tools` (host-agnostic state machines): draw,
image and the editor's `tools` package all import those, and the editor wraps
the machines in thin `GestureHandler` shims.

Since Image Trace (2026-08-04) there is ALSO a Rust half, in `crates/`
(members of `engine/core`'s Cargo workspace since PM-0017; this directory has
no `Cargo.toml`):
`draw-trace` (the tracer kernel over the `visioncortex` crate — colour
clustering, boundary walking, spline fitting), `draw-dxf` (DXF ↔ SVG over
the `dxf` crate and `paged-svg`'s walker, ADR 364) and `trace-js` (the
wasm-bindgen surface of both, plus `paged-svg::paint` for the recolor
action). The built artifact lands in
`packages/draw-bundle/wasm/`, which is BOTH the manifest-relative path
declared under `capabilities.wasm[]` and the path `src/trace-engine.ts`
imports — one copy, so the manifest/package drift that bit paged.image
cannot happen here. `scripts/build-wasm.sh` (`moon run draw:wasm`) builds
it; the artifact is BUILD OUTPUT, gitignored since the monorepo
(`packages/draw-bundle/wasm/trace_js*`), and CI builds it before the
specs that boot it.

`draw-bundle` is past "skeleton" — `activate(host)` contributes a full
toolset via `contributeTool` (the Add/Delete/Convert anchor editors in
the pen flyout, plus the Curvature/Shape-Builder pro tools; the Pencil is the host's, built on this repo's
`PencilMachine`, ADR 359), the (since deleted) Stroke + Fill schema panels, the
Appearance/Dash/Path-Ops/Select-Same/Live-Corners commands, the
Compound-Path pair (Make / Release), the RECIPES (pattern
fields, repeats, blends, objects on a path, live paint: see RECIPES below),
IMAGE TRACE v0,
GRAPHIC STYLES (a named, LINKED complete appearance — the library is a
document-resident `.paged` container part written through `host.parts`
and declared in `contributes.partTypes`; the link is a reference on the
element's own metadata envelope, a direct appearance edit marks the
element OVERRIDDEN without breaking the link, and a redefine overwrites
that override), SYMBOLS (the engine's, see LIVE SYMBOLS
below; a v0 document is migrated on open), TYPE ON
A PATH (the protocol-58 row — see the v58 seam note below; opacity masks are the
host's Transparency panel, PM-0017),
INTERCHANGE (ADR 364 — and read it before adding a reader: SVG in and out
is the ENGINE's `document.importSvg` / `exportSvg` and nothing else, the
module's own TS reader/writer is deleted; DXF goes in and out THROUGH
SVG with `crates/draw-dxf` in the draw wasm; `.ai` is paged.pdf's
`placeVectors`, `.eps` the engine's PostScript placed, exported as SVG
and re-imported; the `recolor` action rewrites colours in the SVG
SOURCE through `paged-svg::paint`), and the `vectorGraphic` EDIT CONTEXT
(double-click a path-bearing kind → anchor-editing tool-set focused,
stroke panel raised, Esc pops out). The bundle drives end-to-end through the real editor host:
the draw-plugin e2e (`editor` `apps/canvas/tests/e2e/draw-plugin.spec.ts`)
and a DTP journey (`tests/journey/plugins/draw.journey.spec.ts`) author a
path with the built-in Pen, then refine its anchors (add/delete/convert)
and stroke through the bundle. The three TS packages run under `bun test`
against the in-tree engine wasm (`@paged-media/canvas-wasm`, `workspace:*`)
and typecheck clean; the crates run under `cargo nextest`. `moon run
draw:test` runs both and prints the counts; the skipped specs are opt-in
lanes (the InDesign round-trip generator behind `PAGED_ROUNDTRIP_WRITE`,
the real SVG corpus, and fake-engine cases).

**RECIPES ARE THE ENGINE'S** (engine ADRs 1551 and 1552, draw ADRs 380 and
381). A pattern field, a repeat, a blend, objects on a path and a live paint
group are ordinary page items made from others, with a record in the
document and a link on each item. The engine makes, updates and releases
them (`makePattern`, `makeRepeat`, `makeBlend`, `putObjectsOnPath`,
`makeLivePaint`, `paintLivePaint`, `updateRecipe`, `updateRecipes`,
`releaseRecipe`): each is one undo step, the same from the editor, a script,
the CLI and an assistant, and a refusal is the engine's sentence. This
bundle holds what an editor adds:

- reading them: the `recipes` lookup (`commands/recipes.ts`), the object
  kinds (`object-model/recipe-kinds.ts`) and the `livePaint` lookup;
- WHEN to update: `commands/recipe-auto-update.ts` runs `updateRecipes`
  inside the edit that changed a source (engine ADR 1004's step amend);
- the panels, the bars, the tools' previews (the `outlines` lookup draws what
  an operation would make) and the selection after a command.

Never plan copies, faces or placements here. The same holds for envelopes and
the perspective grid (engine ADRs 1553 and 1554) and for cutting, joining and
building paths (engine ADR 1550, draw ADR 379).

**THE STRUCTURAL VERBS ARE NOT THIS BUNDLE'S.** Group / Ungroup /
Select parent group used to be `media.paged.draw.command.*`, which meant
a user without paged.draw loaded could not group — although `createGroup`
/ `dissolveGroup` have been wire ops the whole time. They are HOST
commands now (`paged.object.group` / `.ungroup` / `.selectParentGroup`
in `editor` `apps/canvas/src/commands/object/`, alongside the four
Arrange verbs the editor never had), and their conformance moved with
them to `apps/canvas/tests/e2e/object-commands.spec.ts`. Basic object
operations are what plugins BUILD ON, so exactly one implementation
ships and it is the host's. What stayed here is what draw's own features
compose: the wire shapes in `commands/group.ts` (Pattern's re-plan,
Symbols' instance grouping, Image Trace's contour grouping) and the pure
`parentGroupOf` walk in `commands/parentage.ts` (Appearance bake,
Symbols). Do not re-add a plugin-side Group command — `activate.spec.ts`
and `headless-conformance.spec.ts` both assert its absence.

**The planar arrangement has ONE seam, and it is no longer an escape
hatch.** `draw-bundle/src/handlers/planar-regions.ts` owns the
once-per-gesture-scope cache with its cold-start / face-cap point
queries, the raw↔page face mapping and the refusal reporter. The QUERY
itself now goes through the published `host.document.planarRegions`
facade — K-11 shipped in `0.2.28-canary.0`, so the raw `client.send`
and the two local wire types are gone (they are aliases of the
contract's `PlanarFace` / `PlanarRegionsResult`). Shape Builder and Live
Paint both ride it; a third region tool must too. ONE behaviour changed
with the repin and it is an improvement: `null` used to mean "the host
did not answer", which conflated an old engine with a dead send; the
facade answers an unservable door as a REFUSAL carrying the engine's
reason, so `null` now means only that the capability gate threw.

**NO WIRE SEAMS ARE LEFT.** The bundle builds against the in-tree
contract at the revision it is tested with, so it calls every door
directly and builds every op as a plain `Mutation` (since B3b; the list of
what was deleted and why is `docs/archive/migration/seams.md` at the repository
root). The op builders live with their commands: the C-15 batch handles
and the B-18 nesting pair in `commands/batch-handles.ts`, the C-29 type on a path in
`commands/text-on-path.ts`, the engine's refusal sentence for both in
`commands/refusal.ts`, and the Layers provider's two in
`binding-provider/layers-provider.ts`. `handlers/planar-regions.ts` reads
the arrangement through `host.document.planarRegions`.

**A LOCAL MIRROR CAN HIDE A REAL INCOMPATIBILITY — measured, not
theoretical.** A retired mirror of the ADR-023 provider types declared
`applyMutation(mutation: Mutation)` where the contract takes a
`MutationInput`. Under `strictFunctionTypes` a handler accepting only the
NARROWER union cannot satisfy the wider parameter, so that provider could
never actually have registered once the cast came off. The mirror was not
a cosmetically-drifted copy; it was a type this bundle could not have
used. That is the argument against writing the next one.

One honesty fact this row carries, and it may not be softened:

- **Type on a Path FLOWS AN EXISTING STORY.** No wire op mints a bare
  story (`insertTextFrame` mints one BOUND to its frame, and a flowed
  story is refused), so left to itself the attach resolves a FREE story — empty frame
  chain AND unclaimed by a path stamp, because a path-attached story
  reports an empty frame chain exactly like an unflowed one — and its
  refusal names the workflow that produces one (type into a frame,
  delete the FRAME). A "seed a story" command is deliberately NOT built.
  `PathEffect` is likewise not offered: only `RainbowPathEffect` renders.
  The tool (`shift+h`) previews before it writes (ADR 370, amendment of
  2026-12-19): a selected text frame names the story, a click previews it
  on a path, a second click, Enter or the bar's Attach writes.

**SHORTCUT REGISTERS — the note above is out of date and this is the
correction.** "`shift+z` is now the ONLY free shift key" was true until
the editor's `2e6f835` ("no more dead rail entries — wire six, stub
five, retire four", 2026-08-03) RETIRED three inert built-ins and freed
their keys: `shift+t` (the placeholder Type on a Path), `i` (a dead
Eyedropper) and `k` (a dead Measure). The current global picture:

- editor built-ins hold `v a u b t \ p n f m l c e r s o g h z` plus
  `shift+p` / `shift+g`, and `w` as the preview toggle;
- paged.image holds `shift+x y shift+y shift+l shift+w q shift+f shift+e`;
- paged.draw holds `= -` plus
  `shift+c/u/n/a/m/b/r/j/k/i/d/s/q/o/v/h`.
  So the free registers WERE exactly `shift+t`, `i`, `k` and `shift+z`.
  UPDATE 2026-10-04: `k` now belongs to the Live Paint Bucket, its
  canonical key; the host's working Eyedropper holds `i` and paged.image
  took `shift+t`, so Type on a Path (`shift+h`) stays where it is (draw's Eyedropper, `shift+d`, is the host's
  Object mode since 2026-11-02). Free now: `shift+o` only; paged.image
  has since taken `shift+z` for its raster type tool. UPDATE 2026-10-25:
  the host's Artboard tool (engine ADR 1011) took `shift+o`; no
  single-letter or shift register is free now.
  WP6.7's ten distortion tools (the Liquify flyout, Puppet Warp, the
  Perspective Grid / Selection pair) are KEYLESS for that reason: their
  Illustrator keys (`shift+r`, `shift+p`, `shift+v`) are all held.
  WP6.3's Envelope Mesh tool (draw ADR 367) is KEYLESS too, in the host's
  Free Transform flyout beside Puppet Warp.
  WP6.8's eight Symbolism tools (the Sprayer, Shifter, Scruncher, Sizer,
  Spinner, Stainer, Screener and the 9-Slice Guides tool, one `symbolism`
  flyout) are KEYLESS too: Illustrator's `shift+s` is draw's already.

**APPEARANCE RUNS ON THE ENGINE (WP6.3, ADR 367).** On a host with
`document.appearance@1` the appearance commands write the native
`frameAppearance` (engine ADR 1043) and there is no draw Appearance panel —
the host's lists every fill and stroke (editor ADR 312). Metadata stacks
(ADR 354), baked or not, and the graphic-style library move over on open
(`commands/appearance-migrate.ts`, one undo step). Envelope Distort is an
effect-stack entry (`warp`, or the engine's `envelope` mesh), made by the
Object ▸ Envelope distort rows and bent with the Envelope Mesh tool;
graphic styles carry the native layers, the object effects and the targets,
and import / export / merge as a library file. Specs of the metadata lane run
through `withoutNativeAppearance` (test/headless/host.ts); the unit rig
answers no native appearance.

**LIVE SYMBOLS (WP6.8, ADR 365) run on the engine's instance node**
(`document.symbols@1`, engine ADR 1039). The Symbolism tools change only
what an instance carries — `frameTransform`, `symbolInstanceTint`,
`frameOpacity` — and the Sprayer places / deletes instances; one drag is one
batch. Replace Symbol is the `symbolInstanceSymbol` path (so the
`symbolChoice` template field keeps its target id), Symbol Options is the
Symbols panel's options section (no dialog door) and a symbol's 9-slice
guides are `redefineSymbol { nineSlice }`. The 9-slice mapping is the
renderer's formula in `vector-geometry/src/nine-slice.ts`, held to Illustrator
by `test/oracle/nine-slice.spec.ts` (setSymbol9SliceGrid's rectangle is
read from the art's BOTTOM-LEFT, Y up — the probe's header). A v0 library
(the second container part) moves onto the engine's store once, on open
(`commands/symbols-migrate.ts`, one amended undo step), and keeps a
`migrated` map; the v0 lane itself is gone (built-ins always run on a host
with the flag).

**`.paged` CONTAINER PARTS: there are EIGHT** — graphic styles,
symbols (v0 documents only), live paint, pattern, repeat, blend
(`blend.json`), objects-on-path (`objects-on-path.json`) and the perspective
grids (`perspective-grid.json`, one grid per page: a VIEW setting written off
the undo stack, ADR 363 — the artwork on a plane carries its own link). The
engine writes all but the first two; their format is what it was.

**ONE UNDO STEP PER COMMAND.** A flow that still composes wire operations here
names what it creates with `bindCreated` and addresses it as `"$h:<handle>"`.
The bind comes right AFTER its creating child, and it is its own operation: a
handle inside a creating operation's `args` is ignored. A handle resolves in
every id position: an `ElementId.id`, a bare-string id, a
`createGroup.memberIds` entry, both ends of `pasteInto`.

THE APPEARANCE BAKE AND IMAGE TRACE ARE ONE BATCH (ADR 360). Their
records used to name the ids the batch minted inside JSON metadata, where
a `$h:` handle is never resolved, so each took two. The records name no
minted id now: a bake's layers carry `appearanceLayer.of` (the carrier)
and are found in its group (`bakedLayersOf`); a trace's regions carry
`tracedRegion.of` (the image). A record written before ADR 360 still
lists its ids and is still read.

COMPOUND-PATH RELEASE IS ONE BATCH FOR THE WHOLE SELECTION (`release
BatchForAll`): per element, contour 0 back onto the survivor and every
other contour inserted, named and painted by name. It was two batches PER
ELEMENT. Nothing is deleted, so no ordering rule binds; the two-per-
element lane is the fallback.

SYMBOLS RUN ON THE ENGINE (engine ADR 1039): each verb is one wire op,
one undo step (`commands/symbols-engine.ts`). The re-emitted v0 lane is
gone; its library and instances survive only as what a document made
before the engine kept symbols carries, and `symbols-migrate.ts` moves
them onto the engine on open with the place plan and finish batch of
`commands/symbols.ts`.

IMAGE TRACE is ONE batch since ADR 360 (the paragraph that used to say
two was stale), and so is RE-TRACE (WP6.6): the new regions are inserted,
the previous result's group dissolved and its regions deleted, then the
new ones finished and grouped, in that order. The old regions are found
by their `tracedRegion.of` marker, never by an id in the record. A LIVE
trace re-runs inside the edit that changes its image's link or bytes
(`commands/image-trace-live.ts`, over `runInStep`, the recipe auto-
update's step amend); `replaceImageBytes` leaves the `links` row
unchanged — measured — so the watch also fingerprints a live source's
bytes.

**"WHAT DID MY BATCH CREATE" HAS ONE SEAM: `commands/minted.ts`.** A
batch outcome carries ONE `createdId`, so a flow that inserted several
paths used to read `document.tree()` before and after its batch and diff
the two — 2–3 whole-document reads per command. The engine's raw
`mutationApplied` already lists every element a batch minted, in mint
order (`minted`); plugin-sdk's `host.document.mutate` dropped it before
0.2.38 (RFI K-15) and carries it on the outcome since.
`mutateMinting(host, mutation)` answers it off `outcome.minted` (the
headless host and the editor both carry it, 0 tree reads); the raw-reply
and tree-diff lanes it kept for older SDKs went in B3b. The write itself
always goes through `host.document.mutate`: `client.send({ kind: "mutate" })` would skip the
facade's gates, and the headless host does not fan a `send` reply out, so
no `onDidChange` listener would hear the write. What `minted` contains is
measured and pinned in `minted.spec.ts`: one entry per CREATING child in
batch order, a `createGroup` listed as a group, an element the same batch
deletes again STILL listed, `createSwatch` not listed, and `handle` named
on some batches and `null` on others — ORDER is the contract. A flow
never indexes the list by hand: `bindMinted(minting, batch)` reads the
batch it sent and answers handle → id, and refuses when the two disagree.

**THE `frameTransform` DOOR, and three things measured about it** (the
§16.3 lane rides it; protocol 60):

- it REPLACES an element's item transform, it does NOT compose with it.
  Writing the same rotation twice leaves the object at 30°, not 60° —
  which is what makes an idempotent Update and an EXACT (not inverse)
  Release possible at all;
- `elementGeometry.bounds` is the frame box in the element's OWN space
  and is NOT recomputed by a transform, nor — separately measured — by a
  `framePath` write. The transform comes back beside it, so page space is
  `transformBounds(bounds, itemTransform)`. Anything reading `bounds` as
  if it were page space is wrong on any transformed element;
- N writes in ONE batch is ONE undo step;
- it is SPREAD space, while the geometry reads are PAGE space on an
  engine with core's page-space fix (paged-media/core#70, which adds
  `pageOrigin`) and spread space on the ones before it. Convert through
  `src/page-origin.ts` — stored = translate(`pageOrigin ?? [0, 0]`) ∘
  `itemTransform`, right on both — and never write a geometry read's
  transform as it came. The same holds for `framePath` on a path
  `insertPath` just made: `insertPath` adds the page origin, `framePath`
  does not. `test/page-space/` runs every writer against a fake engine in
  both shapes; `test/headless/page-space.spec.ts` does it through the
  real one on InDesign's page placement (`PAGED_ENGINE_FROM` for a local
  build of the other).

**RFI C-23 IS NARROWER THAN "PAGE-KEYED" SUGGESTS, and two plausible
readings of it are FALSE.** Both were written into `objects-on-path.ts`
as fact and then deleted when they were measured:

- `getMetadata` is NOT page-keyed, and neither is `document.tree()`. An
  element moved off the page still answers its own link and is still
  listed in the tree. What goes silent is `elementGeometry` /
  `pathAnchors` — the GEOMETRY, which is exactly what a re-distribution
  needs. So an off-page element is never LOST, only unmeasurable, and a
  write BY ID still reaches it. (An earlier claim here that an off-page
  element "answers nothing, not even its metadata" came from a probe
  whose stamp had been refused for a NAMESPACE reason — the bundle was
  not loaded. Load the bundle before concluding anything about
  `setPluginMetadata`.)
- there is no simple "outside the rect" threshold. A 300 pt box hanging
  38 pt past the right edge AND 50 pt above the top still answers
  everything; the same box starting 500 pt across a 612 pt page does not.
  Where the engine draws that line is NOT modelled here and no guess
  about it is recorded — §16.3's artboard fit simply applies the stricter
  "fully inside" rule, so it never needs to know.

**The batch-ORDERING rules the engine enforces**, all measured
(`minted.spec.ts` pins each with its sentence) and all load-bearing for
any flow that builds, replaces and groups in ONE batch — the bundle runs
against whatever wasm the host booted, so the flows keep the order that
is right on EVERY engine:

- Inserts go FIRST. Up to core 0.71.7 a batch that DELETES and then
  INSERTS is refused — "position N out of range for parent Spread" —
  because the insert's z-position resolves against the spread length the
  batch STARTED with. 0.71.8 FIXED it (core `d98e439`: the slot is pulled
  back to the list's length); `minted.spec.ts` / `pattern.spec.ts` now
  pin that it applies and one undo restores it. (Insert-then-delete was
  always fine.)
- A group must be DISSOLVED BEFORE its members are deleted. On 0.64
  deleting first was refused ("group has an id-less member that cannot
  round-trip"); on 0.65–0.71.6 it APPLIED and its undo did not bring the
  group or its members back. 0.71.7 FIXED that (RFI C-84, core
  `ecad085`) the way InDesign behaves: a group goes with its LAST member,
  and one undo brings all of them back — so delete-then-dissolve is now
  REFUSED whole ("node not found: Group(…)"), the dissolve naming a group
  that is already gone. Either way: dissolve first.
- SEVERAL rebuilds in one batch: every insert, then every dissolve, then
  every delete, then every `createGroup`. That order is right on every
  engine. Rebuild by rebuild (dissolve, delete, group, …) was a trap on
  0.64 (it applied and the document was wrong); 0.65 gets it right and
  one undo restores it — the flows keep the grouped order anyway.

**FIXED in 0.65 — the defect every deleting flow used to inherit.**
On 0.64 deleting a page item that sat BELOW a group in z-order broke that
group (its member references were not moved down): a re-plan / update /
rebuild of a record that was not the TOPMOST group on its page was
refused ("a member already belongs to another group"), and a release /
un-bake APPLIED and damaged the groups above it. Core fixed it; the pins
in `minted.spec.ts`, `pattern.spec.ts` and `symbols.spec.ts` now assert
the fixed behaviour (a re-plan under another group is one batch and one
undo restores it).

**B-18 NESTING IS REAL, and since engine ADR 1010 so are CLIP GROUPS.**
`pasteInto { containerId, childId }` nests a top-level item — a group too;
a grouped item stands for its outermost group — inside a container
Rectangle / Oval / Polygon, where it renders CLIPPED by that container's
outline; `releaseFrom { childId }` pops it back. `createGroup { memberIds,
clip: true }` makes a clip group (the top-most member clips the rest and
paints nothing), Illustrator's clipping mask. Measured, and asserted in
`repeat.spec.ts` / `link-index.spec.ts`:

1. `document.tree()` lists a container's pasted-in children under it, and
   marks a clip group's row `clip: true` (an engine before ADR 1010 listed
   no pasted-in content: anything that nested had to keep its own index,
   and the link index still falls back to a read by id);
2. a frame holding pasted-in content is a LEAF with children — walk every
   node's children, and treat every page item but a group as a leaf
   (`isLeafNode` in `link-index.ts`);
3. `deleteFrame` REFUSES a nested child ("B-18: the item is pasted into
   a container — release it before removing") — release first;
4. deleting the CONTAINER removes its children with it (0.65+; a pasted-in
   group too). Delete the children first, the container last — right on
   every engine.

## Hard rules

- **Host-agnostic means host-agnostic.** `vector-geometry` depends only on `@paged-media/helpers`;
  `vector-tools` may import ONLY `vector-geometry` + _types_ from
  `@paged-media/plugin-api`. Never import `@paged-media/shell` /
  `@paged-media/client` / React here — that's the editor shim's job. If a
  machine seems to need host state, the missing piece is an event/option
  on the machine API or an RFI gap (the BREAKAGE_LOG was retired 2026-06-12, fully drained).
- **`@paged-media/plugin-api` is the only sanctioned contract import.**
  A need it can't meet goes to the internal gap register (not in this repository); the
  log is the API-v1 punch list — keep it current, mark entries RESOLVED
  with a pointer when host/core work lands.
- **A flow stays on the document it began in.** One bundle serves every
  open document (extensions ADR 1117), and `host`'s doors address the one
  on screen. A flow that writes, undoes or selects after an `await` takes
  `host = hostHere(host)` (`src/open-document.ts`) as its first statement;
  what it says or draws goes through `publishOnScreen` / `isOnScreen`; what
  is remembered is kept per document (`perDocument`, or keyed by
  `hostHere(host)`). `test/headless/open-documents.spec.ts` shows how to
  switch documents in the middle of a flow.
- **Machines stay pure + unit-tested.** Page-local pt in, snapshots/plans
  out; tolerances are passed in (the host converts px→pt at zoom). Every
  behavior change lands with a unit test (`packages/*/test/`).
- **Wire compatibility is the contract's type.** The machines' `*Wire`
  shapes (`vector-tools/src/path-edit-ops.ts`, `scissors.ts`) are the
  contract's `Mutation` variants, so a protocol break fails
  `bun run typecheck` at the lowering. Don't cast around it to make a
  build green.
- **`panels/*.panel.json` are design prototypes.** Not interpreted by any
  host; keep them honest against the catalog's binding ceiling (no
  invented conditionals).
- **One install:** `bun install` at the repository root; the contract and the
  shared packages come from the workspace (`workspace:*`).
- **The Rust half is the EXCEPTION, not the new normal.** `crates/` exists
  because Image Trace's kernel is computer vision, not path algebra, and
  `visioncortex` already is that kernel — and, since ADR 364, because DXF
  is format I/O over the `dxf` crate (`draw-dxf`, in the same wasm). Path math still belongs in
  `vector-geometry` — in particular the tracer does NOT decide winding: it
  reports contours, and `makeCompoundTable` (`mergeCompound` +
  `orientForNonZeroHoles`) re-winds holes by nesting depth, because the
  engine fills NON-ZERO. Winding is decided in TS, in
  `vector-geometry/src/compound.ts`, and nowhere else. There are TWO rules
  there, for two kinds of contour, and they are NOT interchangeable:
  nesting depth (even-odd in effect) for traced contours, which have no
  paint order; PAINT ORDER (`orientByPaintOrder` — the backmost path one
  way, every other path the other) for Make Compound Path, because that
  is what Illustrator does — measured, `test/oracle/compound-path.spec.ts`:
  it stays non-zero and paints a square nested three levels deep SOLID.
  An SVG's `fill-rule` is no longer re-wound here: the engine carries
  the rule on the element and its SVG import writes it (ADR 364).
- **`flo_curves` 0.3 (transitively, via visioncortex) is NOT the version
  the engine had to patch.** Core patches flo_curves 0.8 for a
  non-transitive comparator in `GraphPath::exterior_paths` that aborts
  under driftsort. visioncortex touches flo_curves only for
  `Coordinate`/`Coordinate2D` trait impls and `bezier::Curve::fit_from_points`
  — it never constructs a `GraphPath` — and 0.3.1 does not contain that
  comparator at all. Recorded in `engine/core/Cargo.toml`; re-check it
  if the dependency is ever bumped.

## Commands

```bash
bun install && bun run test && bun run typecheck
bun ../../platform/extensions/packages/plugin-sdk/bin/paged-plugin.mjs validate packages/draw-bundle/manifest.json

# The Rust half (the wasm is build output: run build-wasm.sh before specs that boot it)
moon run draw:test        # Rust (nextest + doctests) and the TS tests, from anywhere
# The crates are members of the engine's Cargo workspace (PM-0017): cargo runs
# in engine/core with `-p draw-trace -p draw-dxf -p trace-js`, as the Moon tasks do.
moon run draw:rust-fmt && moon run draw:rust-lint && moon run draw:rust-test
./scripts/build-wasm.sh   # → packages/draw-bundle/wasm/, enforces the size budget
```

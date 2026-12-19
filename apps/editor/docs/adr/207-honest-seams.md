# ADR 207 — Unbacked UI ships as a visible, inert seam

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `28dc764`.
- **Scope:** `packages/shell` (tool rail, menu bar, catalog leaves, cockpit kit),
  `packages/tools`, the panels under `apps/canvas/src`, and `scripts/seam-guard.mjs`

## Context

The built-in tool list is a transcription of the InDesign toolbox
(`packages/tools/src/built-in-tools.ts:20`), and the engine does not serve every entry. The
list says what it "used to be full of": a rail entry with neither a gesture nor a consumer,
"which accepts a click and then" silently does nothing. The comment calls that a bug,
because the user reads the dead control as a fault in their own input, and "strictly worse
than a visible stub" (`packages/tools/src/built-in-tools.ts:33-37`).

The opposite failure is recorded in the guard script. A capability lands in the engine,
nobody removes the seam, and the UI then tells the user that a shipped feature is missing.
Three such cases "were found by hand on 2026-08-22" (`scripts/seam-guard.mjs:12-23`).

## Decision

A control whose capability does not exist is rendered, disabled, and says so. It is neither
hidden nor left clickable. The guard script dates the rule to 2026-06-05
(`scripts/seam-guard.mjs:5-7`). Each surface has one form:

- **Tools.** `ToolStatus` is `"ready"` or `"planned"`; the type comment says there is
  "deliberately no third state". A planned tool is drawn dimmed in the rail, carries
  `data-tool-status="planned"`, and gets no activation command and no keybinding. Its
  `shortcut` is kept only as a reservation.
- **Catalog leaves.** `seam: true` renders the leaf disabled and neutral, with `placeholder`
  text in place of a value. The renderer sets the same flag when a binding provider answers
  `absent` for a property.
- **Menu items.** `disabled: true` on a menu contribution greys the item, shows a `soon`
  marker and never invokes. An item whose `when` predicate is false is greyed without the
  marker, so an unbuilt item and an inapplicable one stay distinguishable.
- **Product surfaces.** `ComingSoon` is the empty-state body for a stubbed surface.

`scripts/seam-guard.mjs` holds a list of seam strings, each with the wire operation it waits
on or a reason. It fails when a listed operation is recorded as `supported` in the measured
capability table, when a seam string in the source is not listed, and when a listed string
no longer occurs in the source. It runs in the `checks` CI job.

## Evidence

- `packages/shell/src/registries/tool.ts:58-78` — `ToolStatus` and the two-state rule
- `packages/tools/src/built-in-tools.ts:24-41` — every built-in tool is working or planned;
  `:109`, `:124`, `:133`, `:349`, `:421` are the five planned entries
- `packages/shell/src/chrome/ToolRail.tsx:52-57`, `:69-72` — the rail's treatment;
  `packages/shell/src/state/commands/registry-derived.ts:54-59` — no command, no keybinding
- `packages/shell/src/catalog/leaves.tsx:37-39`, `:91-96` — the `seam` prop;
  `packages/shell/src/catalog/render.tsx:110-125` — `absent` rendered as a seam
- `packages/shell/src/registries/menu.ts:60-63`, `packages/shell/src/chrome/MenuBar.tsx:228-234`,
  `apps/canvas/src/cockpit-menus.ts:31-41` — the menu seam, the two reasons to grey, the items
- `packages/shell/src/components/cockpit/kit.tsx:401-403` — `ComingSoon`
- `scripts/seam-guard.mjs:25-43`, `:57-100`, `:159-177` — the three failure cases, the list,
  the checks; `.github/workflows/tests.yml:163-167` — the CI step

## Alternatives considered

A clickable placeholder is the removed third state. Hiding the control is rejected for the
tool rail: the slot is kept "so the toolbox reads complete"
(`packages/shell/src/registries/tool.ts:66-68`). Checking seams against the engine's type
declarations is rejected in the guard's header: presence in the wire types means an operation
can be sent, not that it works (`scripts/seam-guard.mjs:37-43`).

## Consequences

A plugin's tool gets the same treatment as a built-in one. The reservation of a planned
tool's key is checked by a test over the live registries, not at registration
(`apps/canvas/tests/e2e/registry-invariants.spec.ts:95-111`); `ToolRegistry.register`
rejects only a duplicate id (`packages/shell/src/registries/tool.ts:158-163`).

The guard covers one form of seam. It finds seams by the word "awaiting" inside a quoted
string in non-comment lines of `apps/canvas/src` and `packages`
(`scripts/seam-guard.mjs:152-153`, `:172`). A planned tool, a `seam: true` leaf, a `disabled`
menu item or a `ComingSoon` card is not compared with the capability table unless its text
has that form.

The comparison is by operation name. Of the twelve names in the list, one
(`setConditionVisible`) has a row in `apps/canvas/tests/e2e/harness/capabilities.ts` at the
pinned commit. Three entries carry a reason instead of an operation and are not compared.

## Related

- [ADR 204](204-declarative-property-panels.md) — the catalog leaves that take `seam`
- [ADR 208](208-tools-are-data-plus-gesture-handler.md) — the tool contribution
- [ADR 215](215-measured-capability-table.md) — the table the guard reads
- [ADR 023](023-shared-panels-binding-providers.md) — `absent` from a binding provider
- [ADR 024](024-context-sensitivity-is-a-core-concept.md) — an item that does not apply here

## Amendment 2026-11-13

A whole workflow mode whose surfaces are mostly seams is not offered on the mode bar beside the
working ones (UX audit F-23): it declares `placeholder: true` (`ModeContribution`), stays
registered and reachable (a profile, `setMode`, a stored mode), and shows on the bar only while it
is the active mode. Review is such a mode. The rule for single controls is unchanged: they are
rendered, disabled, and say so
([ADR 1208](1208-docks-are-resizable-and-the-workspace-adapts.md)).

## Amendment 2026-12-17: production omits what the engine does not back

Decision DL-D6 of [ADR 1248](1248-direct-layout-decisions.md) narrows the rule for whole
surfaces. A feature without engine support is omitted in production, not shown as a
`ComingSoon` stub; a command that a suitable target would enable stays visible with its reason,
and the rule for single controls is unchanged. Two kinds of panel are now registered only in a
development build's page entry, or on a page that asks with `?debug=panels`:

- **Developer panels** (`devOnly`): the REPL, the two schema demos and the data suite's seams
  (`paged.data-source`, `paged.data-grid`). They were kept out of the Window menu alone (row E6
  of ADR 1248), so the command palette, `openPanel` and a restored layout still reached them.
- **Panels without an engine behind them** (the new `unbacked` flag on `PanelContribution`):
  the components stub (`paged.component-library`), the story status inspector
  (`paged.story-inspector`) and the export tagging concept (`paged.export-tagging`).
  Amended 2026-12-18: the story status inspector is backed now and ships in production: it
  shows the selected story's fit, chain, final frame, language and page growth from the
  engine (Direct Layout 17.12); see ADR 1248.

The gate is at registration (`apps/canvas/src/panels/development-panels.ts`, applied in
`createEditorInstance` before the profile): a panel that is not registered has no palette
command, `openPanel` ignores its id and the dock drops it from a restored layout. A mode's slots
and the panel rail lose the ids too, so the content mode's dock opens on Character and Paragraph
and no slot reads "This panel is unavailable". Development builds are the dev server and the
`--mode e2e` build (`DEVELOPMENT_PANELS`, `apps/canvas/src/build-flags.ts`); an embedded editor
never registers them. The panels stay in `BUILT_IN_PANELS`, where the DOM tests mount them.

The model registry no longer ships its test fixture. The sigmoid matte model
(`paged.fixture.matte`, "Test fixture: sigmoid matte" in Settings ▸ Models) moved from
`apps/canvas/src/ml/models.json` and `public/ml/fixtures` into `apps/canvas/test/fixtures/ml`,
with its generator (`test/unit/ml`). The unit and DOM tests add it to the shipped registry
(`TEST_REGISTRY`); a test build adds the entries a test puts on the page before it loads
(`withTestModels`, `__pagedTestModels`), which is how `tests/e2e/ml-models.spec.ts` installs it,
answering its file requests itself.

Evidence: `apps/canvas/test/unit/panels/development-panels.dom.test.ts` and
`apps/canvas/test/unit/ml/registry.test.ts`.

Amended 2026-12-18 (the Styles browser, Direct Layout 16.01–16.07), see ADR 1248: the style
panels drop their inert seams. The shell's `ApplyList` shows the applied style in the list
alone (no applied-style select above it), leaves out an action without a handler instead of
greying it (the always-disabled Clear override and Redefine buttons are gone), and says when
a selection has more than one style. The Cell and Table styles panels lose their disabled
applied-style select, the fixed "Footer · notes" row and the part chips: they apply to the
selected cell or table, or say what to select. The Components stub stays unbacked; a search
for components, a component library or reusable elements finds the installed tools for each
kind of reuse instead (`apps/canvas/src/search/reuse.ts`: Draw's symbols and graphic styles
when Draw is there, master pages, object styles), and only those the editor has.

## Amendment 2026-12-18: developer panels are gated by profile too, and labelled

Amended 2026-12-18 by Direct Layout track PN (PN-2, the brief's §23), see
[ADR 1248](1248-direct-layout-decisions.md) (its E6 row).

- **Only a permitted development profile loads them.** The registration gate also asks the
  resolved profile (`profileAllowsDevelopmentPanels`, `apps/canvas/src/panels/development-panels.ts`):
  a restricted session (a filler or a viewer, the template and view presets) never registers
  the developer and unbacked panels, in a development build too and even when the profile names
  one in its panel list or a mode slot; a profile can also switch them off with the feature
  `panels:development`. The step that builds an editor's surfaces from its profile moved out of
  `mount.tsx` into `apps/canvas/src/app/registered-surfaces.ts`, which `createEditorInstance`
  calls.
- **Labelled.** Where a developer panel is registered, `PanelHost` shows "Development only" above
  it (`data-developer-surface`).
- **The REPL starts read only** (the brief's 23.05): an inspection runs, and a write, an undo or a
  redo is refused with what to untick; its log is this editor session's.

Evidence: `apps/canvas/test/shell/developer-surfaces.dom.test.tsx` (DL-23.05: a layout saved
with the console open, restored under a restricted profile in a development build, has no
console in the dock, the menus, search or the commands) and
`apps/canvas/test/panels/repl-panel.dom.test.tsx`.

## Amendment 2026-12-18: the Stories panel has no seams left (ADR 1248)

The Direct Layout brief's 15.02, with 17.12 folded in. The Stories panel's inspector and its
seams (words, first paragraph, story id, "not available yet") are gone. A row names a story by
its opening words and says the pages it crosses by their folios, its frames and its fit ("pp.
6–9 · 4 frames · 23 words overset"); On spread, All, Overset and Unplaced and a search over the
stories' text narrow the list, and a summary line counts the stories that need space. A row puts
the caret at the story's head, selects its first frame, brings it into view and opens the
story's detail in place of the list, loaded on demand: the reading order frame by frame with
its folio and link, the last frame, and for an overset story the warning that the overset
words will be missing from print, the hidden ending (Explain's `oversetPreview`) and Continue
here, which threads the story on into the empty text frame selected in one undo step
(`linkFrames`). Read story opens the doc module's Story view when the build has it. Under them
sits the story's status (17.12), whose extra-page allowance is a stored preference
(`paged.storyReflow.allowance`, two pages by default): with reflow off, changing it writes
nothing to the document; the switch turns reflow on with that allowance in one write. Back
returns to the list with its filter, search and scroll, and the focus on the story's row.

The words, frames and pages are read today from what the engine answers (the frame chain, one
geometry read, the story's text and Explain), once per change of a story's summary. When the
engine's `StorySummary` carries them (opening words, frames with their pages, the words
overset) these reads go and the rows stay. Claimed by DL-15.02 in
`test/panels/stories-panel.dom.test.tsx` and DL-17.12 in `test/panels/story-status.dom.test.tsx`.

## Amendment 2026-12-18: seams the engine's lookups close in the Type and table panels

Amended 2026-12-18 by Direct Layout track PN-2h (16.01, 16.07, 17.01, 17.10, 17.14, 17.15,
17.17), see [ADR 1248](1248-direct-layout-decisions.md). Protocol 92's `lookup` (engine ADR 1390)
backs controls these panels showed as waiting for the engine; each now reads the engine and the
inert seam is gone:

- **Lists** (`panels/type/bullets-panel.tsx`, `named-lists.tsx`): the current list, kind, level and
  label come from the numbering read; a draft's numbers are previewed from a copy of the document
  in a second engine before Apply, and a named list lists the stories it counts through with each
  story's first and last number. Still marked, not guessed: a count a story carries on from an
  earlier story ("carried"), because the read counts each story alone while the renderer carries
  counts across stories.
- **Text fields and Text variables** (`text-fields-panel.tsx`, `text-variables-panel.tsx`, loaded
  lazily): one occurrence or its source is edited, by occurrence; Insert is separate from the
  shared definition, which is a draft applied as one batch. A variable the renderer sets per page
  says that its per-page value is not reported yet (the read reports the text the file holds).
- **Tabs** (`tabs-panel.tsx`, `overlays/tab-ruler.tsx`): the column the paragraph is set in is
  named and a ruler drawn above it on the canvas; the panel addresses the caret's paragraph by
  its story character offset, not the content offset the content-scope binding passes.
- **Cell Styles and Table Styles** (`panels/styles/`): several cells of a table are picked in the
  panel and named with their styles and local formatting; a style is assigned to several tables
  at once with their local exceptions listed and, unticked, cleared in the same batch. A cell
  style's insets cannot be set through `set` yet, so Create from a cell leaves them out; a table
  preview with the cells' own text waits for a read that names cell text.

Evidence: the `DL-16.01`, `DL-16.07`, `DL-17.01`, `DL-17.14` and `DL-17.15` tests under
`apps/canvas/test/panels/`, with `lists.dom.test.tsx`, `text-variables.dom.test.tsx` and
`tab-ruler.dom.test.tsx`.

## Amendment 2026-12-18: planned tools leave the rail for All tools

The rail drew a planned tool (`status: "planned"`) as a dimmed, inert slot: the toolbox read
complete and the tool's future home was visible. Direct Layout 10.06 asks the working rail to hold
only tools that work, so a planned tool has no slot now, in a family card or a torn-off palette
neither ([ADR 1255](1255-tool-option-bars-and-the-tool-rail.md)). The rail's **All tools** lists
them, inert and without their reserved keys, under "Unavailable in this build"; the rest of the
rule is unchanged: no activation command, no keybinding, a reserved shortcut that is not bound
(Gap's U, Content Collector's B). A module's own tool of the same name (Image's Note) is a working
tool and keeps its slot. Evidence: `DL-10.06` in `apps/canvas/test/shell/tool-rail.dom.test.tsx`.

## Amendment 2026-12-18: the Type panels read what the page prints

Amended 2026-12-18 by Direct Layout track PN-3 (17.07, 17.10, 17.17), see
[ADR 1248](1248-direct-layout-decisions.md). Protocol 92's edits and reads for the panels (engine
ADR 1394) close the seams the PN-2h amendment above left marked:

- **Fonts** (`panels/type/fonts-panel.tsx`, `font-actions.ts`, `font-replace.tsx`): a face lists
  the pages its text is set on ("Affected pages · p6 and p14", each a way to its page) and Locate
  first use takes the user to the first character set in it (the editor's one text reveal). Replace…
  sets every use in a face the document resolves as one `replaceFont` (one undo step), after a dry
  run on a copy names the pages it sets anew and any story it would leave overset. There is no
  Declared tab: the engine reads the faces from the text only (`FontSummary` names no declared
  font), so the panel offers Used and Substituted.
- **Named lists** (`named-lists.tsx`, `list-reads.ts`): the numbering read gives the labels the page
  prints, so a list continued across stories shows each story's first and last number as printed
  (Fold reads 4 after Prepare's three items); the "carried" marker is gone, and Bullets and
  numbering's note on such a list no longer says the count is not reported.
- **Text variables** (`text-variables-panel.tsx`, `variable-printing.ts`): every page a use prints on
  is listed with the text it prints there (a running header on a master: each page's own heading).
  A draft of the shared definition previews each of those pages: a rename prints what the uses
  print now, a draft of the printed text is read from a copy of the document with the draft
  applied (a custom variable's text is known without one). The "not reported per page yet" note is
  gone.

Evidence: `DL-17.07` in `apps/canvas/test/panels/fonts-panel.dom.test.tsx`, `DL-17.10` in
`lists.dom.test.tsx` and `DL-17.17` in `text-variables.dom.test.tsx`.

## Amendment (2026-12-18): the Anchor and Wrap panels

Amended 2026-12-18 by Direct Layout track PN-3 (18.02, 18.23), see
[ADR 1248](1248-direct-layout-decisions.md).

- **Anchored Object** (`panels/geometry/anchored-panel.tsx`, Properties → Anchor) has no
  "partial" badge or implementation note now. It names where the marker stands (the story, the
  paragraph, the words before it), read from the object model (`paged.textObjects(...,
  "anchoredFrames")`, narrowed to the character in one script, `anchored-marker.ts`): for any
  anchored frame, where `ParagraphContent.pictures` lists only those that hold an image. Go to
  anchor puts the text cursor at the marker. Each mode shows only the controls it uses (inline:
  the baseline offset; above line: the alignment; custom: the anchor point, the references and
  what the offsets are measured from, the offsets, the alignment, the spine). A text or graphic
  frame on a page offers Anchor in story…: the panel names the place under the text cursor before
  it anchors there (`anchorFrame`, engine ADR 1394 §5) and shows the engine's refusal in its
  words.
- **Gated, with the reason shown.** Spine relative is kept with the document for InDesign; with it
  on, the panel says this build places the object by the same offsets on a left page: the
  renderer's custom position (`pipeline/anchored.rs`, `custom_top_left` →
  `resolve_custom_anchor_pos`) never reads `AnchoredObjectSetting.spine_relative`. Release is not
  offered: no op puts an anchored frame back onto its page (the inverse of `anchorFrame`).
- **Text Wrap** (`panels/type/text-wrap-panel.tsx`, Properties → Wrap, now loaded when first
  shown) draws each selected item's wrap outline on the canvas while it is open
  (`overlays/wrap-contour.tsx`, the `wrapContour` lookup) with the item's bounds, so the offsets
  are the gap. The offsets are linked or each their own. "Wrap to" is no longer a seam: the side
  the document sets is read through the lookup and shown; no path writes it
  (`TextWrap.side` has no `frameTextWrapSide`). After a change the panel names the stories around
  the items that reflowed and those newly overset (line evidence before and after), reaches the
  first new overflow, and Revert writes back the wrap the selection had, in one step.
- **Offered only where the engine draws it.** Every contour is the item's own path
  (`pipeline/geom.rs`, `wrap_outline`), so Contour offers Graphic frame; a type read from InDesign
  (Detect edges, Alpha channel, Photoshop path, Same as clipping) is shown as kept, not offered:
  the renderer never reads `TextWrap.contour_type`. Invert and Include inside edges are kept with
  the document and the panel says so: `WrapShape::x_extent_in_band` carves one span per line and
  reads neither `TextWrap.invert` nor `TextWrap.include_inside_edges` (engine ADR 151).

Evidence: `anchored-panel.dom.test.tsx` and `text-wrap-panel.dom.test.tsx` under
`apps/canvas/test/panels/`. Neither study is claimed: 18.02's acceptance needs the spine mirror,
18.23's an inverted contour with an inner edge.

## Amendment 2026-12-18: the article edits are real; export tagging reads the engine and stays unbacked

Amended 2026-12-18 by Direct Layout track PN-3 (the brief's 20.01 and 21.05), see
[ADR 1248](1248-direct-layout-decisions.md).

- **Articles** (`panels/structure/articles-panel.tsx`). The seams of 2026-12-18 (Move up, Move
  down, Add selection and Remove, switched off with "no operation changes an article") are
  live, on the article ops of engine ADR 1394: a chosen member moves along the reading order or
  leaves the article; a chosen item outside the article is added after the member chosen
  before it ("Add after …", with an insertion line under that member) or at the end; a chosen
  article is renamed, gets the canvas selection, or is deleted (its items stay on their pages);
  New article makes one from the canvas selection. Each is one undo step and the buttons are
  reached with the keyboard from the tree. Moving a row changes the reading order only: no
  geometry and no stacking order. The spread still shows no reading-order numbers, because
  there is no overlay for them. The study is not claimed: its acceptance reads the order back
  from a tagged PDF, and the PDF writer orders its structure tree by story and does not read
  the articles.
- **Export tagging** (`panels/output/export-tagging-panel.tsx`) is no longer a concept mock. It
  lists the paragraph and character styles with their export tags from the `exportTags`
  lookup, and sets the one mapping an export writes and the tests read back: a paragraph
  style's PDF tag, which the tagged PDF role-maps to (`setStyleExportTag`, one undo step). The
  rest is shown without controls, saying why: a character style's tags are kept with the
  document but no export reads them, a paragraph style has no EPUB or HTML tag, and there is no
  EPUB or HTML export. So it stays `unbacked`: development builds only, and a release profile
  has no mapping control.

Evidence: `apps/canvas/test/panels/articles-panel.dom.test.tsx` and
`apps/canvas/test/panels/export-tagging-panel.dom.test.tsx` (the role map read from the
exported PDF; both mappings kept through a `.paged` save and reopen);
`apps/canvas/test/unit/panels/development-panels.dom.test.ts` for the gate.

## Amendment 2026-12-19: export tagging is gated, and a guard holds the gate

Amended 2026-12-19 by Direct Layout track EN-3d (the brief's 21.05), see
[ADR 1248](1248-direct-layout-decisions.md).

- **The gate.** Export tagging stays `unbacked` (amendment of 2026-12-18): a release build of
  any profile registers no Export tagging panel, so it shows no mapping control, and neither the
  menus, the command search nor Window name it. Development builds keep it, and its Locate
  example now puts the text cursor in the first word set in the chosen style (the engine's find,
  filtered by the style) and shows its page; for a style no text is set in it says so.
- **The guard.** The panel may be registered as backed only once an export writes what a
  character style's tag maps: the gate's test sets a character style's PDF tag, exports a tagged
  PDF and fails if the panel is backed while the PDF does not carry the tag. Lifting the gate
  therefore needs the exporter first, not a flag.

Evidence: `DL-21.05` in `apps/canvas/test/panels/export-tagging-gate.dom.test.tsx`.

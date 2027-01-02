# ADR 348 — The editing doors: control-bar groups, scoped keys, status items, the text selection

- **Status:** Accepted 2026-10-24.
- **Scope:** `packages/plugin-api/src/{editor,host,contributions,index}.ts`,
  `packages/plugin-sdk/src/{host-impl,text-selection,harness,fake-editor}.ts`. Editor side:
  editor ADRs 298 and 299. First consumer: paged.doc (doc ADR 608). DESIGN.md §26.

## Context

paged.doc lowers a Word document to native engine text, so the editor's own caret, selection
and text input edit it (editor ADRs 234, 268). What a Word user still lacked was Word: the Home
group's controls, Cmd+B/I/U and the paragraph and style keys, page and word counts. The host had
no slot for a bundle in its control bar or a status bar, a bundle's keybinding lost to the text
input and to host bindings on the same key, and a bundle could read the caret's start
(`text.caret`) but not the selection, its effective format, or write format to it. A Word
document opened as the whole document (Open mode) also has no frame to enter, so a frame-level
edit context never becomes active there.

## Decision

- **C1 `contribute.controlBarGroup`** and **C3 `contribute.statusItem`**, each with
  `scope: { editContext }`, rendered by the host while that context is active.
- **C2 keybinding `scope: { editContext }`**: present only while its context is active, then
  ranked above every host binding and the canvas text input; host-reserved keys (Cmd+S, Cmd+P,
  Cmd+\, Cmd+Shift+P) refuse a scoped binding.
- **C4 `host.text`**: `selection`, `onDidChangeSelection`, `properties`, `format`,
  `applyStyle`, built in the SDK on the existing doors (`RequestGet` and `setElementProperty` on
  a story range) with the content-to-character offset conversion; `format` writes are one undo
  step; `extent: "paragraphs"` covers whole paragraphs for a character path. Find and replace is
  left out until the engine's operation is on main.
- **`shell.setDocumentContext`**: the open document as one of the bundle's context types, for
  the scoped contributions only, dropped on every load and on disposal.
- **Gates** borrow the edit context's declaration (it must be declared and registered by the same
  bundle); no new manifest field. Probes as in DESIGN.md §26.
- The plugin-sdk / plugin-api versions move in lockstep at integration (one bump for C1–C4).

## Consequences

- A content type gets an application's chrome and keys without a host change per plugin; the
  host keeps one vocabulary (edit contexts) for "where you are".
- The isolate migration carries the groups and items like panels: React in the host realm.
- Find and replace (`host.text.findReplace`) and the review and spelling doors (ADR 349) are
  later, additive members.

## Amendment 1 (2026-10-25): find and replace, the character range, a panel's target

Engine ADR 1021's find landed on main, so `host.text` gains its additive members (no change to
the existing ones):

- **`host.text.find(spec)`** → `{ hits, error? }`: the engine's `RequestFindText` → `FoundText`.
  `TextFindSpec { find, storyId?, mode? ("literal" | "wildcards" | "regex"), matchCase?,
  wholeWord?, paragraphStyle?, characterStyle?, limit? }`; each `TextFindHit` carries the caret
  range (`start`, `end`: what `selection` and `viewport.revealText` take), the character range
  (`charStart`, `charEnd`), the paragraph, the text and up to 30 characters of context
  (`context`, `contextOffset` in UTF-8 bytes). Word's specials work in every mode. Gated on
  `capabilities.document.read`.
- **`host.text.replace(spec)`** → `{ applied, replaced, error? }`: `TextReplaceSpec` adds
  `replace`, `all?`, `replaceParagraphStyle?`, `replaceCharacterStyle?`; one `findReplace`
  through `document.mutate` (so the write gate applies), ONE undo step for Replace All. The SDK
  finds first to count the hits and to refuse "nothing matches" without sending a mutation.
- **`host.text.characterRange()`**: the selection in story characters, for the operations that
  count characters (`setListLevel`, `restartNumbering`); the content-to-character conversion
  stays in the SDK.
- **`host.shell.openPanel(id, { target })`**: an ADR 131 address the panel should edit first
  (the host's Style Options takes a style address). `OpenPanelOptions` is additive; a panel
  without a target ignores it.
- **Probe** `text.find@1` (static: every host of this contract runs an engine that answers).
- **Harness**: `createHeadlessHost({ shell })` passes a shell backend through, so a test can
  record `openPanel` and its target.
- The dialog and results list are the host's (editor ADR 303); a content type binds its keys to
  the host's command ids (`paged.edit.find`, `paged.edit.replace`, `paged.edit.goTo`).
- Versions: the lockstep plugin-sdk / plugin-api bump happens at integration.


## Amendment 2 (2026-12-17): controls, groups that yield, tool options and phase hints (Direct Layout C1)

The Direct Layout brief (editor ADR 1247) makes the control bar the host's: it fills the bar in a
stable order, collapses whole groups when the bar is short, keeps a route to every displaced
control in More, and lets the user pin and order controls per context (the brief, §05, "How to keep
an advanced bar predictable"). A group of C1 is one opaque component, so the host could only show
it or hide it. Editor ADR 1254 holds the host side; this amendment is the contract's (contract
batch C1 of the Direct Layout plan; plugin-sdk and plugin-api 0.74.3-canary.166, API_VERSION
0.2.610).

- **`contribute.control(ControlContribution)`**: one control with a stable identity: `id`,
  `label`, `icon?`, `contexts[]`, `group`, one canonical door (`property`, an object-model path,
  or `command`), `type` (`number`, `length`, `angle`, `percent`, `toggle`, `select`, `swatch`,
  `action`, `readout`, `custom`), `unitPolicy?` (`document`, `points`, `fixed`, `none`),
  `availability?(state)` (available, or a reason the host shows), `minWidth?`, `priority?`
  (0–100, higher stays longer; 0 offers the control in More, search and Customize without placing
  it), `expandedSurface?` (the panel and section where it opens in full), `aliases?` and
  `render?` (a specialised editor: a curve, a mask, a range; required for `custom`). A control
  without `render` is drawn by the host: a property control is the inspector's own field
  (one operation, one draft across bar, More and inspector).
- **`contribute.controlGroup(ControlGroupContribution)`**: a labelled group (`id`, `label`,
  `contexts[]`, `order?`) with the layout fields every group now has.
- **`ControlGroupLayout`**, also on `ControlBarGroupContribution`: `priority?`, `collapse?`
  (`more`, the default; `label`: a labelled entry on the bar that opens the group; `never`),
  `detail?` (the inspector section ↗ opens) and `compact?` (`hides`: the controls that move into
  More first; `minWidth`: the compact width of a group the host cannot measure).
  `ControlBarGroupProps.compact` tells a group's component to draw that form.
- **Contexts.** A control or group applies in the host's layout contexts (`paged.layout.document`,
  `object`, `text`, `cell`, `loaded`, `locked`, `tool:<tool id>`; any bundle may name them) or in
  edit contexts the bundle declared and registered (borrowed, as for C1).
- **The adapter.** A `ControlBarGroupContribution` keeps working: the host lays it out as one
  `custom` control in a group of its own, with the group's layout fields, so a group written
  against the first version is allocated, moved into More and recovered like any other.
- **`ToolOptionField`** gains `when?` (`{ key, is }`: shown only while another option has one of
  these values), `readout?` (a value the tool writes and the bar only shows) and `preset?` (named
  sets of values offered beside the field). **`ToolContribution`** gains `family?`, `subsection?`
  and `hint?` for the rail's family cards (the brief, chapter 10).
- **`GestureHandler.hints?(state)`**: phase-dependent instructions (`idle`, `hover`, `pressed`,
  `dragging`, `loaded`, with the held modifiers), shown in the host's status area; absent or
  empty, the host shows `modifierHints` (ADR 1109) as before.
- **Probes.** Static doors `contribute.control@1` and `contribute.controlGroup@1`; the host
  backing `controlBar.controls@1` (true when the editor's handle carries `registries.controls`).
  The headless harness records both (`controlsContributed()`, `controlGroupsContributed()`).
- **Shape errors** throw at registration (`controlShapeProblem`): no label, no group, an unknown
  type, both `property` and `command`, a `custom` without `render`, an `action` without a
  command or a render.

## Amendment 3 (2026-12-18): readouts the tool writes, the family's note, options checked (Direct Layout CB-2c)

Amendment 2 named the tool-option fields; the editor's tool-option bars (editor ADR 1255) draw them
as controls of the tool's context (`paged.layout.tool:<id>`) and found three things the contract
did not yet say (plugin-sdk and plugin-api 0.74.3-canary.170, API_VERSION 0.2.614, renumbered on
landing).

- **`tools.setReadout(toolId, key, value)`**: a readout field (`readout: true`) is written by the
  tool, never by the user, and a bundle had no way to write it. The door writes the value into the
  host's option store, where the bar's readout shows it. It takes only a key the bundle's own tool
  declared `readout: true` (another key throws: the user's options stay the user's), and the tool
  id is namespaced under the manifest id. Probe `tools.readouts@1`; without it the call does
  nothing, so a bundle writes readouts unconditionally.
- **`ToolContribution.familyHint?`**: the note a family card ends with (the brief, chapter 10: "Hold
  Alt to switch between Pencil and Smooth"). The first member that sets it wins. A **family** may
  now span several groups: each group keeps its slot on the rail, and the card lists every member
  of the family by sub-section.
- **Options are checked at registration** (`toolOptionsProblem`, as `controlShapeProblem` checks a
  control): unique keys; a `when` names another field and at least one value; a readout carries no
  presets; a preset has a label and sets only fields of the tool that are not readouts.
  `contribute.tool` throws `plugin-api: contribute.tool("<id>") — <problem>`.
- **The harness** answers `hints()` on the gesture DSL: the phase the unit backend tracks
  (`pressed` on down, `dragging` past the click threshold, `hover` or `idle` by the page under the
  pointer) and the held modifiers, handed to the handler's `hints(state)`.

## Amendment 4 (2026-12-18): a panel's focus on return (Direct Layout 30.02)

A bundle that opens another of its panels from a list row and leads back (the Data overview's Open
at Bind fields, then Back to overview) had no way to say which row the user came from. The dock
keeps an inactive panel's search, selection and scroll (editor ADR 240), but the focus moved to the
other panel and did not come back: a keyboard user starts over at the top of the list, and with a
search that shows several matching rows the user cannot tell which one they left.

- **`OpenPanelOptions.focus?: PanelFocus`**, `PanelFocus = { id, query? }`: the row the panel
  should show with the focus. `id` is the row's id as the panel's list holds it (for a list over
  `publishObjectList`, the object's address). The host shows the row in its list's search (the
  `query` given, else the list's own unless that hides the row, which is then cleared), scrolls it
  into view, highlights it and focuses it, once. The selection stays the bundle's: a bundle that
  wants the row selected publishes its selection binding as before. A panel whose lists do not
  hold the id ignores it, as a panel without a target ignores `target`.
- This is the smaller of the two places the request could live. A `focus`/`search` state on
  `SchemaListSpec` would be state the bundle keeps for the host's list and writes back on every
  change; the host already keeps the query and the scroll, so only the return needs saying, and
  it is said where the panel is opened.
- **The editor** (shell `state/list-focus.ts`): `openPanel` records the request per editor before
  it shows the panel; the schema list that holds the row takes it and marks it done. No probe: a
  host of an older contract ignores the option and opens the panel as before.
- Versions: plugin-sdk and plugin-api 0.74.3-canary.173, API_VERSION 0.2.617 (placeholders,
  renumbered on landing). First consumer: paged.data's Data overview (editor ADR 1245, amendment
  2026-12-18 "the way back to the overview"). Claim: `DL-30.02` in the editor's
  `test/data/overview-return.dom.test.tsx`; the host's behaviour in
  `test/panels/list-focus.dom.test.tsx`.

## Amendment 5 (2026-12-18): a tool's own glyph, why a command does not apply (Direct Layout MC)

The module tool families (editor ADR 1255, amendment of 2026-12-18) and the Draw menu study (08.11)
found two things the contract did not say (plugin-sdk and plugin-api 0.74.3-canary.174,
API_VERSION 0.2.618).

- **`ToolContribution.iconSvg?`**: the tool's glyph from the bundle's own icon set, the inner markup
  of a 24×24 line glyph in currentColor, sanitized by the host as `PanelContribution.iconSvg` is
  (K-8). The rail, its family cards and All tools draw it in place of `icon`, which stays the host
  glyph other surfaces show. Image's tone and detail tools carry theirs (Dodge, Burn, Sponge, Blur,
  Sharpen and Smudge each a face of its own), so the host's first load holds none of them.
- **`CommandContribution.applicability?: (state) => CommandApplicability`**: whether a command
  applies now and, when it does not, why, in the user's words (`{ state: "here" | "elsewhere" |
  "absent" | "disabled", reason? }`, the host's applicability vocabulary of editor ADR 1218). A
  menu keeps the row and greys it with the reason, the palette lists it with the reason, and an
  invocation that does not apply runs nothing. It is asked with the editor handle whenever a menu or
  the palette draws the command, so a bundle answers synchronously from what it already knows: the
  selection (`host.selection.get()`, kinds included). A command whose payload names its own target
  (an element id) declares none: the selection does not decide for it.

## Amendment 6 (2026-12-19): a preview path's fill (Direct Layout 10.09)

Draw's Regions and cuts (editor ADR 1255, amendment of 2026-12-19) show the region a click acts on
before the click, and the tool preview had no paint (plugin-sdk and plugin-api 0.74.3-canary.176,
API_VERSION 0.2.620).

- **`ToolPreviewPath.fill?: ToolPreviewFill`** fills a closed preview path: `"region"` (the face a
  click acts on), `"merge"` (what the gesture joins into one shape), `"remove"` (what it deletes) or
  the paint the click applies as `#rrggbb` sRGB. The host draws the tokens in its own overlay
  colours (the preview teal, the guide violet, the target red) and a paint as itself, all
  translucent; a value it cannot read is drawn as the region. Ignored on an open path.
- **`ToolPreviewPath.subpathStarts?`**: where each further contour starts in `anchors`, so a face
  with a hole is one path, filled even-odd.
- `supports("overlay.fill@1")` is static, like `overlay.text@1`: a field on the same channel, drawn
  by the renderer of the same host release. The Live Paint Bucket previews the paint of its swatch
  (`document.swatchDisplay`), the Live Paint Selection the region, the Shape Builder's drag the faces
  it merges or removes.

## Amendment 7 (2026-12-19): a tool option's default (Direct Layout 10.10)

A tool reads its own default for an option the store holds no value for, and the host could not
know it: an unset number showed its minimum (Wrinkle's intensity read 1 % while the brush used
50 %) until the bundle wrote its defaults into the store when the tool first activated (paged.draw's
`seed`), so a popover or a bar shown before that disagreed with the tool. Each kind of `ToolOptionField` may now carry `default` (a number, a boolean or
one of the select's values); the host's popover and bar show it while the option is unset, and
`contribute.tool` refuses a select whose default it does not offer. A host without the field shows
what it showed before, so no flag is needed (same release as amendment 6).

## Amendment 8 (2026-12-19): an applicability that learns its answer late

Convert placed PDF to vectors (08.11) learns whether a selected frame holds a placed PDF from the
document, after the selection changed; until the read lands its row is offered. Nothing told the
host when the answer landed, so the menu bar kept the PDF menu for any selected rectangle
(plugin-sdk and plugin-api 0.74.3-canary.177, API_VERSION 0.2.621).

- **`CommandContribution.onDidChangeApplicability?: (listener) => Disposable`**: the bundle calls
  the listener when its answer changed; the host's menus and palette ask again, and a module menu
  whose rows all stopped applying leaves the bar. The host subscribes while the command is
  registered. A command whose answer follows only the selection, the edit context or the document
  needs none: the host redraws on those.

## Amendment 9 (2027-01-02): a tool this device cannot run

Most of paged.image's brushes are GPU kernels. Without WebGPU each was offered as any other and
refused its first stroke in the status line, far from the rail.

- **`ToolContribution.unavailable?: string`** says in a few words why the tool cannot be used on this
  device ("Needs WebGPU"). The rail, its family cards and torn-off palettes show it disabled with the
  reason in its tooltip and card row, and the host derives neither an activation command nor a key
  for it. It is not `status: "planned"`, which is a tool that does not exist yet.
- It is static, as the rest of a contribution: a bundle that learns the answer later (the engine
  boots with the first picture) disposes the tool and contributes it again, and the rail follows the
  registry. paged.image does so where it runs as the application (image ADR 498); in the page editor
  its tools behave as before.
- A host without the field offers the tool and the bundle's own refusal answers, so no flag is needed
  (plugin-sdk and plugin-api 0.74.3-canary.238).

## Amendment 10 (2027-01-02): a command among the keys

Word's Cmd+B in paged.doc read the caret, then wrote, while the keys typed after it went straight in:
at a quick typist's speed the wrong word was bold, or none.

- **`host.text.inTurn(task)`** does `task` after the keys pressed before the call and before those
  pressed after it. The editor's own text commands use the same order (editor ADR 1262, decision 7).
  A task asks nobody anything and takes no second turn: typing waits for it.
- A task that waits five seconds for anything but the document is let go: typing goes on, the log
  says so, and the host the task was given refuses what it still asks. The time a slow document
  takes to answer that host does not count.
- A task whose document is no longer on screen at its turn is not run. Both answer undefined.
- Probe `supports("text.inTurn@1")`; without it the task runs at once.
- Between words `host.text.format` holds its values for the text typed next and `properties` reads
  them back, where the host can hold them (plugin-sdk and plugin-api 0.74.3-canary.240).

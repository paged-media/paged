# ADR 1201 — Interaction decisions D-01 to D-16

- **Status:** Accepted 2026-11-13. Decided, not implemented: each row is built by the task of
  [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md) named below and proven by the tests the table
  names. Until then the code behaves as the amended records' bodies say.
- **Scope:** the open decisions D-01…D-16 of the interaction specification (§25 of
  [`specs/ideas/paged_interaction_specification.md`](../specs/paged_interaction_specification.md),
  adopted by [ADR 1200](1200-the-interaction-contract-is-adopted.md)) and the Escape order of its
  §12.1. Amends [ADR 234](234-keyboard-focus-and-text-input.md),
  [ADR 235](235-the-selection-tools-pointer-model.md), [ADR 246](246-one-zoom-range.md),
  [ADR 250](250-escape-climbs-out-of-a-group.md) and
  [ADR 282](282-enter-enters-owned-content.md); each carries a dated note pointing here.

## Context

The spec leaves sixteen decisions open, each with a recommended choice, and says that until they
are decided its defaults are proposals. Several recommendations differ from what the editor does
today and from accepted records:

- Shift-click adds to the selection and Cmd-click toggles (`apps/canvas/src/panels/canvas-panel.tsx`,
  `onHit`). A marquee takes every item it intersects, in either direction, page by page
  (`engine/core/crates/paged-canvas/src/hit.rs`, `marquee_hits`).
- Tab hides the chrome on a canvas the user clicked into (ADR 234, decision 2), through
  `paged.chrome.toggleAll` and `paged.chrome.togglePanels`; Cmd/Ctrl+\\ toggles from anywhere.
- A double-click on an image frame that paged.image owns enters its edit context (ADRs 235 and
  282).
- A press outside a context that takes content pointers commits it
  (`apps/canvas/src/ui/ViewportCanvas.tsx`), Escape cancels it
  (`packages/shell/src/state/edit-context-controller.tsx`), and the breadcrumb pops it.
- About ten listeners answer Escape. One press can cancel a drag and climb a group; at the top
  level Escape changes nothing (ADR 250, decision 3).
- Alt-dragging a group to duplicate it fails at commit, and so does Alt pressed again during a
  drag (GF-2, GF-3 in [`reference/gestures.md`](../reference/gestures.md)).
- The Space spring-load swaps the gesture spine's one handler slot
  (`packages/shell/src/tools/gesture-spine.ts`), which deactivates a drawing tool mid-drag.
- 100 % is a camera scale of 1: one point per CSS pixel, an inch shown as 72 CSS px.

## Decision

| D | Question | Choice | Changes today's behaviour | Amends | Proven by |
|---|---|---|---|---|---|
| D-01 | Selection modifiers and marquee direction | Shift-click toggles membership; Cmd (Ctrl) stays a toggle alias. A marquee drawn left to right takes what it fully contains, right to left what it touches; it is scoped to the active group and starts on, and takes from, the pasteboard | Yes | 235 | `UXI-T03`, `UXI-T04` |
| D-02 | Duplicate-drag modifier timing | Live modifiers drive the preview; release commits exactly what the preview shows | Yes: preview and commit can disagree, and GF-2 and GF-3 fail at commit | — (closes GF-2, GF-3) | `UXI-T06`, `UXI-T11` |
| D-03 | Tab on a pointer-focused canvas | Tab and Shift+Tab move focus everywhere; the chrome toggle is the command `view.toggleChrome`; "Tab hides panels (InDesign)" is an opt-in preference | Yes | 234 | `UXI-T19` |
| D-04 | Click outside a nested context | Clean: the context exits and the click acts on what it landed on. Dirty: the module's declared `exitPolicy` decides, commit if safe, otherwise ask; never a silent discard | Yes: a click outside commits, Escape cancels, the breadcrumb pops | 250 | `UXI-T41`, `UXI-T42`, `UXI-T43` |
| D-05 | Double-click on an image frame | Content position first (the grabber); an explicit "Edit image" enters the image module | Yes | 282 | `UXI-T36`, `UXI-T51` |
| D-06 | Frozen or live transform reference | Live modifiers over the gesture's initial geometry snapshot, recomputed on every update, never accumulated | No: confirms INV-5 of `reference/gestures.md` | — | `UXI-T11` |
| D-07 | Key object for align | An explicit reference (selection, key object, margins, page, spread); the key object is shown, and every align route honours it | No: confirms the Align panel's key object (`packages/shell/src/state/align-scope.ts`) | — | `UXI-SEL-018`, in the align tests (the spec has no `UXI-T` for it) |
| D-08 | Locked objects | Selectable for inspection, not editable until unlocked, shown as locked | No: as ADR 251, decision 2 (the locked indication is new) | — | `UXI-T13`, `UXI-T69` |
| D-09 | Space during a mutating drag | The Hand waits until the drag settles, unless the tool's handler declares a lossless suspension | Yes: the spring-load deactivates the tool mid-drag | — | `UXI-OWN-011` in the adapter tests, `UXI-T10`; the Pencil declares the suspension (`suspendsLosslessly`, amendment 2026-12-18): `DL-09.35` in `apps/canvas/test/tools/temporary-pan.dom.test.tsx` |
| D-10 | A remote save fails after a local one | "Saved locally · Not synced", with Retry | New: the save state is dirty or saved | — | `UXI-T67` |
| D-11 | Focus after in-context changes | The last meaningful control, else the canvas | No: extends ADR 234, decision 3, to the palette, menus and in-context mutations; fixes issue #32 | — | `UXI-T23`, `UXI-T24`, `UXI-T34` |
| D-12 | Zoom range and actual size | One range, 5 % to 4,000 %. 100 % stays a camera scale of 1 (a point is a CSS px, an inch 72 CSS px), as in InDesign. Actual size is a separate, labelled view that shows an inch as 96 CSS px (about 133 %); a calibrated physical size is a further labelled option | No: the percentages keep their meaning; Actual size and the calibrated view are added | 246 | `UXI-T47`, `UXI-T48` |
| D-13 | The document in the accessibility tree | A virtualized object tree, synchronized with the selection | New | — | `UXI-T69` |
| D-14 | Browser matrix | Chromium in CI; real Chrome with a GPU as local evidence; targeted WebKit and Firefox runs | No | — | gate G4; `UXI-T23` on the GPU lane |
| D-15 | Selection and undo | A selection change is not an undo step | No: confirms (selection is not a mutation in the engine) | — | `UXI-T01`, `UXI-T03`, `UXI-T04`, each asserting an unchanged history |
| D-16 | A command that applies to part of a selection | All or none when destructive; otherwise the stated subset, with a count ("3 of 5") | Yes, where a command acts on part of a selection without saying so | — | `UXI-T05`, `UXI-T13`, `UXI-T45` |
| §12.1 | Escape | One press resolves exactly one thing: the first applicable case of §12.1's order | Yes: one press can do two things; at the top level Escape now clears the selection | 250 | `UXI-T07`, `UXI-T16`, `UXI-T30`, `UXI-T31`, `UXI-T32`, `UXI-T42` |

Details the table cannot hold:

1. **D-01.** Shift-click on an item toggles that item in or out of the selection; Cmd (Ctrl)
   does the same, so ADR 235's Cmd keeps working. A Shift marquee adds what it takes (the spec's
   §6.2). The two marquee directions look different on the canvas. Inside an entered group a
   marquee takes only that group's members. A marquee that starts on the pasteboard is a marquee,
   takes pasteboard items, and crosses the pages of a spread. The engine's marquee query gains
   the mode, the scope and the pasteboard.
2. **D-02.** Pressing or releasing Alt (Option) mid-drag switches between move and duplicate in
   the preview, and the commit does what the preview showed at release, as one undo step. GF-2
   and GF-3 are expected failures today; their markers come off when this lands.
3. **D-03.** With the preference off (the default) Tab and Shift+Tab never toggle the chrome; the
   canvas is one tab stop. The command `view.toggleChrome` (`paged.view.toggleChrome` in the
   registry) keeps the chord Cmd/Ctrl+\\. `paged.chrome.toggleAll` and its keybindings are public feature ids, so the old id stays as a
   deprecated alias for the deprecation window. With the preference on, Tab on a canvas the user
   clicked into behaves as ADR 234's decision 2 describes.
4. **D-04.** A module's edit context declares an `exitPolicy` (a contract addition, recorded in
   the extensions' range when it lands). One exit resolver decides from the reason (a click
   outside, Escape, the breadcrumb, a tool switch, a document switch), whether the context is
   dirty, and the policy. Escape in a dirty context follows §12.1, case 5: the context's cancel
   or resolve, then a pop only if that is safe.
5. **D-05.** The first double-click on an image frame enters content position: the picture moves
   inside its frame and the frame stays. "Edit image" enters paged.image's context, by its
   button on the context toolbar, by Enter on the selected frame (as ADR 282 decides for owned
   content), or by a second double-click. Labels name the module.
6. **§12.1.** The cases, in order: IME composing; a modal, menu or palette; an active gesture; a
   transient mode (a loaded cursor, a path segment, a crop); a dirty context; a clean context,
   including an entered group (ADR 250's climb, one level per press); text editing, back to the
   frame; a selection, which is cleared; otherwise nothing. Each press acts on the first case
   that applies and on no other.
7. **D-12.** The zoom field, the presets and the fit commands keep today's percentages: 100 % is
   a camera scale of 1 (owner decision, 2026-11-13). Actual size (an inch as 96 CSS px) and a
   calibrated physical size are named views beside them, never a redefinition of 100 %. The range
   is ADR 246's; the inputs that still carry bounds of their own (the Zoom tool's click,
   the fit computation) drop them.

## Consequences

- Each row lands with the task that builds it; the task adds its tests under the ids above, and
  a row whose behaviour departs from this record on landing is amended here first.
- The five amended records keep their bodies; a reader of 234, 235, 246, 250 or 282 finds the
  note at its end.
- Users who come from InDesign meet four changed habits (Shift, the marquee, Tab, the image
  double-click); the release notes name them, the canvas shows modifier hints, and Tab can be
  set back.

## Amendment 2026-11-13 (D-07 and D-16 implemented)

- **D-07.** Every align route honours the Align scope and its key object: the Align panel, its
  explicit key-object list beside the canvas click, and the control bar's align buttons, which
  used to align against the selection whatever the panel said (`alignScopeArgs`,
  `state/align-scope.ts`). Hovering or focusing an align control shows its reference on the
  canvas: the key object filled, the selection's box, the page, its margins or the spread
  (`data-align-reference`, `overlays/selection-chrome.tsx`). Tests: `UXI-SEL-018` in
  `tests/e2e/uxi-commands.spec.ts`.
- **D-16.** A property that applies to part of a selection edits the stated subset with a count
  ("Applies to 2 of 3", [ADR 1217](1217-inspector-search-and-disclosure.md)); a command that does
  not apply says why ([ADR 1218](1218-commands-say-why-they-do-not-apply.md)).

## Amendment 2026-12-17 (D-03: the panel-hide chord is configurable)

[ADR 1248](1248-direct-layout-decisions.md) amends D-03 for the Direct Layout brief: the chord
that hides the panels is configurable, and the host-reserved default stays.

- **The default stays and stays reserved.** `paged.view.toggleChrome` keeps Cmd/Ctrl+\\ in every
  editor, whatever the user chooses, and no scoped binding may take it (ADR 299). Tab keeps the
  opt-in preference of D-03.
- **A chord of the user's own.** Edit ▸ Settings ▸ Panel-hide shortcut… takes the next key press
  as an additional chord for the same command, bound as both Primary twins (Cmd on a Mac, Ctrl
  elsewhere). It is refused, with the reason shown at once, when it would type (no Primary or Alt,
  and not a function key), when the host reserves it (save, print, the palette), when the browser
  keeps it (a new window or tab, closing one) or when another command is bound to it already.
  "Use the default only" removes it. The command takes `{ key }` too (a script, a test) and answers
  the check. Stored per editor through its StorageAdapter as `paged.keyboard.chromeToggleChord`
  (`apps/editor/scripts/settings-inventory.json`).
- **Code.** `packages/shell/src/focus/chrome-chord.ts` (the written form, the check, the store),
  `focus/ChromeChordDialog.tsx`, `shell/registration/useChromeToggles.ts` (the bindings and the
  command), the Edit table of `chrome/menu/placement/`.
- **Tests.** `packages/shell/test/focus/chrome-chord.test.ts`;
  `apps/canvas/test/shell/direct-layout-focus.dom.test.tsx` (the chord hides the panels beside the
  default, each refusal keeps nothing, the dialog captures a press and keeps an accepted one).

## Amendment 2026-12-18 (D-12: the three view scales are 100 %, Standard size and Print size)

The Direct Layout brief (12.15, View scale) gives the three references one set of names, the same in
View, the zoom menu, the command palette and Settings ▸ View scale.

- **The names.** 100% (a camera scale of 1: a point is a CSS px), Standard size (an inch as 96 CSS
  px, formerly Actual size and "Size at 96 CSS px per inch") and Print size (an inch as an inch on
  this display, from the saved ruler measurement; formerly Calibrated size). The scales and the
  commands (`paged.view.zoom100`, `paged.view.actualSize`, `paged.view.calibratedSize`) do not
  change; Print size on a display without a measurement still opens the calibration first and
  applies the view once it is saved.
- **The old names still find them.** The rows keep their former addresses in `formerPaths`, so the
  old `menu:` ids are filed as deprecations with the new ids as replacements
  (`apps/canvas/deprecated-menu-ids.json`) and the menus' search finds them by the old paths; the
  commands carry the old names as keywords.
- **Code.** The View table of `packages/shell/src/chrome/menu/placement/view.ts` and its words, the
  zoom menu's `ZOOM` messages (`packages/shell/src/chrome/messages.ts`), the commands of
  `apps/canvas/src/commands/app/view.ts`, the menu migration table.
- **Tests.** The menu snapshot (`apps/canvas/test/shell/menu-tree.snapshot.txt`); the Playwright specs
  that name the rows (`tests/e2e/shell-menu-matrix.spec.ts`, `tests/e2e/uxi-navigation.spec.ts`,
  `tests/menu.spec.ts`).

## Amendment 2026-12-18 (D-09: a lossless suspension, the Pencil's)

The Direct Layout brief's 09.35 (Temporary pan) holds Space in the middle of a Pencil stroke, pans,
and lets go: the Pencil and its preset come back with the same unfinished stroke. D-09's exception
is built for it.

- **Who declares.** A shell gesture handler answers `suspendsLosslessly()` (shell-side, as `busy`
  is; not a contract member): its drag keeps everything it has built through
  `onDeactivate("suspend")`. The canvas asks when a press begins and records the answer on the
  press's session (`SessionSpec.suspendable`). The Pencil declares it; the Rectangle, the other
  shape tools, the transforms and the Pen do not, and for them the Hand still waits until the drag
  settles (`UXI-T10`). Only the Hand is taken at once; the Zoom (Cmd+Space) and Direct Selection
  (Cmd) still wait.
- **What the Hand does mid-drag.** The spring-load pushes the Hand at once; the gesture spine
  suspends the Pencil (the same instance, no new activation) and the press's session stays open,
  the same session. The rest of the drag pans the view from the point the Pencil last heard, so
  that document point stays under the pointer; the Pencil hears none of those moves and the
  document does not change. The cursor and the modifier hints are the Hand's (the closed hand while
  it pans); the selection is not touched.
- **Release.** Space let go with the button still down: the spine hands back the same handler,
  its stroke and the options it read at the press, and the stroke goes on from where it stopped:
  one path, one undo step. The button let go while the Hand pans: the press's release still goes
  to the Pencil (the spine sends a press's release and its cancel to the handler that took the
  press, in hand or suspended), which commits the stroke as drawn, ending at the point it stopped,
  and the held Space keeps the Hand until it is let go. Escape, a lost pointer or a blur meanwhile
  cancel the stroke with nothing written; a permanent tool switch drops the suspended handler.
- **Code.** `packages/shell/src/tools/gesture-handler.ts` (`suspendsLosslessly`),
  `tools/gesture-spine.ts` (the press's owner, `cancelPress`), `tools/use-spring-loaded-tools.ts`,
  `interaction/coordinator.ts` (`suspendable`); `apps/canvas/src/ui/ViewportCanvas.tsx` (the
  suspended drag's pan), `ui/useGestureSpine.ts`, `ui/viewport-canvas/`;
  `packages/tools/src/handlers/pencil-tool.ts`.
- **Tests.** `apps/canvas/test/tools/temporary-pan.dom.test.tsx` (`DL-09.35`: the pan mid-stroke
  and the one path with the points from both sides of it, a release under the Hand, Escape; and a
  Rectangle drag that still waits); `packages/shell/test/interaction/lossless-suspension.test.ts`
  (the spine's routing of a suspended press).

## Amendment 2026-12-29 (D-08, D-09: the silence of a locked object, Space while drawing)

[ADR 1260](1260-live-selection-geometry-and-handle-rules.md):

- **D-08.** A drag on a selected locked object says "Locked" beside the pointer. One that is not
  selected does not stop a marquee that starts on it.
- **D-09.** In a drawing tool's drag Space carries the shape along (DR-04) until it is let go. The
  Hand still waits for the drag to settle, and gets a Space that is still held then.

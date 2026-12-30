/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Where the object verbs apply: the `when` predicates of their commands,
// menu rows and keys.

/**
 * ADR 024 — the first seven arrange PAGE ITEMS, so they do not apply while
 * the user is inside a plugin content type. Declared here so the menu
 * and palette GREY them rather than offering a click that reports a
 * refusal; the runner guard stays as well, because a shortcut reaches
 * the handler with no menu in between and a menu can be open across a
 * context change.
 *
 * The predicate reads the handle every command handler already
 * receives. It could not be written before `PagedEditor.editContext`
 * existed — which is why `when` was declared on five contribution
 * types and honoured by one: there was nothing useful to ask.
 */
export const notInsideAnEditContext = (state: unknown): boolean =>
  !(state as { editContext?: unknown } | null)?.editContext;

/** Whether anything is selected: every Object verb acts on the selection,
 *  so with none it is greyed in the menu and the palette and quiet on its
 *  key, as in InDesign (SH-8, the UX audit's F-14; ADR 249). The handlers
 *  still read the live selection themselves. */
const hasSelection = (state: unknown): boolean =>
  ((
    state as {
      selection?: { elementSelection?: readonly unknown[] } | null;
    } | null
  )?.selection?.elementSelection?.length ?? 0) > 0;

/** The first seven verbs' rule, and the clipping mask's: outside an edit
 *  context, on a selection. */
export const onSelectedObjects = (state: unknown): boolean =>
  notInsideAnEditContext(state) && hasSelection(state);

/** Lock and Hide: outside text and point editing, on a selection. */
export const onSelectionOutsidePathEdit = (state: unknown): boolean =>
  objectVerbApplies(state) && hasSelection(state);

/** Delete and nudge: where the keys are the object's, on a selection. */
export const onSelectionWhereKeysApply = (state: unknown): boolean =>
  objectKeysApply(state) && hasSelection(state);

/** The slices of `PagedEditor` the delete + nudge guards read. Read
 *  structurally (every member optional) so the predicates stay total
 *  against a partial handle — a standalone mount, a test. */
interface KeyOwnerState {
  editContext?: unknown;
  contentSelection?: { contentSelection?: unknown } | null;
  selection?: {
    pathEditMode?: boolean;
    selectedAnchors?: readonly number[];
  } | null;
  tool?: { effectiveTool?: string } | null;
  toolSettings?: {
    getValue?: (toolId: string, key: string) => unknown;
  } | null;
  overlaySignals?: { toolPreview?: unknown; marqueeRect?: unknown } | null;
  interactions?: {
    current(): { transient?: boolean } | null;
  } | null;
}

/**
 * Delete and nudge act on the OBJECT. They do not apply while the user
 * is working INSIDE one, where the same keys mean something else:
 *
 *  · inside a plugin edit context (a modal session is one) — the first
 *    seven verbs' rule, and the context's own `onContentKey` gets
 *    Backspace;
 *  · with a text caret — Backspace deletes a character and the arrows
 *    move the caret (`useTextEditing`), and that listener does not stop
 *    Backspace from propagating, so without this the frame would go
 *    with the character;
 *  · in path-edit mode — the points are what the user works on. Delete and
 *    the nudges ask `objectKeysApply` instead: they are the object's until
 *    a point is chosen.
 *
 * On the COMMAND and the MENU ITEM as well as the keys, so the menu
 * greys and the palette hides where the keys go quiet: "Delete" on the
 * Object menu while typing would be a verb aimed at a different thing
 * than the one the user is looking at.
 */
export const objectVerbApplies = (state: unknown): boolean => {
  const s = state as KeyOwnerState | null;
  return (
    notInsideAnEditContext(s) &&
    s?.contentSelection?.contentSelection == null &&
    !s?.selection?.pathEditMode
  );
};

/** Where Delete and the arrows are the object's: as `objectVerbApplies`,
 *  and while its points are edited as long as none is chosen — from then on
 *  Backspace removes the chosen ANCHOR (`usePathEditMode`). */
export const objectKeysApply = (state: unknown): boolean => {
  const s = state as KeyOwnerState | null;
  return (
    notInsideAnEditContext(s) &&
    s?.contentSelection?.contentSelection == null &&
    !(
      s?.selection?.pathEditMode &&
      (s.selection.selectedAnchors?.length ?? 0) > 0
    )
  );
};

/** Is a press held on the canvas? The keys are its own then. (A loaded
 *  cursor is a mode, not a press.) */
const pressHeld = (s: KeyOwnerState | null): boolean => {
  const session = s?.interactions?.current();
  return session != null && session.transient !== true;
};

/** The Page tool's id (`@paged-media/tools`), spelled here rather than
 *  imported: this module stays type-only so its pure half runs in Node. */
const PAGE_TOOL_ID = "paged.tool.page";
/** The Artboard tool's (engine ADR 1011): its Delete removes the
 *  selected artboard. */
const ARTBOARD_TOOL_ID = "paged.tool.artboard";

/** The Mesh tool and the Gradient Swatch tool (same reason). */
const MESH_TOOL_ID = "paged.tool.mesh";
const GRADIENT_SWATCH_TOOL_ID = "paged.tool.gradientSwatch";

/** The Pen's (same reason). */
const PEN_TOOL_ID = "paged.tool.pen";

/** Is the Pen drawing a path? Its bar says how many points it has. */
const penDraws = (s: KeyOwnerState | null): boolean =>
  s?.tool?.effectiveTool === PEN_TOOL_ID &&
  s.toolSettings?.getValue?.(PEN_TOOL_ID, "path") != null;

/** True while the tool in hand takes Backspace/Delete for its own parts:
 *  the Page tool (the armed page), the Artboard tool (the selected
 *  artboard), the Pen while it draws (the last point; the selection is the
 *  path drawn before), the Mesh tool (the selected mesh
 *  point) and the Gradient Swatch tool in a freeform mode (the selected
 *  gradient point; WP7.2). */
function toolOwnsDeleteKeys(s: KeyOwnerState | null): boolean {
  const tool = s?.tool?.effectiveTool;
  if (penDraws(s)) return true;
  if (
    tool === PAGE_TOOL_ID ||
    tool === ARTBOARD_TOOL_ID ||
    tool === MESH_TOOL_ID
  )
    return true;
  if (tool !== GRADIENT_SWATCH_TOOL_ID) return false;
  const mode = s?.toolSettings?.getValue?.(GRADIENT_SWATCH_TOOL_ID, "mode");
  return mode === "freeformPoints" || mode === "freeformLines";
}

/**
 * The Backspace/Delete KEYS, on top of `objectKeysApply`: while a press is
 * held they do nothing to what it drags, and while the
 * Page tool (or the Artboard tool) is in hand those keys delete the armed
 * PAGE (its `onKey`),
 * and one press must not take a page and the selected frames with it.
 * The Mesh tool and the freeform Gradient tool remove their selected
 * point with them, under the same rule (`toolOwnsDeleteKeys`).
 * Keys only — choosing Object ▸ Delete from the menu with such a tool
 * active is unambiguous and still runs.
 */
export const deleteKeyApplies = (state: unknown): boolean =>
  objectKeysApply(state) &&
  !pressHeld(state as KeyOwnerState | null) &&
  !toolOwnsDeleteKeys(state as KeyOwnerState | null);

/** The tools whose marks stand on the canvas with nothing being drawn: the
 *  reference point, the page's outline, the gradient's line, the pivot. */
const TOOLS_WITH_STANDING_MARKS: ReadonlySet<unknown> = new Set([
  PAGE_TOOL_ID,
  GRADIENT_SWATCH_TOOL_ID,
  "paged.tool.freeTransform",
  "paged.tool.rotate",
  "paged.tool.scale",
  "paged.tool.shear",
]);

/**
 * The ARROW keys, on top of `objectKeysApply`: while a press is held, a
 * tool is drawing (its preview is up) or a marquee is open, the arrows
 * belong to that drag — the Rectangle tool grids its frame with them,
 * and says so ("the selection doesn't nudge while we gridify"). While the
 * Pen draws, the selection is the path drawn before.
 */
export const nudgeKeyApplies = (state: unknown): boolean => {
  const s = state as KeyOwnerState | null;
  const signals = s?.overlaySignals;
  return (
    objectKeysApply(state) &&
    !penDraws(s) &&
    !pressHeld(s) &&
    (signals?.toolPreview == null ||
      TOOLS_WITH_STANDING_MARKS.has(s?.tool?.effectiveTool)) &&
    signals?.marqueeRect == null
  );
};

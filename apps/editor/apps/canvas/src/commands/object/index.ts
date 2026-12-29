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

// `paged.object.*` — the structural object command layer.
//
// WHY THIS LIVES IN THE EDITOR AND NOT IN A PLUGIN. Basic object
// operations are what plugins BUILD ON, so they belong to the host.
// Group / Ungroup / Select parent group used to exist only inside
// paged.draw (`media.paged.draw.command.*`), which meant a user without
// the vector plugin loaded could not group — although `CreateGroup` /
// `DissolveGroup` have been wire ops the whole time. Arrange did not
// exist at all: the editor's entire command set was Undo, Redo, Open
// PDF, Save As IDML and four zoom verbs. These seven verbs close both
// gaps, and paged.draw's three structural commands were retired so
// there is exactly ONE implementation of each.
//
// THE ENGINE WORKS OUT WHAT A VERB DOES (engine ADR 1528). Arrange, Delete
// and the moves each send one operation on the selected items:
// `arrangeItems`, `deleteItems`, `transformItems`. It reads the items when
// it applies, so nothing is planned here from a copy of the document, and a
// script or the command line does the same thing with the same call. What
// stays here is what only the editor knows: the selection, the edit
// context, and how a refusal is said. Six facts:
//
//  1. ARRANGE CANNOT REPARENT, AND IS WITHIN A LAYER. Bring to front on a
//     grouped item brings it to the front OF ITS GROUP. The renderer sorts
//     by `ItemLayer` before it paints, so an item cannot be lifted above
//     one on a higher layer — InDesign's model, where crossing layers is a
//     different gesture. The z table still changes; nothing moves on the
//     canvas. When the document carries more than one layer we say so
//     through `report` rather than letting the user discover it.
//
//  2. `client.mutate` NEVER REJECTS. A refusal arrives as a resolved
//     `WorkerToMain` of kind `mutationFailed`, so a bare `.catch`
//     swallows exactly the loud rejection this design exists to give.
//     Every call site here inspects the reply.
//
//  3. A GROUP IS DELETED WITH ITS MEMBERS, a member on its own (the group
//     keeps the others), and a group the delete empties goes too. One undo
//     brings all of it back under its own ids.
//
//  4. A MOVE IS A TRANSFORM WRITE, NEVER A BOUNDS WRITE. A page item's
//     `ItemTransform` is the last step into spread space, so moving it
//     moves a rectangle, a rotated rectangle, a text frame, a line and a
//     pen path identically, content and all, and re-paginates nothing.
//     The readouts follow it: Properties ▸ Bounds and Transform ▸ X/Y
//     compose the transform (`panels/geometry/page-position.ts`), and a
//     typed X/Y moves through `moveItems` below — this same write.
//
//  5. A FRAME'S PASTED-IN CONTENT MOVES WITH IT here, although it keeps a
//     spread-space transform of its own and `moveFrame` alone moves the
//     mask over content that stays: the operation takes it along.
//
//  6. THE HOST HAS NO UNDO COALESCING for a key held down, so a nudge is
//     one undo step per engine round trip — see `nudgeSelection`.
//
// MAKE / RELEASE CLIPPING MASK joined last. Illustrator's rule: with
// two or more objects selected the TOPMOST is the clipping path and the
// rest become its content. Three measured facts:
//
//  7. A CLIPPING MASK IS A CLIP GROUP (engine ADR 1010). `createGroup
//     { memberIds, clip: true }` groups the selection and makes its
//     top-most member the clipping path: the others paint inside its
//     outline, and the path paints nothing of its own. The path must be
//     a rectangle, an ellipse or a path (the engine refuses anything
//     else, and a path that holds pasted-in content); the content may be
//     anything a group may hold, groups included. One op, one undo step.
//
//  8. THE TREE LISTS WHAT A FRAME HOLDS. Since engine ADR 1010 the scene
//     tree lists a container's pasted-in children under it, and marks a
//     clip group's row `clip: true` (its last child is the path). Release
//     and Edit contents read the tree.
//
//  9. RELEASE DISSOLVES THE CLIP GROUP: its members come back in place,
//     in order, the former path on top (Illustrator's Release). Content
//     pasted into a frame (InDesign's paste-into, a script, an older
//     editor's clipping mask) is released with `releaseFrom`, which has
//     no slot argument — the engine appends to the spread's list — so
//     each one is followed by a `reorderElement { index }` that puts it
//     directly BENEATH its frame, in the order it held inside. Where the
//     frame is inside a group the content lands beneath that group
//     instead: a reorder cannot reparent (fact 1). See `releasePlan`.

export {
  type ArrangeTarget,
  NUDGE_LARGE_STEP_PT,
  NUDGE_STEP_PT,
  type NudgeDirection,
  OBJECT_DIAGNOSTIC_SOURCE,
  PAGED_OBJECT_BRING_FORWARD,
  PAGED_OBJECT_BRING_TO_FRONT,
  PAGED_OBJECT_DELETE,
  PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
  PAGED_OBJECT_GROUP,
  PAGED_OBJECT_HIDE,
  PAGED_OBJECT_LOCK,
  PAGED_OBJECT_MAKE_CLIPPING_MASK,
  PAGED_OBJECT_NUDGE_DOWN,
  PAGED_OBJECT_NUDGE_DOWN_LARGE,
  PAGED_OBJECT_NUDGE_LEFT,
  PAGED_OBJECT_NUDGE_LEFT_LARGE,
  PAGED_OBJECT_NUDGE_RIGHT,
  PAGED_OBJECT_NUDGE_RIGHT_LARGE,
  PAGED_OBJECT_NUDGE_UP,
  PAGED_OBJECT_NUDGE_UP_LARGE,
  PAGED_OBJECT_RELEASE_CLIPPING_MASK,
  PAGED_OBJECT_SELECT_PARENT_GROUP,
  PAGED_OBJECT_SEND_BACKWARD,
  PAGED_OBJECT_SEND_TO_BACK,
  PAGED_OBJECT_SHOW_ALL_ON_SPREAD,
  PAGED_OBJECT_UNGROUP,
  PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
} from "./ids";
export { type ObjectCommandDeps, type ObjectReport } from "./deps";
export { asOneMutation, refusalOf } from "./report";
export {
  type PageItemId,
  describeElement,
  elementKey,
  groupMembersOf,
  isPageItem,
  parentGroupOf,
  treePlaces,
  zSlots,
} from "./plans/tree";
export { moveItems, nudgeDelta } from "./plans/move";
export {
  type ClipPlan,
  canClipBy,
  clipGroupContent,
  clipGroupFor,
  clipPlan,
  pastedInContentOf,
} from "./plans/clip";
export { type ClipRelease, releasePlan } from "./plans/release";
export { arrangeSelection } from "./run/arrange";
export {
  groupSelection,
  selectParentGroup,
  ungroupSelection,
} from "./run/group";
export { deleteSelection } from "./run/delete";
export {
  hideSelection,
  leavesOf,
  lockSelection,
  showAllOnSpread,
  unlockAllOnSpread,
} from "./run/flags";
export { nudgeSelection } from "./run/nudge";
export {
  editClippingContents,
  makeClippingMask,
  releaseClippingMask,
} from "./run/clip";
export { deleteKeyApplies, nudgeKeyApplies, objectVerbApplies } from "./when";
export { type ObjectCommandHandlers, buildObjectCommands } from "./commands";
export { OBJECT_MENU_ITEMS } from "./menu";
export { OBJECT_KEYBINDINGS } from "./keys";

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
// Four measured facts shape the code below; each is load-bearing.
//
//  1. ARRANGE RIDES `reorderElement { elementId, to }` (protocol 59)
//     with the four RELATIVE verbs, never `{ index }`. The verbs are
//     evaluated against the order the engine holds AT APPLY TIME, so a
//     concurrent insert cannot make them restack the wrong item. The
//     absolute form is the honest shape for a layers-panel DRAG (the
//     schema-panel renderer uses it, and an out-of-range index is
//     REFUSED, not clamped) — it is the wrong shape for a menu verb.
//
//  2. `reorderElement` CANNOT REPARENT. The engine derives the sibling
//     list from where the node already is (spread `frames_in_order`,
//     `Group::members`, or a container's nested children), so a reorder
//     structurally cannot leave a group. That is by design — there is
//     deliberately no parent argument here, and Bring to front on a
//     grouped item brings it to the front OF ITS GROUP.
//
//  3. ARRANGE IS WITHIN A LAYER. The renderer sorts `frames_in_order`
//     by `ItemLayer` before it paints, so bring-to-front cannot lift an
//     item above one on a higher layer — InDesign's model, where
//     crossing layers is a different gesture. The op still applies and
//     the z table still changes; nothing moves on canvas. When the
//     document carries more than one layer we say so through `report`
//     rather than letting the user discover it.
//
//  4. `client.mutate` NEVER REJECTS. A refusal arrives as a resolved
//     `WorkerToMain` of kind `mutationFailed`, so a bare `.catch`
//     swallows exactly the loud rejection this design exists to give.
//     Every call site here inspects the reply.
//
// Multi-selection preserves RELATIVE ORDER — see `arrangePlan`.
//
// DELETE AND NUDGE joined later, for the same reason the first seven
// exist: until then the editor could not delete an object or move one
// with the arrow keys at all. `deleteFrame` was called by no editor
// source, and Backspace was handled only by text editing, path-edit
// mode and the page tool. Five more measured facts shape them; each
// was read off the engine before a line was written.
//
//  5. A GROUP IS NOT A FRAME. `deleteFrame { frameId }` resolves its id
//     against the spread's five leaf lists and refuses anything else
//     ("Mutation::DeleteFrame"). A group dies by `dissolveGroup` plus a
//     `deleteFrame` per leaf, in ONE batch — and one undo brings the
//     group back under its own id with its members in order.
//
//  6. A MEMBER OF A GROUP IS DELETED ON ITS OWN. Up to
//     engine 0.64 `deleteFrame` did not renumber group member tables
//     (engine-findings §10): deleting a member, or any OLDER item of the
//     same kind, left a surviving group pointing at its neighbours, so
//     this layer refused the member case and read the member tables back
//     after every other delete, undoing it on a difference. 0.65 fixed
//     the renumbering (core 4fa48f1), and the read-back went with it: a
//     delete below a group is an ordinary delete (AC-OBJ-18), and so is
//     a member delete (AC-OBJ-17): the group keeps its other members.
//     Deleting EVERY member one by one would leave an empty `group:<id>`
//     in the tree (measured on 0.66.0), whose undo paged.draw pinned as
//     incomplete — so a group the delete empties is dissolved in the
//     same batch (fact 5's shape). See `deletePlan`.
//
//  7. NUDGE IS A TRANSFORM WRITE, NEVER A BOUNDS WRITE. A page item's
//     `ItemTransform` is the last step into spread space, so adding the
//     step to its translation moves a rectangle, a rotated rectangle, a
//     text frame, a line and a pen path identically, content and all —
//     rigid by construction. `moveFrame` is that whole-transform write
//     by name (the engine maps it to `SetProperty { FrameTransform }`),
//     and it is display geometry: no re-pagination, unlike a resize.
//
//     `frameBounds` is the other candidate, and it is what the engine's
//     own translate GESTURE commits for an un-rotated item. It is not
//     correct for every kind, on two counts, both measured: it lives in
//     the item's INNER space, so on a rotated frame it moves along the
//     rotated axes (the gesture itself switches to the transform
//     there); and up to engine 0.64, on a line or a pen path it moved
//     the box and left the anchors where they were, so a dragged line
//     snapped back (engine-findings §14, fixed in the GESTURE by 0.65,
//     core 91bafcc — a plain `frameBounds` write still moves only the
//     box). For a plain rectangle the two writes paint the same pixels.
//
//     The readouts follow it: Properties ▸ Bounds and Transform ▸ X/Y
//     compose the transform (`panels/geometry/page-position.ts`), and a typed
//     X/Y moves through `translationPlan` below — this same write.
//
//  8. A GROUP MOVES ONLY THROUGH `setGroupTransform`. Its members hold
//     ABSOLUTE transforms, and that op is the one that rebases them.
//     `setElementProperty { frameTransform }` on a group id is accepted
//     and moves nothing — it rewrites the group's stored matrix and
//     leaves every member where it was. `moveFrame` on a group id is
//     refused. So a nudge reads which kind it holds and picks the op.
//
//  9. THE HOST HAS NO UNDO COALESCING. The undo log has no merge-with-
//     previous; `batch` needs its ops up front; the only many-updates-
//     one-commit path is a pointer GESTURE session, which is exclusive,
//     needs an end signal the keybinding registry does not deliver, and
//     commits a bounds write for an un-rotated box. So a nudge is one
//     undo step per engine round trip — see `nudgeSelection` for what
//     that means under key repeat.
//
// MAKE / RELEASE CLIPPING MASK joined last. Illustrator's rule: with
// two or more objects selected the TOPMOST is the clipping path and the
// rest become its content. Four measured facts:
//
// 10. A CLIPPING MASK IS A CLIP GROUP (engine ADR 1010). `createGroup
//     { memberIds, clip: true }` groups the selection and makes its
//     top-most member the clipping path: the others paint inside its
//     outline, and the path paints nothing of its own. The path must be
//     a rectangle, an ellipse or a path (the engine refuses anything
//     else, and a path that holds pasted-in content); the content may be
//     anything a group may hold, groups included. One op, one undo step.
//     Up to engine ADR 1010 Make pasted each content item into the path
//     (B-18), which refused groups and grouped items.
//
// 11. THE TREE LISTS WHAT A FRAME HOLDS. Since engine ADR 1010 the scene
//     tree lists a container's pasted-in children under it, and marks a
//     clip group's row `clip: true` (its last child is the path). So
//     Release, Edit contents, Delete and Nudge read the tree; the object
//     layer kept its own index of pasted-in content before, because no
//     read listed it.
//
// 12. RELEASE DISSOLVES THE CLIP GROUP: its members come back in place,
//     in order, the former path on top (Illustrator's Release). Content
//     pasted into a frame (InDesign's paste-into, a script, an older
//     editor's clipping mask) is released with `releaseFrom`, which has
//     no slot argument — the engine appends to the spread's list — so
//     each one is followed by a `reorderElement { index }` that puts it
//     directly BENEATH its frame, in the order it held inside. Where the
//     frame is inside a group the content lands beneath that group
//     instead: a reorder cannot reparent (fact 2). See `releasePlan`.
//
// 13. A FRAME'S PASTED-IN CONTENT DOES NOT MOVE WITH IT. Nested children
//     keep spread-space transforms, so `moveFrame` on the container — and
//     the engine's own drag — move the MASK over content that stays where
//     it was (§16). So Nudge moves each child by the same step (a group
//     child by its own `setGroupTransform`). A clip group is a group and
//     moves whole. Delete leaves the content to the engine, which removes
//     it with its container (0.65+; a pasted-in group too since ADR 1010).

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
  type ZSlot,
  describeElement,
  elementKey,
  groupMembersOf,
  isPageItem,
  parentGroupOf,
  treePlaces,
  zSlots,
} from "./plans/tree";
export { arrangePlan } from "./plans/arrange";
export { type DeletePlan, deletePlan } from "./plans/delete";
export {
  type Affine,
  type TranslationClient,
  type TranslationPlan,
  nudgeDelta,
  nudgeTargets,
  ownTransformOf,
  stepInParentFrame,
  translated,
  translationPlan,
} from "./plans/translation";
export {
  type ClipPlan,
  canClipBy,
  clipGroupContent,
  clipGroupFor,
  clipPlan,
  clippedContent,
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

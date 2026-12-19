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

// The Direct Layout control bar (editor ADR 1254), its components and its
// model (the allocator and its part in the workspace allocator, the
// contexts, entries and stored arrangement), a subpath of its own: the
// barrel (`@paged-media/shell`) is in the editor's first load, and a module
// it re-exports is loaded with it whether or not the first paint draws it.
// The bar's shared style preview (09.20) is here for the same reason.
// Only modules that load on demand import it: the Control panel's Customize
// and the host's controls (the editor app's lazy-panels.tsx and
// control-bar/host-controls.tsx). The Direct Layout body, itself loaded on
// demand, imports the bar directly.

export {
  ControlBar,
  CustomizeBar,
  type ControlBarProps,
} from "./chrome/control-bar/ControlBar";
export { BarTarget, countWords } from "./chrome/control-bar/BarTarget";
// The bar's property field, for a host control that draws more around it
// (the leading's baseline bracket, CB-2b).
export { BarPropertyField } from "./chrome/control-bar/BarField";
// A text frame's place in its story's flow (09.13, 09.14).
export { useFrameFlow } from "./chrome/control-bar/frame-flow";
export { SharedStylePreview } from "./chrome/style-review/SharedStylePreview";
// The fields a tool's bar shows for its values (editor ADR 1255).
export { shownToolOptions } from "./tools/tool-options";
export {
  publishWorkspaceBar,
  workspaceBarOf,
  workspaceBarStoreOf,
  type BarAllocationInput,
  type WorkspaceBar,
} from "./chrome/control-bar/bar-allocation";
// The bar's pure allocator.
export {
  allocateBar,
  barFrozen,
  type BarCollapse,
  type BarEntry,
  type BarLayout,
  type BarLayoutInput,
  type BarMode,
} from "./chrome/control-bar/bar-layout";
export { appliesIn } from "./registries/controls";
export {
  BAR_CONTEXT,
  LAYOUT_CONTEXT,
  modeContext,
  resolveBarContexts,
  toolContext,
  useBarContexts,
  type BarContextInput,
  type BarContexts,
} from "./chrome/control-bar/contexts";
export {
  barArrangementOf,
  moveEntry,
  offeredPrefs,
  orderBar,
  parseBarArrangement,
  pinControl,
  pinEntryId,
  PROPERTY_PIN,
  propertyPinId,
  resetBar,
  unpinControl,
  useBarPrefs,
  type BarArrangement,
  type ContextBarPrefs,
  type PinNote,
} from "./chrome/control-bar/bar-arrangement";
export {
  adaptLegacyGroup,
  applicableControls,
  barEntryOf,
  barGroupViews,
  controlWidth,
  type BarGroupView,
  type BarOffer,
} from "./chrome/control-bar/bar-entries";

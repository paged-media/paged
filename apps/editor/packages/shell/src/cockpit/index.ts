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

// The work area and what the rest of the editor reaches of it: the docks'
// doors, the panel host, the page navigation and the workspace's
// preferences. The arrangement around it is layout/direct/.

export {
  CockpitStateBridge,
  cockpitActionsOf,
  useCockpitActions,
  type CockpitActions,
  useCockpitState,
  useOptionalCockpitState,
  type CockpitState,
} from "./cockpit-state-context";
export { PanelHost } from "./PanelHost";
export { PANEL_RENAMES } from "./cockpit-persistence";
export {
  groupSpreads,
  isIdLikeLabel,
  type SpreadEntry,
} from "./spread-grouping";
export {
  navigateToPages,
  setCockpitPageNavigator,
  usePageNavigation,
  type PageNavigator,
} from "./cockpit-navigation";
export {
  CANVAS_MIN_WORKING_PX,
  DOCK_DEFAULT_PX,
  DOCK_MAX_PX,
  DOCK_MIN_PX,
  type DockId,
} from "./dock-sizing";
export {
  ADAPTIVE_WORKSPACE_COMMAND,
  isAdaptiveWorkspace,
  setAdaptiveWorkspace,
  useAdaptiveWorkspace,
} from "./adaptive-workspace";
export {
  FOCUS_WORKSPACE_COMMAND,
  isFocusWorkspace,
  setFocusWorkspace,
  useFocusWorkspace,
} from "./focus-workspace";

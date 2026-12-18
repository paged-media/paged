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

// The Zoom tool's bar (Direct Layout 09.36, editor ADR 1255): the zoom,
// the screen mode and the soft proof, the view's controls, where the tool
// in hand is the view's. The same components as the rail's foot and the
// mode switcher: one zoom, one screen mode, one proof, reached from two
// places. Screen mode and soft proof stay separate controls.

import { useStrings } from "@paged-media/strings";
import { useEffect, type ReactNode } from "react";

import type {
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";

import { useRegistries } from "../../state/registries-context";
import { ScreenModeSelector } from "../ScreenModeSelector";
import { SoftProofToggle } from "../SoftProofToggle";
import { ZoomControl } from "../ZoomControl";
import { VIEW_TOOL } from "../messages";
import { toolContext } from "./contexts";

/** The tool whose bar holds the view's controls. */
export const ZOOM_TOOL_ID = "paged.tool.zoom";

/** The id of the Zoom tool's view group. */
export const VIEW_TOOL_GROUP = "paged.toolView.zoom";

/** The Zoom tool's view group and its controls. Pure. */
export function viewToolContributions(words: {
  group: string;
  zoom: string;
  view: string;
  proof: string;
}): { group: ControlGroupContribution; controls: ControlContribution[] } {
  const contexts = [toolContext(ZOOM_TOOL_ID)];
  const group: ControlGroupContribution = {
    id: VIEW_TOOL_GROUP,
    label: words.group,
    contexts,
    order: 20,
    priority: 75,
    collapse: "label",
  };
  const control = (
    key: string,
    label: string,
    type: ControlContribution["type"],
    minWidth: number,
    render: () => ReactNode,
  ): ControlContribution => ({
    id: `${VIEW_TOOL_GROUP}.${key}`,
    label,
    contexts,
    group: group.id,
    type,
    minWidth,
    priority: 70,
    render,
  });
  return {
    group,
    controls: [
      control("zoom", words.zoom, "custom", 88, () => (
        <ZoomControl side="bottom" />
      )),
      control("view", words.view, "select", 40, () => (
        <ScreenModeSelector placement="below" />
      )),
      control("proof", words.proof, "toggle", 40, () => <SoftProofToggle />),
    ],
  };
}

/** Registers the Zoom tool's view controls with the bar (once per editor). */
export function useViewToolControls(): void {
  const registries = useRegistries();
  const strings = useStrings();
  const words = {
    group: strings.t(VIEW_TOOL.group),
    zoom: strings.t(VIEW_TOOL.zoom),
    view: strings.t(VIEW_TOOL.view),
    proof: strings.t(VIEW_TOOL.proof),
  };
  const { group: g, zoom, view, proof } = words;
  useEffect(() => {
    // A second bar of the same editor finds them registered: one set.
    if (registries.controlGroups.get(VIEW_TOOL_GROUP)) return;
    const made = viewToolContributions({ group: g, zoom, view, proof });
    const disposables = [
      registries.controlGroups.register(made.group),
      ...made.controls.map((c) => registries.controls.register(c)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, g, zoom, view, proof]);
}

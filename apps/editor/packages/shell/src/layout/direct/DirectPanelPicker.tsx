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

// The All panels picker (chrome/PanelPicker.tsx, the brief's 07.01) in the
// Direct Layout body: where each panel is ("Right dock · Swatches group",
// "· hidden" while its dock or group is closed or hidden by a narrow
// window), and how choosing one opens it. An open panel's existing tab is
// shown (its dock and group open again) and focused, never a second tab;
// a closed panel joins the group whose "+" opened the picker, else its
// usual place.

import { useStrings } from "@paged-media/strings";

import { PanelPicker } from "../../chrome/PanelPicker";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useDirectLayout } from "./direct-layout-state";
import { dockCollapseId, locate, type LayoutGroup } from "./layout-model";
import { DL } from "./messages";

export function DirectPanelPicker() {
  const strings = useStrings();
  const layout = useDirectLayout();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const shows = (id: string) =>
    panels.get(id) !== undefined && features.allows("panel", id);
  const title = (id: string) => panels.get(id)?.title ?? id;
  const { workspace } = layout;
  const { collapsed, autoCollapsed } = layout.layout;
  const hidden = (id: string) =>
    collapsed.includes(id) ||
    (autoCollapsed.includes(id) && !layout.keptOpen.includes(id));
  // A group is named by its first panel (as Move panel… names it).
  const nameOf = (g: LayoutGroup) =>
    title(g.tabs.map((t) => t.id).find(shows) ?? g.tabs[0]?.id ?? "");
  const groupById = (id: string): LayoutGroup | null => {
    for (const d of Object.values(workspace.docks))
      for (const g of d.groups) if (g.id === id) return g;
    return null;
  };

  return (
    <PanelPicker
      locationOf={(id) => {
        const at = shows(id) ? locate(workspace, id) : null;
        if (!at) return null;
        const away = hidden(dockCollapseId(at.dock)) || hidden(at.group.id);
        const words =
          at.dock === "left"
            ? away
              ? DL.locationLeftHidden
              : DL.locationLeft
            : away
              ? DL.locationRightHidden
              : DL.locationRight;
        return strings.t(words, { group: nameOf(at.group) });
      }}
      choose={(id, group) => {
        if (locate(workspace, id) || group === null || !groupById(group))
          layout.reveal(id);
        else layout.add(group, id);
      }}
      groupName={(group) => {
        const g = groupById(group);
        return g ? nameOf(g) : group;
      }}
    />
  );
}

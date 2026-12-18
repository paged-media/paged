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

// A family of panels (Direct Layout PN-2): panels the brief files under one
// heading ("References → Bookmarks", "Check → Findings") that stay separate
// registrations, each with its own id, its own Window row and its own saved
// place. Over each member a tab row names the family's members; choosing
// another shows that panel where this one was (it opens, this one closes),
// so the family reads as one browser. A member the editor does not offer
// (not registered, or a profile switches it off) has no tab.
//
// A member renders `<FamilyTabs>` at its top. A host that shows the
// members inside itself (the Check workspace) passes its own `onChoose`.

import {
  cockpitActionsOf,
  useEditorScope,
  useRegistries,
  useRegistryView,
} from "@paged-media/shell";
import { Tab, TabList } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

/** One member: the panel and its short name inside the family. */
export interface FamilyMember {
  readonly panel: string;
  /** A message key (`defineMessages`). */
  readonly label: string;
}

export interface PanelFamily {
  /** Stable, for tests and the row's `data-panel-family`. */
  readonly id: string;
  /** The row's accessible name: a message key. */
  readonly label: string;
  readonly members: readonly FamilyMember[];
}

/** The members the editor offers now, in the family's order. */
export function useFamilyMembers(family: PanelFamily): FamilyMember[] {
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  return family.members.filter(
    (m) =>
      panels.get(m.panel) !== undefined && features.allows("panel", m.panel),
  );
}

/** The family's tab row, `current` selected. Without `onChoose`, another
 *  member opens where this one was and this one closes. */
export function FamilyTabs({
  family,
  current,
  onChoose,
}: {
  family: PanelFamily;
  current: string;
  onChoose?: (panel: string) => void;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const members = useFamilyMembers(family);
  if (members.length < 2) return null;
  const choose =
    onChoose ??
    ((panel: string) => {
      const actions = cockpitActionsOf(scope);
      actions.openPanel?.(panel);
      actions.closeTab?.(current);
    });
  return (
    <TabList
      label={strings.t(family.label)}
      data-panel-family={family.id}
      className="flex gap-1 overflow-x-auto px-3 pt-2"
      style={{ scrollbarWidth: "none", flex: "none" }}
    >
      {members.map((m) => {
        const selected = m.panel === current;
        return (
          <Tab
            key={m.panel}
            selected={selected}
            data-family-member={m.panel}
            onClick={() => {
              if (!selected) choose(m.panel);
            }}
            style={{
              height: 26,
              padding: "0 9px",
              borderRadius: "var(--radius-md)",
              border: "none",
              background: selected ? "var(--pg-selected-ref)" : "transparent",
              color: selected ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
              fontSize: 12,
              fontWeight: selected ? 600 : 500,
              whiteSpace: "nowrap",
              cursor: selected ? "default" : "pointer",
            }}
          >
            {strings.t(m.label)}
          </Tab>
        );
      })}
    </TabList>
  );
}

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

// The Check workspace (Direct Layout PN-2; the brief's chapters 19 and 21):
// it replaces Prepress. One place for what a publication is checked
// against and what the checks found, as tabs over panels that keep their
// own registrations (each also opens alone from the Window menu):
//
//   Overview  paged.publication-health   (21.06: issues first)
//   Findings  paged.preflight            (21.09: the check-result store)
//   Rules     paged.publication-contract (21.10)
//   Plates    paged.separations          (21.11)
//   Inks      paged.ink-manager          (19.08)
//   Import    paged.import-report        (22.04)
//
// The tab on show is the editor's (`showCheckTab`), so a route that leads
// to a finding or a rule can open the workspace on it. It opens on Findings,
// the check results Prepress opened on.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  PanelHost,
  scoped,
  useEditorScope,
  type EditorScope,
} from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import {
  FamilyTabs,
  useFamilyMembers,
  type PanelFamily,
} from "../../panel-family";

const M = defineMessages("app.checkWorkspace", {
  tabs: "Check",
  overview: "Overview",
  findings: "Findings",
  rules: "Rules",
  plates: "Plates",
  inks: "Inks",
  import: "Import",
});

/** The Check workspace's panel id. */
export const CHECK_PANEL = "paged.check";

/** The workspace's tabs, in the brief's order. */
export const CHECK_FAMILY: PanelFamily = {
  id: "check",
  label: M.tabs,
  members: [
    { panel: "paged.publication-health", label: M.overview },
    { panel: "paged.preflight", label: M.findings },
    { panel: "paged.publication-contract", label: M.rules },
    { panel: "paged.separations", label: M.plates },
    { panel: "paged.ink-manager", label: M.inks },
    { panel: "paged.import-report", label: M.import },
  ],
};

const SHOWN = scoped("checkWorkspaceTab", () =>
  createValueStore<string>("paged.preflight"),
);

/** Show the Check workspace's tab for `panel` (a member's id). */
export function showCheckTab(scope: EditorScope, panel: string): void {
  if (CHECK_FAMILY.members.some((m) => m.panel === panel))
    scope.get(SHOWN).set(panel);
}

export function CheckWorkspacePanel() {
  const scope = useEditorScope();
  const store = scope.get(SHOWN);
  const chosen = useSyncExternalStore(store.subscribe, store.get, store.get);
  const members = useFamilyMembers(CHECK_FAMILY);
  // A tab the editor does not offer (a profile, a build) falls back to the
  // first one it does.
  const shown = members.some((m) => m.panel === chosen)
    ? chosen
    : (members[0]?.panel ?? null);
  return (
    <div
      data-check-workspace={shown ?? ""}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
      }}
    >
      {shown && (
        <FamilyTabs
          family={CHECK_FAMILY}
          current={shown}
          onChoose={(panel) => store.set(panel)}
        />
      )}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {shown && <PanelHost key={shown} id={shown} />}
      </div>
    </div>
  );
}

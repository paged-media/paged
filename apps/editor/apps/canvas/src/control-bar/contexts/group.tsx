/*
 * This file is part of paged (https://paged.media).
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

// The control bar for a group and inside one (CB-2a).
//
//   paged.layout.group   one group (09.09): its name, how many objects it
//                        holds, the box it covers, Transform…, Enter group
//                        (the editing scope: nothing in the document
//                        changes) and Ungroup (the document: an undo step),
//                        labelled and keyed apart
//   paged.layout.nested  an item inside an entered group (09.10): the trail
//                        to it, the nearest parent kept and the earlier
//                        ones folded, "Up to <parent>", which space X and Y
//                        are measured in (the page's), and Exit to the
//                        layout, which leaves every group and selects the
//                        outermost one without ungrouping anything
//
// The entered path is the selection's (`activeGroupPath`, editor ADR 1214):
// the canvas's double-click, Escape and the breadcrumb move along the same
// one.

import type { ElementId, SceneTreeNode } from "@paged-media/client";
import {
  useCanvasClient,
  useRegistries,
  useSelection,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";

import { usePagePosition } from "../../panels/geometry/page-position";
import { BarButton, BarReadout } from "./kit";
import { useDocumentRead, useItemNames, useSelect } from "./reads";
import { HC, OB } from "./messages";
import { OpenTransform, TRANSFORM_PANEL } from "./selection";
import { barContribution, type BarContribution } from "./types";

const GROUP = [BAR_CONTEXT.group] as const;
const NESTED = [BAR_CONTEXT.nested] as const;

const groupRef = (id: string) => ({ kind: "group", id }) as ElementId;
const sameId = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** A group's direct members, from the scene tree. */
export function membersOf(
  tree: readonly SceneTreeNode[],
  group: ElementId,
): readonly SceneTreeNode[] | null {
  for (const node of tree) {
    if (node.id && sameId(node.id, group)) return node.children ?? [];
    const inner = membersOf(node.children ?? [], group);
    if (inner) return inner;
  }
  return null;
}

function selectedGroup(ids: readonly ElementId[]): ElementId | null {
  return ids.length === 1 && ids[0]!.kind === "group" ? ids[0]! : null;
}

// ── 09.09 ────────────────────────────────────────────────────────────

function GroupName() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const group = selectedGroup(elementSelection);
  const [name] = useItemNames(group ? [group] : [], strings.t(OB.groupName));
  return <BarReadout testId="group-name">{name ?? "—"}</BarReadout>;
}

function GroupMembers() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const group = selectedGroup(elementSelection);
  const count = useDocumentRead(JSON.stringify(group), async () =>
    group ? (membersOf(await client.sceneTree(), group)?.length ?? null) : null,
  );
  return (
    <BarReadout testId="group-members">
      {count == null ? "—" : strings.t(OB.membersCount, { count })}
    </BarReadout>
  );
}

function GroupBounds() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const { box } = usePagePosition();
  return (
    <BarReadout testId="group-bounds" title={strings.t(OB.boundsTitle)}>
      {box
        ? formatLengthPair(box.right - box.left, box.bottom - box.top, unit)
        : "—"}
    </BarReadout>
  );
}

/** Enter the group: the editing scope moves inside it and its first
 *  member is selected, as a double-click on that member does. Nothing in
 *  the document changes. */
function EnterGroup() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { elementSelection, activeGroupPath, setActiveGroup } = useSelection();
  const select = useSelect();
  const group = selectedGroup(elementSelection);
  return (
    <BarButton
      testId="enter-group"
      title={strings.t(OB.enterGroupTitle)}
      disabled={!group}
      onClick={() => {
        if (!group) return;
        const id = String(group.id);
        setActiveGroup(id, [...activeGroupPath, id]);
        void client.sceneTree().then((tree) => {
          const first = membersOf(tree, group)?.[0]?.id;
          if (first) void select([first]);
        });
      }}
    >
      {strings.t(OB.enterGroup)}
    </BarButton>
  );
}

function Ungroup() {
  const strings = useStrings();
  const registries = useRegistries();
  return (
    <BarButton
      testId="ungroup"
      title={strings.t(OB.ungroupTitle)}
      keys="Shift+Meta+G"
      onClick={() =>
        void registries.commands.invoke("paged.object.ungroup").catch(() => {})
      }
    >
      {strings.t(HC.ungroup)}
    </BarButton>
  );
}

// ── 09.10 ────────────────────────────────────────────────────────────

/** Where the selection is: the earlier groups folded into one list, the
 *  nearest parent and the target; "Up to <parent>" selects the parent. */
function NestedTrail() {
  const strings = useStrings();
  const { elementSelection, activeGroupPath, setActiveGroup } = useSelection();
  const select = useSelect();
  const fallback = strings.t(OB.groupName);
  const names = useItemNames(activeGroupPath.map(groupRef), fallback);
  const [target] = useItemNames(
    elementSelection.length === 1 ? [elementSelection[0]!] : [],
    elementSelection[0]?.kind ?? "",
  );
  const path = activeGroupPath;
  if (path.length === 0) return null;
  const parent = path.length - 1;
  // Back to group level `g`: it is selected, the one above it entered.
  const toLevel = (g: number) => {
    setActiveGroup(path[g - 1] ?? null, path);
    void select([groupRef(path[g]!)]);
  };
  return (
    <span data-control-field="nested-trail" style={trailStyle}>
      {parent > 0 ? (
        <select
          aria-label={strings.t(OB.earlier)}
          title={names.slice(0, parent).join(" › ")}
          data-trail-folded={parent}
          value=""
          onChange={(e) => {
            if (e.target.value !== "") toLevel(Number(e.target.value));
          }}
          onKeyDown={(e) => e.stopPropagation()}
          style={foldStyle}
        >
          <option value="" disabled>
            …
          </option>
          {names.slice(0, parent).map((n, g) => (
            <option key={path[g]} value={g}>
              {n}
            </option>
          ))}
        </select>
      ) : null}
      {parent > 0 ? <span aria-hidden="true">›</span> : null}
      <BarButton
        testId="nested-up"
        title={strings.t(OB.upTo, { name: names[parent] ?? fallback })}
        keys="Escape"
        onClick={() => toLevel(parent)}
      >
        {strings.t(OB.upTo, { name: names[parent] ?? fallback })}
      </BarButton>
      <span aria-hidden="true">›</span>
      <span data-trail-target="" style={{ fontWeight: 600 }}>
        {target ?? "—"}
      </span>
    </span>
  );
}

function Coordinates() {
  const strings = useStrings();
  const { activeGroupPath } = useSelection();
  const fallback = strings.t(OB.groupName);
  const [group] = useItemNames(
    activeGroupPath.length > 0 ? [groupRef(activeGroupPath.at(-1)!)] : [],
    fallback,
  );
  return (
    <BarReadout
      testId="nested-coordinates"
      title={strings.t(OB.onPageTitle, { group: group ?? fallback })}
    >
      {strings.t(OB.onPage)}
    </BarReadout>
  );
}

/** Leave every group; the outermost is selected, nothing ungrouped. */
function ExitToLayout() {
  const strings = useStrings();
  const { activeGroupPath, setActiveGroup } = useSelection();
  const select = useSelect();
  return (
    <BarButton
      testId="nested-exit"
      title={strings.t(OB.exitTitle)}
      onClick={() => {
        const outer = activeGroupPath[0];
        setActiveGroup(null);
        if (outer) void select([groupRef(outer)]);
      }}
    >
      {strings.t(OB.exitToLayout)}
    </BarButton>
  );
}

export function groupContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("group", t(OB.groupName), GROUP, 8, {
      priority: 85,
      detail: { panel: TRANSFORM_PANEL },
      compact: { hides: ["paged.layout.groupBounds"] },
    }),
    // Where the selection is stays on the bar: the way back out.
    g("nesting", t(OB.nesting), NESTED, 6, {
      priority: 95,
      collapse: "never",
      compact: { hides: ["paged.layout.nestedCoordinates"] },
    }),
  ];
  const controls: ControlContribution[] = [
    c("groupName", "group", t(OB.groupName), GROUP, {
      type: "readout",
      minWidth: 96,
      render: GroupName,
    }),
    c("groupMembers", "group", t(OB.members), GROUP, {
      type: "readout",
      minWidth: 72,
      render: GroupMembers,
    }),
    c("groupBounds", "group", t(OB.bounds), GROUP, {
      type: "readout",
      minWidth: 104,
      render: GroupBounds,
    }),
    c("groupSize", "group", t(OB.size), GROUP, {
      type: "action",
      command: `paged.panel.show.${TRANSFORM_PANEL}`,
      minWidth: 88,
      render: OpenTransform,
    }),
    c("enterGroup", "group", t(OB.editing), GROUP, {
      type: "action",
      minWidth: 96,
      aliases: ["isolate", "inside"],
      render: EnterGroup,
    }),
    c("ungroup", "group", t(OB.structure), GROUP, {
      type: "action",
      command: "paged.object.ungroup",
      minWidth: 80,
      render: Ungroup,
    }),
    c("nestedTrail", "nesting", t(OB.parent), NESTED, {
      minWidth: 160,
      render: NestedTrail,
    }),
    c("nestedCoordinates", "nesting", t(OB.coordinates), NESTED, {
      type: "readout",
      minWidth: 56,
      render: Coordinates,
    }),
    c("nestedExit", "nesting", t(OB.exit), NESTED, {
      type: "action",
      minWidth: 64,
      render: ExitToLayout,
    }),
  ];
  return { groups, controls };
}

const trailStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
};

const foldStyle: React.CSSProperties = {
  height: 26,
  width: 36,
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
};

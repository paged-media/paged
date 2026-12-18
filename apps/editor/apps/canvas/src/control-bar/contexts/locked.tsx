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

// The control bar for a locked selection (CB-2a, study 09.12): why it is
// locked, from the engine's lock facts (`client.explain`'s LockFacts: its
// own lock, its group's, its layer's, a parent page's, or the session
// role's), who owns the lock, where to see it, and then the way on: Unlock
// layer (the layer only; objects locked on their own stay locked), Unlock
// the object or its group, or, where the role forbids the change, the
// review route it permits (a comment). Nothing on the bar moves a locked
// object: the fields of the object context are refused by the engine and
// say why.

import type { CanvasClient, ElementId, LockReason } from "@paged-media/client";
import {
  useCanvasClient,
  useObjectModel,
  useRegistries,
  useSelection,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings, type Strings } from "@paged-media/strings";

import { layerAddress } from "../../document/object-model";
import { PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD } from "../../commands/object/ids";
import { BarButton, BarReadout } from "./kit";
import { HC, OB } from "./messages";
import { useDocumentRead, useItemNames } from "./reads";
import { barContribution, type BarContribution } from "./types";

const LOCKED = [BAR_CONTEXT.locked] as const;

/** What the bar says about a lock, from the engine's facts. */
export interface LockStatement {
  reason: LockReason["kind"] | "unknown";
  status: string;
  layer: string | null;
  owner: string;
  reveal: { label: string; panel: string } | null;
  action:
    | { kind: "unlockLayer"; layerId: string; label: string; title: string }
    | { kind: "unlockItem"; target: ElementId; label: string }
    | { kind: "review"; panel: string; label: string; title: string }
    | null;
}

/** The statement for one item's lock facts (pure). The first reason is
 *  the one that holds the item: its own lock, else what it inherits. */
export function lockStatement(
  strings: Pick<Strings, "t">,
  item: ElementId,
  facts: {
    lock: { locked: boolean; reasons: readonly LockReason[] };
    layer: { id: string; name: string } | null;
  },
): LockStatement | null {
  if (!facts.lock.locked) return null;
  const reason = facts.lock.reasons[0];
  const layer = facts.layer?.name ?? null;
  const document = strings.t(OB.ownerDocument);
  const base = { layer, owner: document, reveal: null, action: null };
  if (!reason)
    return {
      ...base,
      reason: "unknown",
      status: strings.t(OB.objectLocked),
      action: {
        kind: "unlockItem",
        target: item,
        label: strings.t(OB.unlockObject),
      },
    };
  switch (reason.kind) {
    case "layer":
      return {
        ...base,
        reason: "layer",
        status: strings.t(OB.layerLocked),
        layer: reason.name,
        reveal: { label: strings.t(OB.revealLayers), panel: "paged.layers" },
        action: {
          kind: "unlockLayer",
          layerId: reason.id,
          label: strings.t(OB.unlockLayer),
          title: strings.t(OB.unlockLayerTitle, { layer: reason.name }),
        },
      };
    case "item":
      return {
        ...base,
        reason: "item",
        status: strings.t(OB.objectLocked),
        action: {
          kind: "unlockItem",
          target: item,
          label: strings.t(OB.unlockObject),
        },
      };
    case "container":
      return {
        ...base,
        reason: "container",
        status: strings.t(OB.groupLocked),
        action: {
          kind: "unlockItem",
          target: { kind: "group", id: reason.id } as ElementId,
          label: strings.t(OB.unlockGroup),
        },
      };
    case "master":
      return {
        ...base,
        reason: "master",
        status: strings.t(OB.parentPageItem),
        owner: reason.name,
        reveal: { label: strings.t(OB.revealPages), panel: "paged.pages" },
      };
    case "role":
      // The host forbids the change: no unlock, the route it permits.
      return {
        ...base,
        reason: "role",
        status: strings.t(OB.roleLocked),
        owner: reason.role,
        action: {
          kind: "review",
          panel: "paged.comments",
          label: strings.t(OB.comment),
          title: strings.t(OB.commentTitle),
        },
      };
  }
}

/** The lock facts of the first selected item, read again on change. */
async function readFacts(client: CanvasClient, item: ElementId) {
  const e = await client.explain(item);
  return { lock: e.lock, layer: e.layer };
}

function useLockStatement(): LockStatement | null {
  const strings = useStrings();
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const item = elementSelection[0] ?? null;
  const facts = useDocumentRead(JSON.stringify(item), () =>
    item ? readFacts(client, item) : Promise.resolve(null),
  );
  return item && facts ? lockStatement(strings, item, facts) : null;
}

function LockTarget() {
  const { elementSelection } = useSelection();
  const [name] = useItemNames(
    elementSelection.slice(0, 1),
    elementSelection[0]?.kind ?? "",
  );
  return <BarReadout testId="lock-target">{name ?? "—"}</BarReadout>;
}

function LockStatus() {
  const s = useLockStatement();
  return (
    <BarReadout testId="lock-status">
      <span data-lock-reason={s?.reason}>{s?.status ?? "—"}</span>
    </BarReadout>
  );
}

function LockLayer() {
  const s = useLockStatement();
  return <BarReadout testId="lock-layer">{s?.layer ?? "—"}</BarReadout>;
}

function LockOwner() {
  const s = useLockStatement();
  return <BarReadout testId="lock-owner">{s?.owner ?? "—"}</BarReadout>;
}

function LockReveal() {
  const s = useLockStatement();
  const registries = useRegistries();
  const reveal = s?.reveal ?? null;
  if (!reveal) return <BarReadout testId="lock-reveal">—</BarReadout>;
  return (
    <BarButton
      testId="lock-reveal"
      onClick={() =>
        void registries.commands
          .invoke(`paged.panel.show.${reveal.panel}`)
          .catch(() => {})
      }
    >
      {reveal.label}
    </BarButton>
  );
}

function LockAction() {
  const s = useLockStatement();
  const model = useObjectModel();
  const registries = useRegistries();
  const action = s?.action ?? null;
  if (!action) return <BarReadout testId="lock-action">—</BarReadout>;
  const run = () => {
    if (action.kind === "review") {
      void registries.commands
        .invoke(`paged.panel.show.${action.panel}`)
        .catch(() => {});
      return;
    }
    if (!model) return;
    if (action.kind === "unlockLayer")
      void model.objects.set(
        layerAddress(action.layerId),
        "layerLocked",
        false,
      );
    else
      void model.objects.set(
        model.addressOf(action.target),
        "elementLocked",
        false,
      );
  };
  return (
    <BarButton
      testId="lock-action"
      title={"title" in action ? action.title : action.label}
      onClick={run}
    >
      <span data-lock-action={action.kind}>{action.label}</span>
    </BarButton>
  );
}

export function lockedContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("locked", t(HC.locked), LOCKED, 5, {
      collapse: "never",
      compact: {
        hides: ["paged.layout.lockOwner", "paged.layout.lockReveal"],
      },
    }),
  ];
  const controls: ControlContribution[] = [
    c("lockTarget", "locked", t(OB.target), LOCKED, {
      type: "readout",
      minWidth: 80,
      render: LockTarget,
    }),
    c("lockStatus", "locked", t(OB.status), LOCKED, {
      type: "readout",
      minWidth: 96,
      render: LockStatus,
    }),
    c("lockLayer", "locked", t(OB.layer), LOCKED, {
      type: "readout",
      minWidth: 72,
      render: LockLayer,
    }),
    c("lockOwner", "locked", t(OB.owner), LOCKED, {
      type: "readout",
      minWidth: 72,
      render: LockOwner,
    }),
    c("lockReveal", "locked", t(OB.reveal), LOCKED, {
      type: "action",
      minWidth: 64,
      render: LockReveal,
    }),
    c("lockAction", "locked", t(OB.action), LOCKED, {
      type: "action",
      minWidth: 96,
      aliases: ["unlock"],
      render: LockAction,
    }),
    // Every lock on the spread at once: offered in More and search.
    c("unlock", "locked", t(HC.unlock), LOCKED, {
      type: "action",
      command: PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
      priority: 0,
    }),
  ];
  return { groups, controls };
}

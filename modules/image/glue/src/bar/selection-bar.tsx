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

// The selection and Move bars (Direct Layout 09.48, 09.49).
//
//   · Combine: Replace, Add, Subtract and Intersect in one selector, for
//     every selection tool; a held modifier still wins for one gesture.
//   · The Polygonal Lasso's Points and Close path (its Enter).
//   · Edge: Refine… opens Select and Mask.
//   · Object selection: whether a local model can segment, and when none
//     can, how to enable one; Quick selection beside it selects by hand
//     (Direct Layout 10.13).
//   · Move: what moves (the selected pixels, or the layer by name) and
//     the offset in image px, live while dragging; typing an offset moves
//     by it, one image undo step, the page frame untouched.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import type { SelectionMode } from "../engine";
import { OBJECT_MODEL, objectModelReady } from "../ml-contrib";
import { segmentModelMissing } from "../ml-features";
import { movePixels } from "../move-tool";
import type { ImageSession } from "../session";
import { activeLayer } from "../landing";
import { follow, toolContext, useFollowed, useValue } from "./kit";
import { IMG_BAR } from "./messages";
import {
  bumpSelection,
  moveDelta,
  selectionCombine,
  selectionTick,
} from "./state";

/** The selection tools Combine applies to. */
export const SELECTION_TOOLS = [
  "marqueeRect",
  "marqueeEllipse",
  "lasso",
  "polygonal-lasso",
  "magneticLasso",
  "magicWand",
  "quickSelect",
  "objectSelection",
] as const;

const GROUP = "media.paged.image.bar.selection";
const MOVE_GROUP = "media.paged.image.bar.move";
const id = (k: string) => `media.paged.image.bar.${k}`;

function Combine({ session }: { session: ImageSession }) {
  const mode = useValue(selectionCombine(session));
  return (
    <BarSegments<SelectionMode>
      id="image.combine"
      label={t(IMG_BAR.combine)}
      value={mode}
      options={[
        { value: "replace", label: t(IMG_BAR.replace) },
        { value: "add", label: t(IMG_BAR.add) },
        { value: "subtract", label: t(IMG_BAR.subtract) },
        { value: "intersect", label: t(IMG_BAR.intersect) },
      ]}
      onChange={(v) => selectionCombine(session).set(v)}
    />
  );
}

const polygonPoints = (session: ImageSession) =>
  session.selectionMachine()?.polygonPoints() ?? 0;

function Points({ session }: { session: ImageSession }) {
  useValue(selectionTick(session));
  return <BarReadout id="image.points" text={String(polygonPoints(session))} />;
}

/** Close the polygon in progress: the tool's Enter. */
export function closePolygon(session: ImageSession): boolean {
  const machine = session.selectionMachine();
  if (!machine?.placingPolygon()) return false;
  const done = machine.polygonCommit();
  if (done) session.refreshSelection();
  bumpSelection(session);
  return done;
}

function ClosePath({ session }: { session: ImageSession }) {
  useValue(selectionTick(session));
  return (
    <BarButton
      id="image.closePath"
      label={t(IMG_BAR.closePath)}
      unavailable={
        polygonPoints(session) >= 3 ? null : t(IMG_BAR.closePathNone)
      }
      onClick={() => void closePolygon(session)}
    />
  );
}

/** The tool Object selection's guidance offers instead (it selects by
 *  hand); the host's own activation command arms it. */
const MANUAL_TOOL = "media.paged.image.tool.quickSelect";

/** Whether a local model can segment, followed as the host's ML registry
 *  changes; while none can, how to enable one. */
function ObjectModel({ host }: { host: BundleHost }) {
  const ready = useSyncExternalStore(
    (listener) => {
      const sub = host.ml.onDidChange(listener);
      return () => sub.dispose();
    },
    () => objectModelReady(host),
    () => objectModelReady(host),
  );
  return (
    <BarReadout
      id="image.objectModel"
      text={
        ready
          ? t(OBJECT_MODEL.ready)
          : segmentModelMissing(t(IMG_BAR.objectSelection))
      }
    />
  );
}

/** What the Move tool moves: the selected pixels, else the active layer. */
export function moveTarget(session: ImageSession): string {
  const sel = session.state().selection;
  if (sel && sel.w > 0) return t(IMG_BAR.movesSelection);
  return t(IMG_BAR.movesLayer, { name: activeLayer(session)?.name ?? "" });
}

function MoveDeltaField({
  host,
  session,
  axis,
}: {
  host: BundleHost;
  session: ImageSession;
  axis: "dx" | "dy";
}) {
  const delta = useValue(moveDelta(session));
  const { NumericField } = host.widgets;
  return (
    <span data-image-bar-field={`move.${axis}`}>
      <NumericField
        value={delta[axis]}
        suffix=" px"
        step={1}
        precision={0}
        ariaLabel={t(axis === "dx" ? IMG_BAR.deltaX : IMG_BAR.deltaY)}
        onCommit={(v) => {
          const n = Math.round(v);
          const dx = axis === "dx" ? n : 0;
          const dy = axis === "dy" ? n : 0;
          moveDelta(session).set({ dx, dy, live: false });
          void movePixels(session, dx, dy, false);
        }}
      />
    </span>
  );
}

export function selectionBar(
  host: BundleHost,
  session: ImageSession,
  panelId: string,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const selection = SELECTION_TOOLS.map(toolContext);
  const polygon = [toolContext("polygonal-lasso")];
  const object = [toolContext("objectSelection")];
  const move = [toolContext("move")];
  const target = follow(session, () => moveTarget(session));
  const MoveTarget = () => (
    <BarReadout id="image.move.target" text={useFollowed(target)} />
  );
  return {
    groups: [
      {
        id: GROUP,
        label: t(IMG_BAR.selectionGroup),
        contexts: selection,
        order: 5,
        priority: 85,
      },
      {
        id: MOVE_GROUP,
        label: t(IMG_BAR.moveGroup),
        contexts: move,
        order: 5,
        priority: 85,
        collapse: "never",
      },
    ],
    controls: [
      {
        id: id("combine"),
        label: t(IMG_BAR.combine),
        contexts: selection,
        group: GROUP,
        type: "custom",
        minWidth: 240,
        priority: 95,
        render: () => <Combine session={session} />,
      },
      {
        id: id("points"),
        label: t(IMG_BAR.points),
        contexts: polygon,
        group: GROUP,
        type: "custom",
        minWidth: 32,
        priority: 70,
        render: () => <Points session={session} />,
      },
      {
        id: id("closePath"),
        label: t(IMG_BAR.path),
        contexts: polygon,
        group: GROUP,
        type: "custom",
        minWidth: 88,
        priority: 75,
        render: () => <ClosePath session={session} />,
      },
      {
        id: id("refine"),
        label: t(IMG_BAR.edge),
        contexts: selection,
        group: GROUP,
        type: "custom",
        command: "media.paged.image.command.selectAndMask",
        minWidth: 72,
        priority: 60,
        render: () => (
          <BarButton
            id="image.refine"
            label={t(IMG_BAR.refine)}
            onClick={() => {
              host.shell.openPanel(panelId);
              void session.masking().openRefine();
            }}
          />
        ),
      },
      {
        id: id("objectModel"),
        label: t(OBJECT_MODEL.model),
        contexts: object,
        group: GROUP,
        type: "custom",
        minWidth: 160,
        priority: 92,
        render: () => <ObjectModel host={host} />,
      },
      {
        // Drawn by the host: a button that arms Quick selection.
        id: id("objectManual"),
        label: t(OBJECT_MODEL.manual),
        contexts: object,
        group: GROUP,
        type: "action",
        command: `paged.tool.activate.${MANUAL_TOOL}`,
        minWidth: 96,
        priority: 90,
      },
      {
        id: id("move.target"),
        label: t(IMG_BAR.moves),
        contexts: move,
        group: MOVE_GROUP,
        type: "custom",
        minWidth: 96,
        priority: 90,
        render: () => <MoveTarget />,
      },
      ...(["dx", "dy"] as const).map((axis): ControlContribution => ({
        id: id(`move.${axis}`),
        label: t(axis === "dx" ? IMG_BAR.deltaX : IMG_BAR.deltaY),
        contexts: move,
        group: MOVE_GROUP,
        type: "custom",
        minWidth: 64,
        priority: 85,
        render: () => (
          <MoveDeltaField host={host} session={session} axis={axis} />
        ),
      })),
    ],
  };
}

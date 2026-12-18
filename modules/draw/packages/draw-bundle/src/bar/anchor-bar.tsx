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

// DIRECT LAYOUT 09.38 — the anchor-editing bar: which anchor of the
// selected path the next edit touches ("Anchor 4 of 9"), where it is
// (X and Y on the page, in the document's unit), what kind of point it is
// and how its handles stand, and Add, Delete and Convert on that anchor.
// The anchor is identified before anything changes: the stepper chooses
// it from the keyboard, and each action names it in its result.
//
// One write per action, through the same plans the anchor tools use
// (`@paged-media/vector-tools`' `planAnchor*At`, lowered by the tools'
// own `mutationFor`), so the bar and a click on the canvas make the same
// edit and one undo step each.

import type {
  BundleHost,
  ControlContribution,
  ElementId,
  Mutation,
  PathAnchorsResult,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarStepper } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import {
  applyAffine,
  inverseApplyAffine,
  isCornerAnchor,
  isSmoothAnchor,
  type AnchorTable,
} from "@paged-media/vector-geometry";
import {
  planAnchorAddAt,
  planAnchorDeleteAt,
  segmentPairFrom,
} from "@paged-media/vector-tools";

import { mutationFor } from "../handlers/anchors";
import { BAR } from "./messages";
import {
  createBarStore,
  createLiveRead,
  selectionNow,
  useBarStore,
  watchSelectionAndDocument,
  type BarStore,
} from "./store";

const PATH_KINDS = new Set([
  "polygon",
  "rectangle",
  "textFrame",
  "graphicLine",
]);

/** The path the bar edits and its anchors, as last read. */
export interface AnchorTarget {
  id: ElementId;
  read: PathAnchorsResult;
}

/** What the anchor bar shares: the target, read while shown, and the
 *  anchor chosen in it. */
export interface AnchorBar {
  target: BarStore<AnchorTarget | null> & { refresh(): void };
  /** The chosen anchor: the target's key and the flat index. */
  focus: BarStore<{ key: string; index: number } | null>;
}

const keyOf = (id: ElementId) => JSON.stringify(id);

export function createAnchorBar(host: BundleHost): AnchorBar {
  // A new selection starts at its first anchor.
  const focus = createBarStore<{ key: string; index: number } | null>(null);
  const target = createLiveRead<AnchorTarget | null>(
    null,
    async () => {
      const ids = selectionNow(host).filter((id) => PATH_KINDS.has(id.kind));
      if (ids.length !== 1) return null;
      const read = await host.document.pathAnchors(ids[0]!);
      return read && read.anchors.length > 0 ? { id: ids[0]!, read } : null;
    },
    (changed) =>
      watchSelectionAndDocument(host, changed, () => focus.set(null)),
  );
  return { target, focus };
}

/** The anchor the bar points at: the chosen one of the target, else its
 *  first. */
export function focusedAnchor(
  bar: AnchorBar,
): { target: AnchorTarget; index: number } | null {
  const target = bar.target.get();
  if (!target) return null;
  const focus = bar.focus.get();
  const n = target.read.anchors.length;
  const index =
    focus && focus.key === keyOf(target.id)
      ? Math.min(Math.max(0, focus.index), n - 1)
      : 0;
  return { target, index };
}

const tableOf = (read: PathAnchorsResult): AnchorTable => ({
  anchors: read.anchors.map((a) => ({
    anchor: [a.anchor[0], a.anchor[1]],
    left: [a.left[0], a.left[1]],
    right: [a.right[0], a.right[1]],
  })),
  subpathStarts: [...read.subpathStarts],
  ...(read.subpathOpen ? { subpathOpen: [...read.subpathOpen] } : {}),
});

type AnchorAction = "add" | "delete" | "convert";

/** The mutation an action on the focused anchor sends, or why there is
 *  none. */
export function anchorActionPlan(
  bar: AnchorBar,
  action: AnchorAction,
): { mutation: Mutation; next: number } | { refused: string } | null {
  const at = focusedAnchor(bar);
  if (!at) return null;
  const table = tableOf(at.target.read);
  const a = table.anchors[at.index]!;
  if (action === "convert") {
    // A smooth point becomes a corner; anything else (a corner, a split
    // pair) becomes smooth, its tangents the engine's.
    return {
      mutation: mutationFor(
        { kind: "convert", index: at.index, smooth: !isSmoothAnchor(a) },
        at.target.id,
      ),
      next: at.index,
    };
  }
  if (action === "delete") {
    const plan = planAnchorDeleteAt(table, at.index);
    if (!plan) return { refused: t(BAR.tooFewAnchors) };
    return {
      mutation: mutationFor(plan, at.target.id),
      next: Math.max(0, at.index - 1),
    };
  }
  if (!segmentPairFrom(table, at.index))
    return { refused: t(BAR.noSegmentAfter) };
  const plan = planAnchorAddAt(table, at.index, 0.5);
  if (!plan || plan.kind !== "insert")
    return { refused: t(BAR.noSegmentAfter) };
  return { mutation: mutationFor(plan, at.target.id), next: plan.insertIndex };
}

/** Run an action on the focused anchor: one mutation, one undo step. The
 *  focus follows the anchor it made (Add) or the one before the deleted
 *  one. */
export async function runAnchorAction(
  host: BundleHost,
  bar: AnchorBar,
  action: AnchorAction,
): Promise<boolean> {
  const plan = anchorActionPlan(bar, action);
  if (!plan || "refused" in plan) return false;
  const target = bar.target.get()!;
  const outcome = await host.document.mutate(plan.mutation);
  if (!outcome.applied) return false;
  bar.focus.set({ key: keyOf(target.id), index: plan.next });
  bar.target.refresh();
  return true;
}

/** Move the focused anchor to page point (x, y), its handles with it:
 *  one batch, one undo step. */
async function moveAnchor(
  host: BundleHost,
  bar: AnchorBar,
  page: { x?: number; y?: number },
): Promise<void> {
  const at = focusedAnchor(bar);
  if (!at) return;
  const { read } = at.target;
  const m = read.itemTransform ?? null;
  const a = read.anchors[at.index]!;
  const [px, py] = applyAffine(m, a.anchor[0], a.anchor[1]);
  const local = inverseApplyAffine(m, page.x ?? px, page.y ?? py);
  if (!local) return;
  const dx = local[0] - a.anchor[0];
  const dy = local[1] - a.anchor[1];
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return;
  const shift = (p: readonly number[]): [number, number] => [
    p[0]! + dx,
    p[1]! + dy,
  ];
  const ops: Mutation[] = (["anchor", "left", "right"] as const).map(
    (role) => ({
      op: "pathPointSet",
      args: {
        elementId: at.target.id,
        index: at.index,
        role,
        position: shift(a[role]),
      },
    }),
  );
  await host.document.mutate({ op: "batch", args: { ops } });
  bar.target.refresh();
}

function useFocused(bar: AnchorBar) {
  useBarStore(bar.target);
  useBarStore(bar.focus);
  return focusedAnchor(bar);
}

function AnchorStepper({ bar }: { bar: AnchorBar }) {
  const at = useFocused(bar);
  const n = at?.target.read.anchors.length ?? 0;
  const step = (by: number) => {
    if (!at) return;
    bar.focus.set({
      key: keyOf(at.target.id),
      index: (at.index + by + n) % n,
    });
  };
  return (
    <BarStepper
      id="anchor"
      text={
        at ? t(BAR.anchorOf, { n: at.index + 1, count: n }) : t(BAR.anchorNone)
      }
      previousLabel={t(BAR.previousAnchor)}
      nextLabel={t(BAR.nextAnchor)}
      unavailable={at ? null : t(BAR.anchorNone)}
      onPrevious={() => step(-1)}
      onNext={() => step(1)}
    />
  );
}

function AnchorCoordinate({
  host,
  bar,
  axis,
}: {
  host: BundleHost;
  bar: AnchorBar;
  axis: "x" | "y";
}) {
  const at = useFocused(bar);
  const { NumericField } = host.widgets;
  let value: number | null = null;
  if (at) {
    const { read } = at.target;
    const a = read.anchors[at.index]!;
    const page = applyAffine(
      read.itemTransform ?? null,
      a.anchor[0],
      a.anchor[1],
    );
    value = axis === "x" ? page[0] : page[1];
  }
  return (
    <span data-draw-bar-field={`anchor.${axis}`}>
      <NumericField
        value={value}
        length
        ariaLabel={t(axis === "x" ? BAR.x : BAR.y)}
        disabled={!at}
        onCommit={(v) => void moveAnchor(host, bar, { [axis]: v })}
      />
    </span>
  );
}

function AnchorKind({
  bar,
  part,
}: {
  bar: AnchorBar;
  part: "point" | "handles";
}) {
  const at = useFocused(bar);
  let text = "—";
  if (at) {
    const a = at.target.read.anchors[at.index]!;
    const triple = {
      anchor: [a.anchor[0], a.anchor[1]] as [number, number],
      left: [a.left[0], a.left[1]] as [number, number],
      right: [a.right[0], a.right[1]] as [number, number],
    };
    const smooth = isSmoothAnchor(triple);
    text =
      part === "point"
        ? t(smooth ? BAR.smooth : BAR.corner)
        : t(
            isCornerAnchor(triple)
              ? BAR.handlesNone
              : smooth
                ? BAR.handlesJoined
                : BAR.handlesSplit,
          );
  }
  return <BarReadout id={`anchor.${part}`} text={text} />;
}

function AnchorActionButton({
  host,
  bar,
  action,
}: {
  host: BundleHost;
  bar: AnchorBar;
  action: AnchorAction;
}) {
  useFocused(bar);
  const plan = anchorActionPlan(bar, action);
  const unavailable =
    plan === null ? t(BAR.anchorNone) : "refused" in plan ? plan.refused : null;
  const label = t(
    action === "add"
      ? BAR.addAnchor
      : action === "delete"
        ? BAR.deleteAnchor
        : BAR.convertAnchor,
  );
  return (
    <BarButton
      id={`anchor.${action}`}
      label={label}
      unavailable={unavailable}
      onClick={() => void runAnchorAction(host, bar, action)}
    />
  );
}

export const ANCHOR_GROUP = "media.paged.draw.bar.anchor";

/** The anchor group's controls, in the bar's order. */
export function anchorControls(
  host: BundleHost,
  bar: AnchorBar,
  contexts: readonly string[],
): ControlContribution[] {
  const base = { contexts, group: ANCHOR_GROUP } as const;
  return [
    {
      ...base,
      id: "media.paged.draw.bar.anchor.which",
      label: t(BAR.anchor),
      type: "custom",
      minWidth: 120,
      priority: 90,
      render: () => <AnchorStepper bar={bar} />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.anchor.x",
      label: t(BAR.x),
      type: "custom",
      minWidth: 72,
      priority: 70,
      render: () => <AnchorCoordinate host={host} bar={bar} axis="x" />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.anchor.y",
      label: t(BAR.y),
      type: "custom",
      minWidth: 72,
      priority: 70,
      render: () => <AnchorCoordinate host={host} bar={bar} axis="y" />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.anchor.point",
      label: t(BAR.point),
      type: "custom",
      minWidth: 56,
      priority: 80,
      render: () => <AnchorKind bar={bar} part="point" />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.anchor.handles",
      label: t(BAR.handles),
      type: "custom",
      minWidth: 56,
      priority: 40,
      render: () => <AnchorKind bar={bar} part="handles" />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.anchor.edit",
      label: t(BAR.anchorEdit),
      type: "custom",
      minWidth: 170,
      priority: 85,
      render: () => (
        <span style={{ display: "inline-flex", gap: 4 }}>
          <AnchorActionButton host={host} bar={bar} action="add" />
          <AnchorActionButton host={host} bar={bar} action="delete" />
          <AnchorActionButton host={host} bar={bar} action="convert" />
        </span>
      ),
    },
  ];
}

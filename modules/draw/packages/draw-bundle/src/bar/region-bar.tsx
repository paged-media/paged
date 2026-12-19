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

// DIRECT LAYOUT 09.42 — region editing on the bar, while a Live Paint
// tool (or the Shape Builder) is in hand: what a click does (Action: fill
// a face, select a face, or — the Shape Builder — merge regions), which
// region of the selected Live Paint group the bar points at (Region n of
// m, stepped; its outline drawn on the page before anything is filled),
// the Paint the bucket uses, and the action on that one region. Filling
// writes the one region's fill, one undo step; selecting a region selects
// its fill and leaves the paint as it is.

import type {
  BundleHost,
  ControlContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarStepper } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useEffect } from "react";
import type { RegionFace } from "@paged-media/vector-tools";

import {
  fillLivePaintFaces,
  livePaintArrangement,
  livePaintLinks,
  selectedLivePaintGroup,
  type LivePaintRecipe,
} from "../commands/live-paint";
import { getLivePaintFill, setLivePaintFill } from "../handlers/live-paint";
import { hostHere } from "../open-document";
import { BAR } from "./messages";
import {
  createBarStore,
  createLiveRead,
  useBarStore,
  watchSelectionAndDocument,
  type BarStore,
  type LiveRead,
} from "./store";

const T = "media.paged.draw.tool";
export const BUCKET_TOOL = `${T}.livePaintBucket`;
export const REGION_SELECT_TOOL = `${T}.livePaintSelect`;
export const SHAPE_BUILDER_TOOL = `${T}.shapeBuilder`;
const ctx = (id: string) => `paged.layout.tool:${id}`;

export interface RegionReading {
  group: LivePaintRecipe;
  pageId: string;
  faces: readonly RegionFace[];
  /** The fill each painted face carries. */
  painted: Readonly<Record<string, string | null>>;
}

export interface RegionBar {
  target: LiveRead<RegionReading | null>;
  /** The region the bar points at: an index into `faces`. */
  focus: BarStore<number | null>;
  /** The bucket's paint, mirrored so the bar hears its own changes. */
  paint: BarStore<string | null>;
}

export function createRegionBar(host: BundleHost): RegionBar {
  const focus = createBarStore<number | null>(null);
  const target = createLiveRead<RegionReading | null>(
    null,
    async () => {
      const group = await selectedLivePaintGroup(host);
      if (!group) return null;
      const arrangement = await livePaintArrangement(host, group, "draw bar");
      if (!arrangement) return null;
      const painted: Record<string, string | null> = {};
      for (const f of group.faces) painted[f.face] = f.fill;
      return {
        group,
        pageId: arrangement.pageId,
        faces: arrangement.faces,
        painted,
      };
    },
    (changed) =>
      watchSelectionAndDocument(host, changed, () => focus.set(null)),
  );
  return { target, focus, paint: createBarStore(getLivePaintFill()) };
}

/** The face the bar points at. */
export function focusedRegion(bar: RegionBar): RegionFace | null {
  const read = bar.target.get();
  const at = bar.focus.get();
  return read && at !== null ? (read.faces[at] ?? null) : null;
}

/** Fill the focused region with the bar's paint: one undo step. */
export async function fillFocusedRegion(
  host: BundleHost,
  bar: RegionBar,
): Promise<string[]> {
  const read = bar.target.get();
  const face = focusedRegion(bar);
  if (!read || !face) return [];
  const out = await fillLivePaintFaces(
    host,
    read.group,
    [face.id],
    bar.paint.get(),
    "draw bar",
  );
  bar.target.refresh();
  return out;
}

/** Select the focused region's fill; the paint stays as it is. */
export async function selectFocusedRegion(
  host: BundleHost,
  bar: RegionBar,
): Promise<boolean> {
  const read = bar.target.get();
  const face = focusedRegion(bar);
  if (!read || !face) return false;
  host = hostHere(host);
  const links = await livePaintLinks(host, read.group.id);
  const fill = links.fills.find((f) => f.ref.face === face.id);
  if (!fill) return false;
  await host.selection.set([fill.id]);
  return true;
}

function useRegion(bar: RegionBar) {
  const read = useBarStore(bar.target);
  const at = useBarStore(bar.focus);
  return { read, at, face: read && at !== null ? read.faces[at] : undefined };
}

function ActionReadout({ context }: { context: string }) {
  const text =
    context === ctx(SHAPE_BUILDER_TOOL)
      ? t(BAR.mergeRegions)
      : context === ctx(REGION_SELECT_TOOL)
        ? t(BAR.selectFace)
        : t(BAR.fillFace);
  return <BarReadout id="region.action" text={text} />;
}

function RegionStepper({ host, bar }: { host: BundleHost; bar: RegionBar }) {
  const { read, at, face } = useRegion(bar);
  // The region the bar points at is outlined on the page before anything
  // is filled.
  useEffect(() => {
    if (!read || !face || face.anchors.length < 2) return;
    const layer = host.overlay.layer();
    layer.set([
      {
        pageId: read.pageId,
        anchors: face.anchors.map((a) => ({
          anchor: [a.anchor[0], a.anchor[1]] as [number, number],
          left: [a.left[0], a.left[1]] as [number, number],
          right: [a.right[0], a.right[1]] as [number, number],
        })),
        close: true,
      },
    ]);
    return () => layer.dispose();
  }, [host, read, face]);
  const count = read?.faces.length ?? 0;
  const step = (by: number) => {
    if (!count) return;
    const from = at ?? (by > 0 ? -1 : 0);
    bar.focus.set((((from + by) % count) + count) % count);
  };
  return (
    <BarStepper
      id="region"
      text={
        read
          ? at === null
            ? t(BAR.regionOf, { n: "–", count })
            : t(BAR.regionOf, { n: at + 1, count })
          : t(BAR.regionNone)
      }
      previousLabel={t(BAR.previousRegion)}
      nextLabel={t(BAR.nextRegion)}
      onPrevious={() => step(-1)}
      onNext={() => step(1)}
      unavailable={read && count > 0 ? null : t(BAR.regionNone)}
    />
  );
}

/** The document's swatches, while the Paint control shows. */
type SwatchList = LiveRead<readonly { selfId: string; name: string }[]>;

function createSwatchList(host: BundleHost): SwatchList {
  return createLiveRead(
    [],
    async () =>
      (
        await host.document.collection<{ selfId: string; name: string }>(
          "swatches",
        )
      ).map((s) => ({ selfId: s.selfId, name: s.name })),
    (changed) => {
      const sub = host.document.onDidChange(changed);
      return () => sub.dispose();
    },
  );
}

function PaintChooser({
  host,
  bar,
  swatches,
}: {
  host: BundleHost;
  bar: RegionBar;
  swatches: SwatchList;
}) {
  const list = useBarStore(swatches);
  const paint = useBarStore(bar.paint);
  const { Select } = host.widgets;
  const NONE = "";
  return (
    <span data-draw-bar-field="region.paint">
      <Select
        value={paint ?? NONE}
        options={[
          { value: NONE, label: t(BAR.noPaint) },
          ...list.map((s) => ({ value: s.selfId, label: s.name })),
        ]}
        ariaLabel={t(BAR.paint)}
        onChange={(v) => {
          const next = v === NONE ? null : v;
          setLivePaintFill(next);
          bar.paint.set(next);
        }}
      />
    </span>
  );
}

function ApplyRegion({
  host,
  bar,
  context,
}: {
  host: BundleHost;
  bar: RegionBar;
  context: string;
}) {
  const { read, face } = useRegion(bar);
  const selecting = context === ctx(REGION_SELECT_TOOL);
  const unpainted = !!face && read !== null && !(face.id in read.painted);
  return (
    <BarButton
      id={selecting ? "region.select" : "region.fill"}
      label={t(selecting ? BAR.selectRegion : BAR.applyFill)}
      unavailable={
        !face
          ? t(BAR.regionNoFocus)
          : selecting && unpainted
            ? t(BAR.regionUnpainted)
            : null
      }
      onClick={() =>
        void (selecting
          ? selectFocusedRegion(host, bar)
          : fillFocusedRegion(host, bar))
      }
    />
  );
}

export const REGION_GROUP = "media.paged.draw.bar.region";

export function regionControls(
  host: BundleHost,
  bar: RegionBar,
): ControlContribution[] {
  const live = [ctx(BUCKET_TOOL), ctx(REGION_SELECT_TOOL)];
  const swatches = createSwatchList(host);
  const base = { group: REGION_GROUP, type: "custom" as const };
  return [
    {
      ...base,
      id: "media.paged.draw.bar.region.action",
      label: t(BAR.action),
      contexts: [...live, ctx(SHAPE_BUILDER_TOOL)],
      minWidth: 96,
      priority: 95,
      render: ({ context }: ControlProps) => (
        <ActionReadout context={context} />
      ),
    },
    {
      ...base,
      id: "media.paged.draw.bar.region.which",
      label: t(BAR.region),
      contexts: live,
      minWidth: 120,
      priority: 90,
      render: () => <RegionStepper host={host} bar={bar} />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.region.paint",
      label: t(BAR.paint),
      contexts: [ctx(BUCKET_TOOL)],
      minWidth: 120,
      priority: 85,
      render: () => <PaintChooser host={host} bar={bar} swatches={swatches} />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.region.apply",
      label: t(BAR.apply),
      contexts: live,
      minWidth: 64,
      priority: 80,
      render: ({ context }: ControlProps) => (
        <ApplyRegion host={host} bar={bar} context={context} />
      ),
    },
  ];
}

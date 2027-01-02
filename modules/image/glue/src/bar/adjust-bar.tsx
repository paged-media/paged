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

// The adjustment bar (Direct Layout 09.53): while a Curves layer is the
// active one, its Channel, the Input of a point and its Output sit where a
// brush's options would, and Compare, held, hides the adjustment and shows
// it again on release. Only the layer's visibility moves; nothing is
// rasterized and the curve stays editable.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useRef } from "react";

import { activeLayer } from "../landing";
import type { ImageSession } from "../session";
import {
  follow,
  RASTER_CONTEXT,
  useFollowed,
  useValue,
  type Followed,
} from "./kit";
import { IMG_BAR } from "./messages";
import { barValue, type BarValue } from "./state";

const GROUP = "media.paged.image.bar.adjust";
const id = (k: string) => `media.paged.image.bar.curves.${k}`;

/** Curves `values`: per channel `n, n × (in, out)`. */
export function curvesOf(values: readonly number[]): [number, number][][] {
  const out: [number, number][][] = [];
  let at = 0;
  for (let c = 0; c < 4; c++) {
    const n = values[at] ?? 0;
    at += 1;
    const pts: [number, number][] = [];
    for (let k = 0; k < n; k++) {
      pts.push([values[at] ?? 0, values[at + 1] ?? 0]);
      at += 2;
    }
    out.push(pts);
  }
  return out;
}

export const curvesValues = (curves: readonly [number, number][][]) =>
  curves.flatMap((p) => [p.length, ...p.flat()]);

/** A channel's output at `input`: its point there, else the straight line
 *  between its neighbours (the identity with no points). */
export function curveOutputAt(
  pts: readonly [number, number][],
  input: number,
): number {
  const all = [...pts].sort((a, b) => a[0] - b[0]);
  const hit = all.find((p) => p[0] === input);
  if (hit) return hit[1];
  const below = [[0, 0] as [number, number], ...all]
    .filter((p) => p[0] < input)
    .at(-1)!;
  const above = [...all, [255, 255] as [number, number]].find(
    (p) => p[0] > input,
  )!;
  const f = (input - below[0]) / (above[0] - below[0]);
  return Math.round(below[1] + f * (above[1] - below[1]));
}

/** Write one point (input → output) on the active Curves layer. */
export async function setCurvePoint(
  session: ImageSession,
  channel: number,
  input: number,
  output: number,
): Promise<boolean> {
  const index = session.state().layers.active;
  const params = session.layerParams(index);
  if (params?.adjustment !== "curves") return false;
  const curves = curvesOf(params.values);
  const pts = (curves[channel] ?? []).filter((p) => p[0] !== input);
  pts.push([input, output]);
  pts.sort((a, b) => a[0] - b[0]);
  curves[channel] = pts;
  return session.setTypedAdjustment(index, curvesValues(curves));
}

/** Compare: hide the active adjustment while held, show it on release. */
export function compareAdjustment(
  session: ImageSession,
  holding: boolean,
): Promise<boolean> {
  const layer = activeLayer(session);
  if (!layer || layer.kind !== "adjustment") return Promise.resolve(false);
  return session.setLayerVisible(layer.index, !holding);
}

interface CurvesUi {
  channel: BarValue<number>;
  input: BarValue<number>;
}

/** Is a Curves layer the active one? */
export function curvesActive(session: ImageSession): boolean {
  const layer = activeLayer(session);
  return (
    layer !== null && session.layerParams(layer.index)?.adjustment === "curves"
  );
}

type CurvesReading = { name: string; output: number } | null;

function curvesReading(session: ImageSession, ui: CurvesUi): CurvesReading {
  const layer = activeLayer(session);
  const params = layer ? session.layerParams(layer.index) : null;
  if (!layer || params?.adjustment !== "curves") return null;
  const pts = curvesOf(params.values)[ui.channel.get()] ?? [];
  return { name: layer.name, output: curveOutputAt(pts, ui.input.get()) };
}

function Channel({ ui }: { ui: CurvesUi }) {
  const channel = useValue(ui.channel);
  return (
    <BarSegments
      id="image.curves.channel"
      label={t(IMG_BAR.channel)}
      value={String(channel)}
      options={[
        { value: "0", label: t(IMG_BAR.composite) },
        { value: "1", label: t(IMG_BAR.red) },
        { value: "2", label: t(IMG_BAR.green) },
        { value: "3", label: t(IMG_BAR.blue) },
      ]}
      onChange={(v) => ui.channel.set(Number(v))}
    />
  );
}

function PointField({
  host,
  session,
  ui,
  curves,
  part,
}: {
  host: BundleHost;
  session: ImageSession;
  ui: CurvesUi;
  curves: Followed<CurvesReading>;
  part: "input" | "output";
}) {
  const now = useFollowed(curves);
  const input = useValue(ui.input);
  const channel = useValue(ui.channel);
  const { NumericField } = host.widgets;
  // The output follows the channel and input chosen here.
  const output = now
    ? (curvesReading(session, ui)?.output ?? now.output)
    : null;
  return (
    <span data-image-bar-field={`curves.${part}`} data-channel={channel}>
      <NumericField
        value={now ? (part === "input" ? input : output) : null}
        min={0}
        max={255}
        step={1}
        precision={0}
        disabled={!now}
        ariaLabel={t(IMG_BAR[part])}
        onCommit={(v) => {
          const n = Math.round(Math.min(255, Math.max(0, v)));
          if (part === "input") ui.input.set(n);
          else void setCurvePoint(session, channel, input, n);
        }}
      />
    </span>
  );
}

function Compare({
  session,
  curves,
}: {
  session: ImageSession;
  curves: Followed<CurvesReading>;
}) {
  const now = useFollowed(curves);
  // Only a press that hid the layer shows it again on release (a pointer
  // leaving the button unpressed changes nothing).
  const held = useRef(false);
  return (
    <BarButton
      id="image.compare"
      label={t(IMG_BAR.compareHold)}
      unavailable={now ? null : t(IMG_BAR.notCurves)}
      onClick={() => {
        held.current = true;
        void compareAdjustment(session, true);
      }}
      onRelease={() => {
        if (!held.current) return;
        held.current = false;
        void compareAdjustment(session, false);
      }}
    />
  );
}

export function adjustBar(
  host: BundleHost,
  session: ImageSession,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const contexts = [RASTER_CONTEXT];
  const ui: CurvesUi = { channel: barValue(0), input: barValue(128) };
  const curves = follow(session, () => curvesReading(session, ui));
  const Layer = () => {
    const now = useFollowed(curves);
    return (
      <BarReadout
        id="image.curves.layer"
        text={now?.name ?? t(IMG_BAR.notCurves)}
      />
    );
  };
  const control = (
    k: string,
    label: string,
    minWidth: number,
    priority: number,
    render: ControlContribution["render"],
  ): ControlContribution => ({
    id: id(k),
    label,
    contexts,
    group: GROUP,
    type: "custom",
    minWidth,
    priority,
    render,
  });
  return {
    groups: [
      {
        id: GROUP,
        label: t(IMG_BAR.adjustGroup),
        contexts,
        order: 6,
        priority: 40,
        // Shown on every layer (a reason when it is not a Curves layer),
        // so it is the first to fold to its label.
        collapse: "label",
      },
    ],
    controls: [
      control("layer", t(IMG_BAR.layer), 72, 50, () => <Layer />),
      control("channel", t(IMG_BAR.channel), 180, 45, () => (
        <Channel ui={ui} />
      )),
      ...(["input", "output"] as const).map((part) =>
        control(part, t(IMG_BAR[part]), 56, 45, () => (
          <PointField
            host={host}
            session={session}
            ui={ui}
            curves={curves}
            part={part}
          />
        )),
      ),
      control("compare", t(IMG_BAR.compare), 72, 40, () => (
        <Compare session={session} curves={curves} />
      )),
    ],
  };
}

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

// The header of the painting, erasing, filling and shape tools (Direct
// Layout 10.15, 10.16 and 10.20): after the Target, ahead of the tool's own
// controls, what the next edit lands on.
//
//   · every tool: the active layer, and that it is locked
//   · History brushes: the state they paint from, chosen here, and the
//     pixels it could bring back, or why they cannot paint
//   · erasers: transparency, or why not; on a mask, white, which reveals
//   · Paint bucket, Gradient: the colours laid down and the area they take
//   · shapes: the size in pixels when the output is pixels

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { BarReadout } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import type { CSSProperties } from "react";

import type { HistorySource } from "../brush-dynamics";
import { toHex } from "../color-state";
import { historySourceChoices } from "../history-source";
import { activeLayer, fillColors, maskEffect } from "../landing";
import { lockReason } from "../layer-locks";
import type { ImageSession } from "../session";
import { follow, toolContext, useFollowed } from "./kit";
import { IMG_BAR } from "./messages";
import { SHAPE_TOOLS } from "./path-bar";

const GROUP = "media.paged.image.bar.landing";
const id = (k: string) => `media.paged.image.bar.landing.${k}`;

const HISTORY = ["historyBrush", "artHistoryBrush"] as const;
const PAINT = [
  "brush",
  "pencil",
  "mixerBrush",
  "colorReplacement",
  ...HISTORY,
] as const;
const ERASE = ["eraser", "backgroundEraser", "magicEraser"] as const;
const FILL = ["bucket", "gradient"] as const;

/** The layer the next edit lands on, by name; a shape drawn as a shape is a
 *  layer of its own above it. */
export function layerReading(session: ImageSession, shape: boolean) {
  const name = activeLayer(session)?.name;
  const locked = lockReason(session.state().layers, "pixels");
  const own = shape && session.vectors().state().mode === "shape";
  return {
    text: !name
      ? "—"
      : own
        ? t(IMG_BAR.aboveLayer, { name })
        : locked
          ? t(IMG_BAR.lockedLayer, { name })
          : name,
    // A locked layer takes a new layer above it all the same.
    locked: own ? null : locked,
  };
}

/** What an eraser leaves behind, or why it cannot. */
export function eraseReading(session: ImageSession) {
  if (maskEffect(session).onMask)
    return { kind: "mask" as const, text: t(IMG_BAR.erasesMask), why: null };
  const why = lockReason(session.state().layers, "erase");
  return why
    ? { kind: "locked" as const, text: t(IMG_BAR.erasesNothing), why }
    : { kind: "clear" as const, text: t(IMG_BAR.erasesClear), why: null };
}

/** The size a shape drawn as pixels comes out at, or that it stays vector. */
export function shapeOutput(session: ImageSession): string {
  const { source, ppi } = session.state();
  if (session.vectors().state().mode !== "pixels") return t(IMG_BAR.vector);
  if (!source) return "—";
  const size = { w: source.width, h: source.height };
  return ppi
    ? t(IMG_BAR.outputAt, { ...size, ppi: Math.round(ppi) })
    : t(IMG_BAR.outputOf, size);
}

const CHECKER: CSSProperties = {
  background:
    "repeating-conic-gradient(var(--pg-muted) 0 25%, transparent 0 50%) 50% / 6px 6px",
};

function Swatch({ style, label }: { style: CSSProperties; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      style={{
        display: "inline-block",
        width: 14,
        height: 14,
        border: "1px solid var(--pg-border)",
        borderRadius: 2,
        ...style,
      }}
    />
  );
}

const pair: CSSProperties = {
  display: "inline-flex",
  gap: 4,
  alignItems: "center",
};

export function landingBar(
  host: BundleHost,
  session: ImageSession,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const shapes = SHAPE_TOOLS.map(toolContext);
  const history = HISTORY.map(toolContext);
  const gradient = toolContext("gradient");
  const contexts = [...PAINT, ...ERASE, ...FILL, ...SHAPE_TOOLS, "type"].map(
    toolContext,
  );
  const layers = [false, true].map((shape) =>
    follow(session, () => layerReading(session, shape)),
  );
  const erase = follow(session, () => eraseReading(session));
  const fill = follow(session, () => {
    const { fg, bg } = fillColors(session);
    return {
      fg: toHex([...fg, 1]),
      bg: toHex([...bg, 1]),
      selected: session.state().selection !== null,
    };
  });
  const output = follow(session, () => shapeOutput(session));
  const source = follow(session, () => {
    const { source, name, refusal, region } = session.historyReading();
    return {
      source,
      name,
      refusal,
      bounds: region?.bounds ?? null,
      choices: historySourceChoices(session.state().history),
    };
  });

  const Layer = ({ shape }: { shape: boolean }) => {
    const now = useFollowed(layers[shape ? 1 : 0]!);
    return (
      <BarReadout
        id="image.landing.layer"
        text={now.text}
        {...(now.locked ? { tone: "warn" as const, title: now.locked } : {})}
      />
    );
  };
  const Source = () => {
    const now = useFollowed(source);
    const { Select } = host.widgets;
    const held = now.choices.some((c) => c.value === now.source);
    return (
      <span data-image-bar-field="landing.source">
        <Select
          value={now.source}
          options={[
            // A source whose step is gone keeps its place, named as gone.
            ...(held ? [] : [{ value: now.source, label: now.name }]),
            ...now.choices,
          ]}
          ariaLabel={t(IMG_BAR.historySource)}
          onChange={(v) =>
            session.setPaintToolOptions("history", {
              source: v as HistorySource,
            })
          }
        />
      </span>
    );
  };
  const Recovers = () => {
    const now = useFollowed(source);
    if (now.refusal)
      return (
        <BarReadout
          id="image.landing.recovers"
          tone="warn"
          text={now.refusal}
        />
      );
    const [x, y, w, h] = now.bounds ?? [];
    return (
      <BarReadout
        id="image.landing.recovers"
        text={
          now.bounds
            ? t(IMG_BAR.boundsOf, { x: x!, y: y!, w: w!, h: h! })
            : t(IMG_BAR.recoversNothing)
        }
      />
    );
  };
  const Erases = () => {
    const now = useFollowed(erase);
    return (
      <span style={pair}>
        {now.kind === "locked" ? null : (
          <Swatch
            label={now.text}
            style={now.kind === "mask" ? { background: "#ffffff" } : CHECKER}
          />
        )}
        <BarReadout
          id="image.landing.erases"
          text={now.text}
          {...(now.why ? { tone: "warn" as const, title: now.why } : {})}
        />
      </span>
    );
  };
  const Paint = ({ ramp }: { ramp: boolean }) => {
    const { fg, bg } = useFollowed(fill);
    return (
      <span
        data-image-bar-field="landing.paint"
        data-paint={ramp ? `${fg} ${bg}` : fg}
        style={pair}
      >
        <Swatch
          label={ramp ? `${fg} – ${bg}` : fg}
          style={
            ramp
              ? {
                  width: 40,
                  background: `linear-gradient(90deg, ${fg}, ${bg})`,
                }
              : { background: fg }
          }
        />
      </span>
    );
  };
  const Area = ({ ramp }: { ramp: boolean }) => {
    const { selected } = useFollowed(fill);
    const key = ramp
      ? selected
        ? "areaSelection"
        : "areaLayer"
      : selected
        ? "areaSimilarSelected"
        : "areaSimilar";
    return <BarReadout id="image.landing.area" text={t(IMG_BAR[key])} />;
  };
  const Output = () => (
    <BarReadout id="image.landing.output" text={useFollowed(output)} />
  );
  const control = (
    k: string,
    label: string,
    only: string[],
    priority: number,
    minWidth: number,
    render: ControlContribution["render"],
  ): ControlContribution => ({
    id: id(k),
    label,
    contexts: only,
    group: GROUP,
    type: "custom",
    priority,
    minWidth,
    render,
  });
  const fills = FILL.map(toolContext);
  return {
    groups: [
      {
        id: GROUP,
        label: t(IMG_BAR.landingGroup),
        contexts,
        // At the top: after the Target, ahead of the tool's own groups.
        order: 1,
        priority: 95,
        collapse: "never",
      },
    ],
    controls: [
      control("layer", t(IMG_BAR.layer), contexts, 96, 72, ({ context }) => (
        <Layer shape={shapes.includes(context)} />
      )),
      control("source", t(IMG_BAR.historySource), history, 94, 140, () => (
        <Source />
      )),
      control("recovers", t(IMG_BAR.recovers), history, 92, 120, () => (
        <Recovers />
      )),
      control(
        "erases",
        t(IMG_BAR.erases),
        ERASE.map(toolContext),
        94,
        96,
        () => <Erases />,
      ),
      control("paint", t(IMG_BAR.fillColor), fills, 94, 40, ({ context }) => (
        <Paint ramp={context === gradient} />
      )),
      control("area", t(IMG_BAR.fillArea), fills, 92, 96, ({ context }) => (
        <Area ramp={context === gradient} />
      )),
      control("output", t(IMG_BAR.output), shapes, 94, 96, () => <Output />),
    ],
  };
}

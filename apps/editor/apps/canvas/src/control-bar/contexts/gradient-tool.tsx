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

// The Gradient tool's bar (Direct Layout 09.32, editor ADR 1255), in the
// context of the Gradient tool in hand:
//
//   Target   what a drag of the tool sets: the selection's gradient fill
//            ("Frame fill"), said before the pointer lands, or why there is
//            none.
//   Mode     the tool's own option (Linear, Freeform points, Freeform
//            lines), drawn by the shell's tool-option group.
//   Stops    the fill's first and last stop as solid colours, each a chip
//            that opens the swatch chooser; a pick rewrites the shared
//            definition as one `editGradient` (one undo step, every user
//            of the gradient follows), the definition drawer's own write.
//            "Stops…" opens that drawer for the rest.
//   Axis     the selection's angle and length, the same object-model paths
//            a drag of the tool writes (`frameGradientFillAngle`,
//            `frameGradientFillLength`), drawn by the shell's property
//            field: a typed value is one undo step.
//
// Gradient Feather's ramp (its start and end opacity) and Mesh's node
// colour are those tools' own options and readouts, drawn by the shell's
// tool-option group.

import type { GradientDetail, SwatchSummary } from "@paged-media/client";
import {
  type ControlContribution,
  type ControlGroupContribution,
  lazyPart,
  SwatchChooser,
  useCanvasClient,
  useCollection,
  useEscapeHandler,
  useObjectProperty,
} from "@paged-media/shell";
import { toolContext } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { GRADIENT_SWATCH_TOOL_ID } from "@paged-media/tools";
import { Suspense, useState, type CSSProperties } from "react";

import {
  BarButton,
  BarReadout,
  buttonStyle,
  paintOf,
  popoverStyle,
} from "./kit";
import { OB } from "./messages";
import { useDocumentRead } from "./reads";
import { barContribution, fromCount, type BarContribution } from "./types";

export const GT = defineMessages("app.gradientToolBar", {
  target: "Target",
  targetTitle: "What a drag of the Gradient tool sets",
  frameFill: "Frame fill",
  noGradient: "No gradient fill",
  nothingSelected: "Nothing selected",
  stops: "Stops",
  start: "Start",
  startTitle: "The gradient's first stop",
  end: "End",
  endTitle: "The gradient's last stop",
  axis: "Axis",
  angle: "Angle",
  length: "Length",
  edit: "Stops…",
  editTitle: "Edit the gradient's stops; every object that uses it follows",
  needsGradient: "Fill the selection with a gradient swatch first",
  needsSelection: "Select an object with a gradient fill",
});

const CONTEXTS = [toolContext(GRADIENT_SWATCH_TOOL_ID)] as const;

// The definition drawer and its writes load the first time "Stops…" opens
// or a stop chip picks.
const loadDefinition = () => import("../../panels/color/gradient-definition");
const GradientDefinition = lazyPart(() =>
  loadDefinition().then((m) => ({ default: m.GradientDefinition })),
);

/** The selection's fill: its gradient (null when the fill is no gradient,
 *  undefined while it is read), and the paint the fill holds. */
function useFillGradient() {
  const client = useCanvasClient();
  const fill = useObjectProperty({ path: "frameFillColor" });
  const paint = paintOf(fill);
  const ref =
    paint.kind === "swatch" && paint.ref.startsWith("Gradient/")
      ? paint.ref
      : null;
  const detail = useDocumentRead<GradientDetail | null>(
    `gradient:${ref ?? ""}`,
    () => (ref ? client.gradientDetail(ref) : Promise.resolve(null)),
  );
  return { paint, ref, detail: ref ? detail : null };
}

/** The first or the last stop of `detail`, by position. */
export function endStop(detail: GradientDetail, which: "start" | "end") {
  const stops = [...detail.stops].sort((a, b) => a.locationPct - b.locationPct);
  return which === "start" ? stops[0] : stops.at(-1);
}

function Target() {
  const strings = useStrings();
  const { paint, ref } = useFillGradient();
  const words =
    paint.kind === "mixed"
      ? strings.t(OB.mixed)
      : ref
        ? strings.t(GT.frameFill)
        : paint.kind === "unread"
          ? strings.t(GT.nothingSelected)
          : strings.t(GT.noGradient);
  return (
    <BarReadout testId="gradient-target" title={strings.t(GT.targetTitle)}>
      {words}
    </BarReadout>
  );
}

/** A stop as a solid colour chip; a pick from the swatch chooser rewrites
 *  the definition with that stop's colour (one undo step). */
function StopChip({ which }: { which: "start" | "end" }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const swatches = useCollection<SwatchSummary>("swatches") ?? [];
  const { ref, detail } = useFillGradient();
  const [open, setOpen] = useState(false);
  const stop = detail ? endStop(detail, which) : undefined;
  const label = strings.t(which === "start" ? GT.startTitle : GT.endTitle);
  // A swatch the document does not list (Paper, in a document that never
  // named it) is named by its id, which is InDesign's name for it.
  const name = stop
    ? stop.color
      ? stop.resolvedRgbHex.toUpperCase()
      : (swatches.find((w) => w.selfId === stop.stopColorRef)?.name ??
        stop.stopColorRef.replace(/^Color\//, ""))
    : "—";
  const testId = `gradient-${which}`;
  useEscapeHandler({
    id: `paged.gradientToolBar.${which}`,
    tier: "menu",
    isActive: () => open,
    resolve: () => setOpen(false),
  });
  const pick = async (swatch: string) => {
    setOpen(false);
    if (!ref || !detail) return;
    const { draftOf, updateGradient } = await loadDefinition();
    const draft = draftOf(detail);
    const i = which === "start" ? 0 : draft.stops.length - 1;
    draft.stops[i] = { ...draft.stops[i]!, stopColorRef: swatch, color: null };
    await client.mutate(updateGradient(ref, draft)).catch(() => {});
  };
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        data-control-field={testId}
        data-stop-ref={stop?.stopColorRef}
        aria-label={`${label}: ${name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={detail ? label : strings.t(GT.needsGradient)}
        disabled={!detail}
        onClick={() => setOpen(!open)}
        style={buttonStyle}
      >
        <span
          aria-hidden="true"
          style={{
            ...chipStyle,
            background: stop ? stop.resolvedRgbHex : "transparent",
          }}
        />
        <span style={nameStyle}>{name}</span>
      </button>
      {open && detail ? (
        <div
          role="dialog"
          aria-label={label}
          data-paint-popover={testId}
          style={popoverStyle}
        >
          <SwatchChooser
            swatches={swatches.filter((s) => s.kind !== "none")}
            view="list"
            current={stop?.stopColorRef ?? null}
            label={label}
            // A stop is always a colour: the chooser offers no None here.
            onPick={(id) => {
              if (id) void pick(id);
            }}
          />
        </div>
      ) : null}
    </span>
  );
}

function StartStop() {
  return <StopChip which="start" />;
}

function EndStop() {
  return <StopChip which="end" />;
}

/** "Stops…": the definition drawer over the bar. */
function EditStops() {
  const strings = useStrings();
  const { ref } = useFillGradient();
  const [open, setOpen] = useState(false);
  useEscapeHandler({
    id: "paged.gradientToolBar.stops",
    tier: "menu",
    isActive: () => open,
    resolve: () => setOpen(false),
  });
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <BarButton
        testId="gradient-edit-stops"
        title={ref ? strings.t(GT.editTitle) : strings.t(GT.needsGradient)}
        disabled={!ref}
        pressed={open}
        onClick={() => setOpen(!open)}
      >
        {strings.t(GT.edit)}
      </BarButton>
      {open && ref ? (
        <div
          role="dialog"
          aria-label={strings.t(GT.editTitle)}
          data-gradient-stops-popover=""
          style={{ ...popoverStyle, width: 320, maxHeight: 520 }}
        >
          <Suspense fallback={null}>
            <GradientDefinition id={ref} onClose={() => setOpen(false)} />
          </Suspense>
        </div>
      ) : null}
    </span>
  );
}

const chipStyle: CSSProperties = {
  width: 14,
  height: 14,
  borderRadius: 2,
  border: "1px solid var(--chrome-divider)",
  flexShrink: 0,
};

const nameStyle: CSSProperties = {
  maxWidth: 96,
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const selected = fromCount(1, () => t(GT.needsSelection));

export function gradientToolContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("gradientTarget", t(GT.target), CONTEXTS, 10, {
      priority: 80,
      collapse: "label",
    }),
    g("gradientStops", t(GT.stops), CONTEXTS, 30, {
      priority: 70,
      collapse: "label",
      detail: { panel: "paged.swatches" },
    }),
    g("gradientAxis", t(GT.axis), CONTEXTS, 40, {
      priority: 75,
      collapse: "label",
    }),
  ];
  const controls: ControlContribution[] = [
    c("gradientTarget", "gradientTarget", t(GT.target), CONTEXTS, {
      type: "readout",
      minWidth: 88,
      render: Target,
    }),
    c("gradientStart", "gradientStops", t(GT.start), CONTEXTS, {
      type: "swatch",
      minWidth: 96,
      priority: 70,
      availability: selected,
      aliases: ["stop", "colour", "color"],
      render: StartStop,
    }),
    c("gradientEnd", "gradientStops", t(GT.end), CONTEXTS, {
      type: "swatch",
      minWidth: 96,
      priority: 70,
      availability: selected,
      aliases: ["stop", "colour", "color"],
      render: EndStop,
    }),
    c("gradientEditStops", "gradientStops", t(GT.edit), CONTEXTS, {
      type: "action",
      minWidth: 64,
      priority: 40,
      availability: selected,
      aliases: ["gradient", "ramp", "definition"],
      render: EditStops,
    }),
    c("gradientAngle", "gradientAxis", t(GT.angle), CONTEXTS, {
      type: "angle",
      property: "frameGradientFillAngle",
      minWidth: 72,
      priority: 75,
      availability: selected,
      aliases: ["gradient angle", "rotation"],
    }),
    c("gradientLength", "gradientAxis", t(GT.length), CONTEXTS, {
      type: "length",
      property: "frameGradientFillLength",
      minWidth: 80,
      priority: 70,
      availability: selected,
      aliases: ["gradient length"],
    }),
  ];
  return { groups, controls };
}

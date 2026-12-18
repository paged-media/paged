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

// The Fill and stroke picker's Gradients tab (Direct Layout 19.07; was the
// Gradients panel, `paged.gradients`). It loads the first time the tab
// opens; the shared definition behind Edit gradient… (19.06,
// `gradient-definition.tsx`) loads the first time that opens.
//
//   · THE LIST is the shell's one chooser over the document's gradients,
//     each with its ramp: a press applies the gradient to the destination
//     (the frame's fill or stroke, the text's fill) and nowhere else.
//   · THE PLACEMENT is the selected objects' own: angle and length of the
//     fill's or the stroke's gradient (`gradients.composition.ts`), the
//     fill's start, where the on-page handles stand, and for a stroke how
//     the ramp maps onto it. A length entry keeps the start where it is
//     and moves the far end. None of it touches the shared definition.
//   · CREATE FROM FILL… opens the typed form of core.createGradient with a
//     ramp from the destination's colour to Paper; EDIT GRADIENT… opens the
//     shared definition of the gradient the destination shows, or the one
//     picked in the list.
//   · How many objects share a gradient needs the engine's use counts,
//     which a later protocol adds; until then the tab says so.

import {
  lazy,
  Suspense,
  useState,
  useTransition,
  type CSSProperties,
} from "react";

import {
  CatalogRegistryProvider,
  CompositionRenderer,
  SwatchChooser,
  useCollectionRead,
  useObjectBinding,
  type ColorDestination,
  type ObjectField,
} from "@paged-media/shell";
import { LoadFailed, Segment } from "@paged-media/panel-kit";
import { formatLength, LengthInput, useDocumentUnit } from "@paged-media/ui";
import type { GradientSummary, Value } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { appCatalogRegistry } from "../catalog-registry";
import { CoreCommandButton } from "../../commands/core-command-dialog";
import { PLACEMENT_PATHS, placementComposition } from "./gradients.composition";

const GradientDefinition = lazy(() =>
  import("./gradient-definition").then((m) => ({
    default: m.GradientDefinition,
  })),
);

const M = defineMessages("app.gradientsTab", {
  gradients: "Gradients",
  fill: "Fill",
  stroke: "Stroke",
  current: "{well} · {name}",
  noGradient: "{well} · no gradient",
  shared: "Shared gradient",
  usesWait:
    "How many objects share a gradient is counted by a later engine version.",
  empty: "No gradients in this document. Create one from the fill.",
  loadFailed: "The document's gradients could not be read.",
  ownColours:
    "Inside this content the fill is its own color, which takes a color, not a gradient. On the page, a gradient applies to the frame.",
  textPlacement:
    "A gradient's angle and length are set on a frame: choose Frame above.",
  start: "Start",
  startX: "Start X",
  startY: "Start Y",
  startDefault: "Start · the frame's lower-left corner",
  mixed: "Mixed",
  handles: "Handles",
  handlesAt: "Start {start} · End {end}",
  endFromStart: "End · {length} from the start at {angle}°",
  endDefault: "End · the frame's width from the start at {angle}°",
  createFromFill: "Create from fill…",
  newGradient: "New gradient",
  editGradient: "Edit gradient…",
  noneToEdit: "This document has no gradients.",
  strokeMode: "Stroke gradient",
  within: "Within",
  along: "Along",
  across: "Across",
  withinHint: "Apply gradient within stroke",
  alongHint: "Apply gradient along stroke",
  acrossHint: "Apply gradient across stroke",
});

type View = { kind: "list" } | { kind: "definition"; id: string };

export function GradientsTab({
  destination,
  ownColours,
}: {
  destination: ColorDestination;
  /** The selection's colours are an edit context's own (WP4.10). */
  ownColours: boolean;
}) {
  const strings = useStrings();
  const [view, setView] = useState<View>({ kind: "list" });
  const [, startTransition] = useTransition();
  const open = (next: View) => startTransition(() => setView(next));
  return (
    <div data-gradients-tab={view.kind}>
      <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
        {view.kind === "definition" ? (
          <GradientDefinition
            key={view.id}
            id={view.id}
            onClose={() => open({ kind: "list" })}
          />
        ) : (
          <GradientList
            destination={destination}
            ownColours={ownColours}
            onEdit={(id) => open({ kind: "definition", id })}
            strings={strings}
          />
        )}
      </Suspense>
    </div>
  );
}

const isGradient = (ref: string | null): ref is string =>
  ref !== null && ref.startsWith("Gradient/");
const isColour = (ref: string | null): ref is string =>
  ref !== null && ref !== "" && ref !== "Swatch/None" && !isGradient(ref);

function GradientList({
  destination,
  ownColours,
  onEdit,
  strings,
}: {
  destination: ColorDestination;
  ownColours: boolean;
  onEdit: (id: string) => void;
  strings: ReturnType<typeof useStrings>;
}) {
  const read = useCollectionRead<GradientSummary>("gradients");
  const gradients = read.items ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const well =
    destination.target === "frameStroke" ||
    destination.target === "textStroke" ||
    destination.target === "defaultStroke"
      ? "stroke"
      : "fill";
  const wellWord = strings.t(well === "stroke" ? M.stroke : M.fill);
  const current = isGradient(destination.value)
    ? gradients.find((g) => g.selfId === destination.value)
    : undefined;
  const editTarget =
    (picked && gradients.some((g) => g.selfId === picked) ? picked : null) ??
    current?.selfId ??
    gradients[0]?.selfId ??
    null;
  const blocked = ownColours ? strings.t(M.ownColours) : destination.blocked;
  const frame =
    destination.target === "frameFill" || destination.target === "frameStroke";
  const fillColour = isColour(destination.value) ? destination.value : null;

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="flex flex-col gap-3" data-gradients-list="ready">
        <div className="flex flex-col gap-1 text-xs">
          <span data-gradient-current={current?.selfId ?? ""}>
            {current
              ? strings.t(M.current, { well: wellWord, name: current.name })
              : strings.t(M.noGradient, { well: wellWord })}
          </span>
          {current && (
            <span data-gradient-usage="gated" style={muted}>
              {strings.t(M.shared)} · {strings.t(M.usesWait)}
            </span>
          )}
        </div>
        {read.error !== null ? (
          <LoadFailed
            message={strings.t(M.loadFailed)}
            detail={read.error}
            onRetry={read.retry}
          />
        ) : read.items !== null && gradients.length === 0 ? (
          <div className="text-xs" style={muted} data-gradients-empty="">
            {strings.t(M.empty)}
          </div>
        ) : (
          <SwatchChooser
            swatches={[]}
            gradients={gradients}
            view="list"
            current={destination.value}
            onPick={(id) => {
              if (id !== null) destination.apply?.(id);
            }}
            pickBlocked={blocked}
            selected={new Set(picked ? [picked] : [])}
            onSelect={(id) => setPicked(id)}
            label={strings.t(M.gradients)}
          />
        )}
        {blocked !== null && (
          <div
            className="text-xs"
            role="note"
            data-gradients-blocked=""
            style={muted}
          >
            {blocked}
          </div>
        )}
        {frame ? (
          <Placement well={well} strings={strings} />
        ) : destination.context === "text" ? (
          <div className="text-xs" style={muted} data-gradient-placement="text">
            {strings.t(M.textPlacement)}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2" data-gradient-actions="">
          <CoreCommandButton
            op="createGradient"
            label={strings.t(M.createFromFill)}
            testId="gradient-from-fill"
            prefill={() => ({
              spec: {
                selfId: `Gradient/u${Date.now().toString(36)}`,
                name: strings.t(M.newGradient),
                kind: "Linear",
                stops: fillColour
                  ? [
                      { stopColor: fillColour, locationPct: 0 },
                      { stopColor: "Color/Paper", locationPct: 100 },
                    ]
                  : [
                      { stopColor: "Color/Paper", locationPct: 0 },
                      { stopColor: "Color/Black", locationPct: 100 },
                    ],
              },
            })}
          />
          <button
            type="button"
            data-action="edit-gradient"
            data-edit-target={editTarget ?? ""}
            disabled={editTarget === null}
            title={editTarget === null ? strings.t(M.noneToEdit) : undefined}
            onClick={() => {
              if (editTarget) onEdit(editTarget);
            }}
            style={buttonStyle}
          >
            {strings.t(M.editGradient)}
          </button>
        </div>
      </div>
    </CatalogRegistryProvider>
  );
}

/** The two numbers of a point (a `lengths` read, which the field carries
 *  as its plain array), or null (unset: `[]`, or mixed). */
function pointOf(field: ObjectField): [number, number] | null {
  const xs = (field.value as { value?: unknown } | null)?.value;
  return Array.isArray(xs) &&
    xs.length >= 2 &&
    typeof xs[0] === "number" &&
    typeof xs[1] === "number"
    ? [xs[0], xs[1]]
    : null;
}

function numberOf(field: ObjectField): number | null {
  const v = (field.value as { value?: unknown } | null)?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** The selected objects' own placement of the fill's or the stroke's
 *  gradient. */
function Placement({
  well,
  strings,
}: {
  well: "fill" | "stroke";
  strings: ReturnType<typeof useStrings>;
}) {
  const paths = PLACEMENT_PATHS[well];
  const angle = useObjectBinding({ scope: "element", path: paths.angle });
  const length = useObjectBinding({ scope: "element", path: paths.length });
  const start = useObjectBinding({
    scope: "element",
    path: "frameGradientFillStart",
  });
  const mode = useObjectBinding({
    scope: "element",
    path: "frameGradientStrokeMode",
  });
  return (
    <div className="flex flex-col gap-2" data-gradient-placement={well}>
      <CompositionRenderer composition={placementComposition(strings, well)} />
      {well === "fill" && <StartFields field={start} strings={strings} />}
      <HandleReadout
        start={well === "fill" ? start : null}
        angle={angle}
        length={length}
        strings={strings}
      />
      {well === "stroke" && <StrokeModeRow field={mode} strings={strings} />}
    </div>
  );
}

/** The fill gradient's start, where the selection has one of its own. */
function StartFields({
  field,
  strings,
}: {
  field: ObjectField;
  strings: ReturnType<typeof useStrings>;
}) {
  const at = pointOf(field);
  if (field.bindingState === "mixed") {
    return (
      <div className="text-xs" data-gradient-start="mixed">
        {strings.t(M.start)} · {strings.t(M.mixed)}
      </div>
    );
  }
  if (!at) {
    return (
      <div className="text-xs" style={muted} data-gradient-start="default">
        {strings.t(M.startDefault)}
      </div>
    );
  }
  // The field writes its value's `.value`: the point, as the engine's
  // `lengths`.
  const commit = (next: [number, number]) =>
    field.onCommit?.({ type: "text", value: next } as unknown as Value);
  return (
    <div
      className="flex items-center gap-2 text-xs"
      data-gradient-start={`${at[0]} ${at[1]}`}
    >
      <span className="flex-1">{strings.t(M.start)}</span>
      <LengthInput
        valuePt={at[0]}
        aria-label={strings.t(M.startX)}
        inputAttributes={{ "data-gradient-start-x": "" }}
        disabled={field.onCommit === null}
        onChangePt={() => {}}
        onCommitPt={(x) => commit([x, at[1]])}
      />
      <LengthInput
        valuePt={at[1]}
        aria-label={strings.t(M.startY)}
        inputAttributes={{ "data-gradient-start-y": "" }}
        disabled={field.onCommit === null}
        onChangePt={() => {}}
        onCommitPt={(y) => commit([at[0], y])}
      />
    </div>
  );
}

/** Where the on-page handles stand: the start, and the end the angle and
 *  the length put it at (engine ADR 1007: the axis runs from the start
 *  along (cos θ, −sin θ) of the item's own coordinates). */
function HandleReadout({
  start,
  angle,
  length,
  strings,
}: {
  start: ObjectField | null;
  angle: ObjectField;
  length: ObjectField;
  strings: ReturnType<typeof useStrings>;
}) {
  const unit = useDocumentUnit();
  if (
    angle.bindingState === "mixed" ||
    length.bindingState === "mixed" ||
    start?.bindingState === "mixed" ||
    angle.onCommit === null
  )
    return null;
  const theta = numberOf(angle) ?? 0;
  const l = numberOf(length);
  const s = start ? pointOf(start) : null;
  const deg = Math.round(theta * 100) / 100;
  const pair = (p: readonly [number, number]) =>
    `${formatLength(p[0], unit)}, ${formatLength(p[1], unit)}`;
  let words: string;
  let end: [number, number] | null = null;
  if (s && l !== null && l > 0) {
    const r = (theta * Math.PI) / 180;
    end = [s[0] + l * Math.cos(r), s[1] - l * Math.sin(r)];
    words = strings.t(M.handlesAt, { start: pair(s), end: pair(end) });
  } else if (l !== null && l > 0) {
    words = strings.t(M.endFromStart, {
      length: formatLength(l, unit),
      angle: deg,
    });
  } else {
    words = strings.t(M.endDefault, { angle: deg });
  }
  const pt = (p: readonly [number, number]) =>
    `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  return (
    <div
      className="text-xs"
      data-gradient-handles=""
      data-gradient-handle-start={s ? pt(s) : ""}
      data-gradient-handle-end={end ? pt(end) : ""}
    >
      <span style={muted}>{strings.t(M.handles)}</span> · {words}
    </div>
  );
}

const STROKE_MODES = [
  { value: "Within", label: M.within, hint: M.withinHint },
  { value: "Along", label: M.along, hint: M.alongHint },
  { value: "Across", label: M.across, hint: M.acrossHint },
] as const;

/** Within / Along / Across — `frameGradientStrokeMode` on the selection.
 *  A mixed selection presses none; no selection disables all three. */
function StrokeModeRow({
  field,
  strings,
}: {
  field: ObjectField;
  strings: ReturnType<typeof useStrings>;
}) {
  const inert = field.onCommit == null;
  const mode =
    field.value?.type === "text"
      ? (field.value.value as string) || "Within"
      : null;
  return (
    <div
      className="flex items-center justify-between gap-2"
      data-gradient-stroke-mode-row=""
      data-mixed={mode === null ? "" : undefined}
    >
      <span className="text-xs">{strings.t(M.strokeMode)}</span>
      <div
        role="group"
        aria-label={strings.t(M.strokeMode)}
        className="inline-flex overflow-hidden rounded-[6px] border border-input"
        style={{ opacity: inert ? 0.55 : 1 }}
      >
        {STROKE_MODES.map((opt, i) => {
          const active = mode === opt.value;
          return (
            <Segment
              key={opt.value}
              pressed={active}
              disabled={inert}
              data-gradient-stroke-mode={opt.value}
              title={strings.t(opt.hint)}
              className="h-[26px] px-2 text-[11px] cursor-pointer border-0 disabled:cursor-default"
              style={{
                borderRight:
                  i < STROKE_MODES.length - 1
                    ? "1px solid var(--pg-border)"
                    : "none",
                background: active
                  ? "var(--chrome-slot-active)"
                  : "var(--pg-bg)",
                color: active
                  ? "var(--chrome-icon-active)"
                  : "var(--pg-muted-fg)",
              }}
              onClick={() => {
                if (active) return;
                field.onCommit?.({ type: "text", value: opt.value } as Value);
              }}
            >
              {strings.t(opt.label)}
            </Segment>
          );
        })}
      </div>
    </div>
  );
}

const muted: CSSProperties = { color: "var(--pg-text-secondary)" };

const buttonStyle: CSSProperties = {
  height: 28,
  padding: "0 10px",
  borderRadius: "var(--density-field-radius, 4px)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
  cursor: "pointer",
};

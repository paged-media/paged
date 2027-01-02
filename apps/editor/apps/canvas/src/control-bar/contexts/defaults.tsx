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

// The control bar with nothing selected: the new objects' defaults (CB-2a,
// study 09.26). The scope is said first ("New objects"), so a change of a
// well reads as a default, never as a change on the page. They show what
// the next drawn object wears: the document's defaults (`doc`
// defaultFillColor, defaultStrokeColor, defaultStrokeWeight), and for one
// it does not name, the drawing tools' paint (a new document's shapes have
// a 1 pt black stroke). They are written through `host.objects`: each
// change is one undo step. None, Mixed and a weight of 0 are three
// different states, and None as a default is written as the swatch: an
// unset default would bring the black stroke back.
// Restore puts back the defaults from before the last change made here, as
// a step of its own: what was drawn in between keeps its colours, which an
// undo would not do (it would take the drawing back too).

import {
  createValueStore,
  documentScoped,
  NO_PAINT,
  useNormalGraphicsFramePaint,
  useObjectModel,
  useObjectProperty,
  useRegistries,
  useScoped,
  type ControlContribution,
  type ControlGroupContribution,
  type ShellObjectOp,
  type ValueStore,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { newObjectPaint } from "@paged-media/helpers";
import { t, useStrings } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import { NumField } from "../fields";
import { BarButton, BarReadout, PaintControl } from "./kit";
import { OB } from "./messages";
import { barContribution, type BarContribution } from "./types";

const DOCUMENT = [BAR_CONTEXT.document, BAR_CONTEXT.newObjects] as const;
const DOC = ["doc"] as const;

export const DEFAULT_PATHS = {
  fill: "defaultFillColor",
  stroke: "defaultStrokeColor",
  weight: "defaultStrokeWeight",
} as const;

export interface DefaultsTriple {
  fill: unknown;
  stroke: unknown;
  weight: unknown;
}

/** The defaults before the last change made on the bar (null: none). */
const PREVIOUS_DEFAULTS = documentScoped<ValueStore<DefaultsTriple | null>>(
  "paged.objectBar.previousDefaults",
  () => createValueStore<DefaultsTriple | null>(null),
);

function valueOf(state: { state: string; value?: unknown }): unknown {
  return state.state === "value" ? state.value : null;
}

/** A colour default as read: one the document does not name reads "". */
const named = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

/** The three defaults, what the next object wears (`shown`), and a write
 *  that remembers what it replaced. */
function useDefaults() {
  const model = useObjectModel();
  const previous = useScoped(PREVIOUS_DEFAULTS);
  const fill = useObjectProperty({ path: DEFAULT_PATHS.fill, targets: DOC });
  const stroke = useObjectProperty({
    path: DEFAULT_PATHS.stroke,
    targets: DOC,
  });
  const weight = useObjectProperty({
    path: DEFAULT_PATHS.weight,
    targets: DOC,
  });
  const now: DefaultsTriple = {
    fill: valueOf(fill.state),
    stroke: valueOf(stroke.state),
    weight: valueOf(weight.state),
  };
  const style = useNormalGraphicsFramePaint();
  const shown = newObjectPaint(
    {
      defaultFillColor: named(now.fill),
      defaultStrokeColor: named(now.stroke),
      defaultStrokeWeight: typeof now.weight === "number" ? now.weight : null,
    },
    style,
  );
  /** Write `next` (only what differs) as one step, remembering `now`. */
  const write = (next: Partial<DefaultsTriple>, label?: string) => {
    if (!model) return;
    const ops: ShellObjectOp[] = (Object.keys(next) as (keyof DefaultsTriple)[])
      .filter((k) => next[k] !== now[k])
      .map((k) => ({
        op: "set" as const,
        address: "doc",
        path: DEFAULT_PATHS[k],
        value: next[k],
      }));
    if (ops.length === 0) return;
    previous.set(now);
    void model.objects.batch(ops, label ? { label } : {}).catch(() => {});
  };
  return { fill, stroke, weight, now, shown, write, previous };
}

/** A well: its pick goes through `write`, so Restore can put it back. */
function DefaultWell({ which }: { which: "fill" | "stroke" }) {
  const strings = useStrings();
  const d = useDefaults();
  const field = d[which];
  const label = strings.t(which === "fill" ? OB.defaultFill : OB.defaultStroke);
  return (
    <PaintControl
      field={{
        ...field,
        state:
          field.state.state === "value"
            ? { ...field.state, value: d.shown[which] }
            : field.state,
        commit: field.commit
          ? (value: unknown) => {
              d.write({ [which]: value ?? NO_PAINT });
              return Promise.resolve({ ok: true } as never);
            }
          : null,
      }}
      testId={`default-${which}`}
      label={label}
    />
  );
}

function Scope() {
  const strings = useStrings();
  return (
    <BarReadout testId="defaults-scope" title={strings.t(OB.newObjectsTitle)}>
      {strings.t(OB.newObjects)}
    </BarReadout>
  );
}

function DefaultFill() {
  return <DefaultWell which="fill" />;
}

function DefaultStroke() {
  return <DefaultWell which="stroke" />;
}

/** In points whatever the document's unit, as an object's own stroke. */
function DefaultWeight() {
  const strings = useStrings();
  const d = useDefaults();
  return (
    <NumField
      bareLabel
      label={strings.t(OB.weight)}
      title={strings.t(OB.weightTitle)}
      value={d.weight.state.state === "value" ? d.shown.strokeWeight : null}
      unit="pt"
      digits={2}
      min={0}
      max={800}
      placeholder="—"
      onCommit={d.weight.commit ? (n) => d.write({ weight: n }) : null}
      fieldState={d.weight.state.state}
      testId="default-weight"
    />
  );
}

function Paint() {
  const strings = useStrings();
  const registries = useRegistries();
  const d = useDefaults();
  const writable = !!d.fill.commit && !!d.stroke.commit;
  return (
    <span style={{ display: "inline-flex", gap: 4 }}>
      <BarButton
        testId="defaults-swap"
        title={strings.t(OB.swapDefaultsTitle)}
        keys="Shift+X"
        disabled={!writable}
        onClick={() =>
          d.write({
            fill: d.shown.stroke ?? NO_PAINT,
            stroke: d.shown.fill ?? NO_PAINT,
          })
        }
      >
        {strings.t(OB.swapDefaults)}
      </BarButton>
      <BarButton
        testId="defaults-none"
        title={strings.t(OB.noFillTitle)}
        disabled={!writable}
        onClick={() => d.write({ fill: NO_PAINT })}
      >
        {strings.t(OB.noFill)}
      </BarButton>
      <BarButton
        testId="defaults-swatches"
        onClick={() =>
          void registries.commands
            .invoke("paged.panel.show.paged.swatches")
            .catch(() => {})
        }
      >
        {strings.t(OB.swatches)}
      </BarButton>
    </span>
  );
}

function Restore() {
  const strings = useStrings();
  const model = useObjectModel();
  const d = useDefaults();
  const previous = useSyncExternalStore(d.previous.subscribe, d.previous.get);
  return (
    <BarButton
      testId="defaults-restore"
      title={strings.t(OB.restoreTitle)}
      disabled={!previous || !model}
      onClick={() => {
        if (!previous || !model) return;
        const ops: ShellObjectOp[] = (
          Object.keys(DEFAULT_PATHS) as (keyof DefaultsTriple)[]
        )
          .filter((k) => previous[k] !== d.now[k])
          .map((k) => ({
            op: "set" as const,
            address: "doc",
            path: DEFAULT_PATHS[k],
            value: previous[k],
          }));
        d.previous.set(null);
        if (ops.length > 0) void model.objects.batch(ops).catch(() => {});
      }}
    >
      {strings.t(OB.restore)}
    </BarButton>
  );
}

export function defaultsContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("newObjects", t(OB.newObjects), DOCUMENT, 30, {
      priority: 45,
      detail: { panel: "paged.swatches" },
      compact: { hides: ["paged.layout.defaultsPaint"] },
    }),
  ];
  const controls: ControlContribution[] = [
    c("defaultsScope", "newObjects", t(OB.scope), DOCUMENT, {
      type: "readout",
      minWidth: 80,
      render: Scope,
    }),
    c("defaultFill", "newObjects", t(OB.defaultFill), DOCUMENT, {
      type: "swatch",
      property: DEFAULT_PATHS.fill,
      minWidth: 88,
      render: DefaultFill,
    }),
    c("defaultStroke", "newObjects", t(OB.defaultStroke), DOCUMENT, {
      type: "swatch",
      property: DEFAULT_PATHS.stroke,
      minWidth: 88,
      render: DefaultStroke,
    }),
    c("defaultWeight", "newObjects", t(OB.weight), DOCUMENT, {
      type: "number",
      unitPolicy: "points",
      property: DEFAULT_PATHS.weight,
      minWidth: 64,
      render: DefaultWeight,
    }),
    c("defaultsPaint", "newObjects", t(OB.paint), DOCUMENT, {
      minWidth: 136,
      render: Paint,
    }),
    c("defaultsRestore", "newObjects", t(OB.previous), DOCUMENT, {
      type: "action",
      minWidth: 64,
      render: Restore,
    }),
  ];
  return { groups, controls };
}

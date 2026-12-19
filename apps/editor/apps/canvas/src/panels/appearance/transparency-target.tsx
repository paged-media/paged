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

// Direct Layout 18.03 / 18.24 (ADR 1248, editor ADR 309) — the one
// transparency target of the editor. InDesign gives a page item four
// targets, each with its own opacity and blend mode (engine 0.71.8, core
// ADR 135): the Object, its Stroke, its Fill and its content (Text in a
// text frame, Graphic in a graphic frame). Appearance, Effects and
// Transparency pick the target here, so a target chosen in one is the
// target of the others; each reads and writes the target's own
// `frame*Opacity` / `frame*BlendMode` paths. The pick is editor state
// (`scoped`), not a module's.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  useObjectBinding,
  useScoped,
  useSelection,
  type ObjectField,
} from "@paged-media/shell";
import type { PropertyPath, Value } from "@paged-media/client";
import { KitSelect } from "@paged-media/ui";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { allBlendModes } from "./effects.composition";

const M = defineMessages("app.transparencyTarget", {
  target: "Target",
  object: "Object",
  stroke: "Stroke",
  fill: "Fill",
  text: "Text",
  graphic: "Graphic",
});

export type TargetId = "object" | "stroke" | "fill" | "content";

/** InDesign's transparency targets, in its panel order. */
export const TARGET_IDS: readonly TargetId[] = [
  "object",
  "stroke",
  "fill",
  "content",
];

const LABELS: Record<Exclude<TargetId, "content">, string> = {
  object: M.object,
  stroke: M.stroke,
  fill: M.fill,
};

const prop = (path: PropertyPath) => ({ path, scope: "element" as const });

// One opacity + blend pair per target, in key order (one hook per key).
const BINDINGS = {
  objectOpacity: prop("frameOpacity"),
  objectBlend: prop("frameBlendMode"),
  strokeOpacity: prop("frameStrokeOpacity"),
  strokeBlend: prop("frameStrokeBlendMode"),
  fillOpacity: prop("frameFillOpacity"),
  fillBlend: prop("frameFillBlendMode"),
  contentOpacity: prop("frameContentOpacity"),
  contentBlend: prop("frameContentBlendMode"),
};

const PICKED = documentScoped("transparencyTarget", () =>
  createValueStore<TargetId>("object"),
);

function lengthOf(v: Value | null): number | null {
  if (!v || v.type !== "length") return null;
  return v.value ?? null;
}

function textOf(v: Value | null): string {
  if (!v || v.type !== "text") return "";
  return v.value;
}

/** A target's setting as InDesign lists it ("Multiply 85%"): an unset
 *  blend reads Normal, an unset opacity 100 %; mixed reads —. */
export function targetSummary(
  strings: Strings,
  blend: ObjectField,
  opacity: ObjectField,
): string {
  if (blend.state.state !== "value" || opacity.state.state !== "value")
    return "—";
  const modes = allBlendModes(strings);
  const mode =
    modes.find((m) => m.value === textOf(blend.value))?.label ??
    modes[0]!.label;
  return `${mode} ${Math.round(lengthOf(opacity.value) ?? 100)}%`;
}

export interface TransparencyTargets {
  /** The target the panels edit: the one picked, or the Object when the
   *  selection does not carry it (a group has only the Object). */
  target: TargetId;
  setTarget: (id: TargetId) => void;
  /** The targets the selection carries; the Object always. */
  carried: (id: TargetId) => boolean;
  opacityOf: (id: TargetId) => ObjectField;
  blendOf: (id: TargetId) => ObjectField;
  label: (id: TargetId) => string;
  summary: (id: TargetId) => string;
  /** The object blend row (its schema members are the blend list). */
  blendRow: ObjectField["row"];
}

export function useTransparencyTargets(): TransparencyTargets {
  const strings = useStrings();
  const fields = {
    objectOpacity: useObjectBinding(BINDINGS.objectOpacity),
    objectBlend: useObjectBinding(BINDINGS.objectBlend),
    strokeOpacity: useObjectBinding(BINDINGS.strokeOpacity),
    strokeBlend: useObjectBinding(BINDINGS.strokeBlend),
    fillOpacity: useObjectBinding(BINDINGS.fillOpacity),
    fillBlend: useObjectBinding(BINDINGS.fillBlend),
    contentOpacity: useObjectBinding(BINDINGS.contentOpacity),
    contentBlend: useObjectBinding(BINDINGS.contentBlend),
  };
  const store = useScoped(PICKED);
  const picked = useSyncExternalStore(store.subscribe, store.get, store.get);
  const { elementSelection } = useSelection();
  const opacityOf = (id: TargetId) => fields[`${id}Opacity` as const];
  const blendOf = (id: TargetId) => fields[`${id}Blend` as const];
  const carried = (id: TargetId) =>
    id === "object" || opacityOf(id).state.state !== "absent";
  // InDesign names the content target by what the frame holds.
  const graphic =
    elementSelection.length > 0 &&
    elementSelection.every((id) => id.kind !== "textFrame");
  return {
    target: carried(picked) ? picked : "object",
    setTarget: (id) => store.set(id),
    carried,
    opacityOf,
    blendOf,
    label: (id) =>
      id === "content"
        ? strings.t(graphic ? M.graphic : M.text)
        : strings.t(LABELS[id]),
    summary: (id) => targetSummary(strings, blendOf(id), opacityOf(id)),
    blendRow: fields.objectBlend.row,
  };
}

/** The Target select of Appearance and Transparency: the targets the
 *  selection carries, the picked one shown. */
export function TargetSelect({ targets }: { targets: TransparencyTargets }) {
  const strings = useStrings();
  return (
    <div className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-xs" style={{ color: "var(--pg-muted-fg)" }}>
        {strings.t(M.target)}
      </span>
      <KitSelect
        aria-label={strings.t(M.target)}
        data-target-select=""
        value={targets.target}
        onChange={(e) => targets.setTarget(e.target.value as TargetId)}
      >
        {TARGET_IDS.filter(targets.carried).map((id) => (
          <option key={id} value={id}>
            {targets.label(id)}
          </option>
        ))}
      </KitSelect>
    </div>
  );
}

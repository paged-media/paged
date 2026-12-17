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

// SDK Phase 3 / gallery pixel-parity — Object/Transform panel,
// composed to the deep1 card (gallery-deep1.jsx `ObjectT`). Bespoke:
// the X/Y + W/H metrics are DERIVED projections (a projection the §11.5
// composition ceiling can't express).
//
// X / Y are WHERE THE OBJECT IS: its bounds through its item transform,
// the footprint the selection chrome draws (`page-position.ts`). They
// used to be `frameBounds`' top-left — the item's INNER box — and stood
// still after a nudge, a rotation or any move that writes the transform.
// Typing a value moves the selection by the difference through the
// nudge's own write (`translationPlan`), so read and write cannot
// disagree, for a rotated frame, a line, a pen path or a group alike.
// W / H stay the inner box's size: that is the frame's own width,
// rotated or not, as InDesign shows it.
//
//   [ref grid] Reference point         LIVE  (W2.4, client-side anchor)
//   [X …  | Y … ]   2-up prefixes      LIVE (translate)
//   [W …  | H … ] 🔒 2-up + lock        LIVE (resize) · lock = seam
//   Rotate & scale (open disclosure)
//     SmartDial micro Rotation          LIVE  (W2.3 decompose)
//     [100 % | 100 %] scale 2-up        LIVE  (W2.3 decompose)
//     [Flip H][Flip V] soft buttons     LIVE
//   Shape (open disclosure; editor ADR 310, `object-shape-section.tsx`)
//     a live polygon's sides + inset, an oval's pie angles, a
//     rectangle's four corners
//
// W2.3 (2026-06-06) — protocol v28 lands the transform-decompose
// primitive (engine gap 6/16). Read = decomposed components of the
// node's `item_transform`; write recomposes. `frameRotationAngle`
// (deg) / `frameScaleX` / `frameScaleY` (multiplier; 1.0 = 100%) read
// as `Value::Length`; `frameFlipH` / `frameFlipV` as `Value::Bool`
// (the engine reads the vertical flip too since engine ADR 192; Flip V
// was a seam until then, PN-251). All six apply to every path kind +
// Group.
//
// W2.4 (2026-06-07) — the 3×3 reference-point grid is now LIVE. The
// anchor is UI state, NOT model state (InDesign keeps it as a panel
// affordance too): the chosen 9-point anchor selects which corner /
// edge / centre of the frame stays FIXED when the user edits W/H (or
// scale). The math is pure client-side over the existing `frameBounds`
// path — no new op, no new PropertyPath.
//
// ADR 323 — CUSTOM WIDGETS KEPT (the schema cannot express a derived
// projection or a reference-point resize), but every model read/write
// goes through `host.objects` (`useObjectBinding`): W/H write
// `frameBounds`, rotation/scale/flip their decomposed paths, opacity
// `frameOpacity` — each an `ObjectFieldFrame` ("Bind to data…" + badges).
// X / Y stay on the nudge's own translation plan (`page-position.ts`):
// they are the transformed footprint, which no single schema path holds.

import {
  Icon,
  ObjectFieldFrame,
  PropertyField,
  ReferencePointGrid,
  useObjectBinding,
  useSelection,
} from "@paged-media/shell";
import { LengthInput, NumberInput, SmartDialMicro } from "@paged-media/ui";
import { useState } from "react";
import type { Value } from "@paged-media/client";

import { ObjectShapeSection } from "./object-shape-section";
import { usePagePosition } from "./page-position";
import { useAddressOfElement } from "../../document/object-model";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.objectTransformPanel", {
  referencePoint: "Reference point",
  width: "width",
  height: "height",
  widthPrefix: "W",
  heightPrefix: "H",
  lockAspect: "Lock aspect — awaiting engine support",
  opacity: "Opacity",
  opacityLabel: "opacity",
  rotateScale: "Rotate & scale",
  rotation: "Rotation",
  scaleX: "scale x",
  scaleY: "scale y",
  flipHorizontal: "Flip horizontal",
  flipH: "Flip H",
  flipVertical: "Flip vertical",
  flipV: "Flip V",
  groupTransform: "Group transform",
});

const BINDINGS = {
  bounds: { scope: "element" as const, path: "frameBounds" },
  opacity: { scope: "element" as const, path: "frameOpacity" },
  rotation: { scope: "element" as const, path: "frameRotationAngle" },
  scaleX: { scope: "element" as const, path: "frameScaleX" },
  scaleY: { scope: "element" as const, path: "frameScaleY" },
  flipH: { scope: "element" as const, path: "frameFlipH" },
  flipV: { scope: "element" as const, path: "frameFlipV" },
};

function unwrapBounds(
  v: Value | null,
): [number, number, number, number] | null {
  if (!v || v.type !== "bounds") return null;
  return v.value as [number, number, number, number];
}

/** A length, or null (mixed / absent). An UNSET length reads as the
 *  property's schema default (an untouched frame's opacity is 100 %, its
 *  scale 100 %), and 0 only where the schema names none (R3, ADR 249). */
function unwrapLength(
  v: Value | null,
  field?: { row: { default?: unknown } | null },
): number | null {
  if (!v || v.type !== "length") return null;
  if (v.value != null) return v.value;
  const d = field?.row?.default;
  return typeof d === "number" ? d : 0;
}

function unwrapBool(v: Value | null): boolean | null {
  if (!v || v.type !== "bool") return null;
  return v.value === true;
}

// W2.4 — the 9-point anchor as (col, row), col/row ∈ {0,1,2}. Index 0
// = top-left, 4 = centre, 8 = bottom-right (row-major, matching
// ReferencePointGrid + the IDML 9-point vocabulary).
function anchorFractions(index: number): { fx: number; fy: number } {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return { fx: col / 2, fy: row / 2 };
}

export function ObjectTransformPanel() {
  const strings = useStrings();
  const resolved = {
    bounds: useObjectBinding(BINDINGS.bounds),
    opacity: useObjectBinding(BINDINGS.opacity),
    rotation: useObjectBinding(BINDINGS.rotation),
    scaleX: useObjectBinding(BINDINGS.scaleX),
    scaleY: useObjectBinding(BINDINGS.scaleY),
    flipH: useObjectBinding(BINDINGS.flipH),
    flipV: useObjectBinding(BINDINGS.flipV),
  };
  const position = usePagePosition();
  const bounds = unwrapBounds(resolved.bounds.value);
  const opacity = unwrapLength(resolved.opacity.value, resolved.opacity);
  const canWrite = resolved.bounds.onCommit != null;
  const [rsOpen, setRsOpen] = useState(true);
  // W2.4 — reference-point anchor (UI state). Default top-left (0).
  const [anchorIdx, setAnchorIdx] = useState(0);

  // W2.3 transform-decompose reads (deg / multiplier / bool).
  const rotation = unwrapLength(resolved.rotation.value, resolved.rotation);
  // Scale is a 0..1+ multiplier engine-side; the kit shows percent.
  const scaleX = unwrapLength(resolved.scaleX.value, resolved.scaleX);
  const scaleY = unwrapLength(resolved.scaleY.value, resolved.scaleY);
  const flipH = unwrapBool(resolved.flipH.value);
  const flipV = unwrapBool(resolved.flipV.value);
  const canRotate = resolved.rotation.onCommit != null;
  const canScaleX = resolved.scaleX.onCommit != null;
  const canScaleY = resolved.scaleY.onCommit != null;
  const canFlipH = resolved.flipH.onCommit != null;
  const canFlipV = resolved.flipV.onCommit != null;

  // X / Y: the selection's footprint on the page (see the header).
  const x = position.box ? position.box.left : null;
  const y = position.box ? position.box.top : null;
  const canMove = position.box != null;
  // W / H and the reference-point resize: the INNER box, which is what
  // `frameBounds` writes. IDML bounds are [top, left, bottom, right].
  const innerX = bounds ? bounds[1] : null;
  const innerY = bounds ? bounds[0] : null;
  const w = bounds ? bounds[3] - bounds[1] : null;
  const h = bounds ? bounds[2] - bounds[0] : null;

  const commitBounds = (next: [number, number, number, number]) => {
    resolved.bounds.onCommit?.({ type: "bounds", value: next } as Value);
  };

  // W2.4 — resize keeping the chosen anchor point fixed. `nw`/`nh` are
  // the new width / height; the anchor's absolute position (a fraction
  // of the old box) is preserved by shifting the opposite edges. With
  // anchor = top-left (default) this collapses to the legacy
  // grow-right / grow-down behaviour.
  const commitWidth = (nw: number) => {
    if (innerX === null || innerY === null || w === null || h === null) return;
    const { fx } = anchorFractions(anchorIdx);
    const anchorX = innerX + fx * w;
    const left = anchorX - fx * nw;
    commitBounds([innerY, left, innerY + h, left + nw]);
  };
  const commitHeight = (nh: number) => {
    if (innerX === null || innerY === null || w === null || h === null) return;
    const { fy } = anchorFractions(anchorIdx);
    const anchorY = innerY + fy * h;
    const top = anchorY - fy * nh;
    commitBounds([top, innerX, top + nh, innerX + w]);
  };

  return (
    <div
      className="p-3 flex flex-col gap-[9px]"
      data-object-transform-panel="ready"
    >
      <div className="flex flex-col gap-[9px]" data-section="Object">
        {/* W2.4 — reference point (UI state). Selects which 9-point
            anchor of the frame stays fixed when W/H is edited. Pure
            client-side math over frameBounds — no engine convention
            needed (InDesign also keeps this as a panel affordance). */}
        <div
          className="mb-[3px] flex items-center gap-[14px]"
          data-reference-point-anchor={anchorIdx}
        >
          <ReferencePointGrid
            value={anchorIdx}
            disabled={!canWrite}
            onChange={(i) => setAnchorIdx(i)}
          />
          <span
            className="text-[10.5px]"
            style={{ color: "var(--pg-muted-fg)" }}
          >
            {strings.t(M.referencePoint)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2" data-position-cells>
          <LengthInput
            prefix="X"
            valuePt={x}
            disabled={!canMove}
            onChangePt={() => {}}
            onCommitPt={(nx) => {
              if (x === null) return;
              void position.moveBy(nx - x, 0);
            }}
            aria-label="x"
          />
          <LengthInput
            prefix="Y"
            valuePt={y}
            disabled={!canMove}
            onChangePt={() => {}}
            onCommitPt={(ny) => {
              if (y === null) return;
              void position.moveBy(0, ny - y);
            }}
            aria-label="y"
          />
        </div>
        <ObjectFieldFrame
          field={resolved.bounds}
          className="relative flex items-center gap-2"
          data-size-cells=""
        >
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
            <LengthInput
              prefix={strings.t(M.widthPrefix)}
              valuePt={w}
              min={0}
              disabled={!canWrite}
              onChangePt={() => {}}
              onCommitPt={(nw) => commitWidth(nw)}
              aria-label={strings.t(M.width)}
            />
            <LengthInput
              prefix={strings.t(M.heightPrefix)}
              valuePt={h}
              min={0}
              disabled={!canWrite}
              onChangePt={() => {}}
              onCommitPt={(nh) => commitHeight(nh)}
              aria-label={strings.t(M.height)}
            />
          </div>
          {/* Lock aspect — awaiting a constrain convention. */}
          <button
            type="button"
            disabled
            data-seam
            data-lock-aspect
            title={strings.t(M.lockAspect)}
            className="h-[28px] w-[28px] shrink-0 rounded-[6px] border border-input bg-background opacity-55"
          >
            <Icon
              name="ui-component"
              size={14}
              className="mx-auto"
              style={{ color: "var(--pg-muted-fg)" }}
            />
          </button>
        </ObjectFieldFrame>
        <ObjectFieldFrame
          field={resolved.opacity}
          className="relative grid grid-cols-[84px_1fr] items-center gap-2"
        >
          <span className="text-xs" style={{ color: "var(--pg-muted-fg)" }}>
            {strings.t(M.opacity)}
          </span>
          <NumberInput
            icon="ui-size"
            suffix="%"
            value={opacity}
            min={0}
            max={100}
            precision={0}
            disabled={resolved.opacity.onCommit == null}
            onChange={() => {}}
            onCommit={(next) => {
              resolved.opacity.onCommit?.({
                type: "length",
                value: next,
              } as Value);
            }}
            aria-label={strings.t(M.opacityLabel)}
          />
        </ObjectFieldFrame>
        {/* Rotate & scale — W2.3 transform-decompose. Read =
            decomposed components of item_transform; write recomposes. */}
        <div
          className="-mx-3 border-t border-input px-3"
          data-section="Rotate & scale"
        >
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-between border-0 bg-transparent py-[9px] text-left"
            data-section-toggle
            aria-expanded={rsOpen}
            onClick={() => setRsOpen(!rsOpen)}
          >
            <span
              className="whitespace-nowrap text-[12.5px] font-semibold"
              style={{ color: "var(--pg-fg)" }}
            >
              {strings.t(M.rotateScale)}
            </span>
            <Icon
              name={rsOpen ? "ui-chevron-down" : "ui-chevron-right"}
              size={14}
              style={{ color: "var(--pg-muted-fg)" }}
            />
          </button>
          {rsOpen && (
            <div className="flex flex-col gap-[9px] pb-3">
              <ObjectFieldFrame field={resolved.rotation}>
                <SmartDialMicro
                  label={strings.t(M.rotation)}
                  value={rotation}
                  min={-180}
                  max={180}
                  unit="°"
                  signed
                  disabled={!canRotate}
                  onChange={() => {
                    /* live updates ignored; commit on drag-end / wheel */
                  }}
                  onCommit={(next) => {
                    resolved.rotation.onCommit?.({
                      type: "length",
                      value: next,
                    } as Value);
                  }}
                />
              </ObjectFieldFrame>
              <div className="grid grid-cols-2 gap-2">
                <ObjectFieldFrame field={resolved.scaleX}>
                  <NumberInput
                    value={scaleX == null ? null : scaleX * 100}
                    icon="ui-size"
                    suffix="%"
                    min={0}
                    precision={0}
                    disabled={!canScaleX}
                    onChange={() => {}}
                    onCommit={(next) => {
                      resolved.scaleX.onCommit?.({
                        type: "length",
                        value: next / 100,
                      } as Value);
                    }}
                    aria-label={strings.t(M.scaleX)}
                  />
                </ObjectFieldFrame>
                <ObjectFieldFrame field={resolved.scaleY}>
                  <NumberInput
                    value={scaleY == null ? null : scaleY * 100}
                    icon="ui-size"
                    suffix="%"
                    min={0}
                    precision={0}
                    disabled={!canScaleY}
                    onChange={() => {}}
                    onCommit={(next) => {
                      resolved.scaleY.onCommit?.({
                        type: "length",
                        value: next / 100,
                      } as Value);
                    }}
                    aria-label={strings.t(M.scaleY)}
                  />
                </ObjectFieldFrame>
              </div>
              <div className="flex gap-[6px]">
                <ObjectFieldFrame
                  field={resolved.flipH}
                  className="relative flex flex-1"
                >
                  <button
                    type="button"
                    disabled={!canFlipH}
                    data-flip-h
                    data-on={flipH === true ? "true" : "false"}
                    title={strings.t(M.flipHorizontal)}
                    className="h-[28px] flex-1 rounded-[6px] border-0 text-xs font-semibold"
                    style={{
                      background: flipH
                        ? "var(--pg-primary)"
                        : "var(--pg-muted)",
                      color: flipH ? "var(--pg-primary-fg)" : "var(--pg-fg)",
                      opacity: canFlipH ? 1 : 0.55,
                    }}
                    onClick={() => {
                      resolved.flipH.onCommit?.({
                        type: "bool",
                        value: !(flipH === true),
                      } as Value);
                    }}
                  >
                    {strings.t(M.flipH)}
                  </button>
                </ObjectFieldFrame>
                <ObjectFieldFrame
                  field={resolved.flipV}
                  className="relative flex flex-1"
                >
                  <button
                    type="button"
                    disabled={!canFlipV}
                    data-flip-v
                    data-on={flipV === true ? "true" : "false"}
                    title={strings.t(M.flipVertical)}
                    className="h-[28px] flex-1 rounded-[6px] border-0 text-xs font-semibold"
                    style={{
                      background: flipV
                        ? "var(--pg-primary)"
                        : "var(--pg-muted)",
                      color: flipV ? "var(--pg-primary-fg)" : "var(--pg-fg)",
                      opacity: canFlipV ? 1 : 0.55,
                    }}
                    onClick={() => {
                      resolved.flipV.onCommit?.({
                        type: "bool",
                        value: !(flipV === true),
                      } as Value);
                    }}
                  >
                    {strings.t(M.flipV)}
                  </button>
                </ObjectFieldFrame>
              </div>
            </div>
          )}
        </div>
        {/* Editor ADR 310 — the live shape's parameters. */}
        <ObjectShapeSection />
      </div>
      <GroupTransformField />
    </div>
  );
}

/** ADR 323 §4 — a GROUP's own transform (`group:<id>` groupTransform:
 *  the matrix its children are drawn through) as a PropertyField on the
 *  selected groups — one batch = one undo step, "Bind to data…". */
function GroupTransformField() {
  const addressOfElement = useAddressOfElement();
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const groups = elementSelection.filter((id) => id.kind === "group");
  const key = groups.map((id) => JSON.stringify(id)).join("|");
  const targets = key
    ? key.split("|").map((j) => addressOfElement(JSON.parse(j)))
    : [];
  if (!targets.length) return null;
  return (
    <div
      className="flex flex-col gap-[9px]"
      data-section="Group"
      data-group-transform={targets.join(" ")}
    >
      <PropertyField
        path="groupTransform"
        label={strings.t(M.groupTransform)}
        targets={targets}
        schemaKind="group"
      />
    </div>
  );
}

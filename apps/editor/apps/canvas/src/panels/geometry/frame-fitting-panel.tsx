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

// The Frame Fitting panel (Direct Layout 18.07). Fitting a picture once
// and the rule a later resize follows are two things, so they are two
// sections:
//
//   Fit once, Focal point     picture-fit.tsx: the picture's placement now
//   When the frame changes    Auto-fit and its Resize rule: what a resize
//                             does (engine ADR 1397). Neither moves the
//                             picture when it is set.
//   Rotation about center, Crop and Reset crop
//
// Direct Layout 11.18 — the picture's own turn: a dial on
// `imageContentRotationAngle` (engine ADR 1393), which turns the picture
// about the centre of the frame's box and keeps its scale, mirror and the
// point under that centre; the frame's own angle and size stay. Wheel and
// arrow keys reach a FOCUSED dial only (SmartDialMicro), so scrolling the
// panel past it changes nothing.
//
// The focal point is `frameFittingReferencePoint`, the raw IDML
// `FittingAlignment` the read-side returns verbatim, over a row-major
// 3×3 index.

import {
  CatalogRegistryProvider,
  CompositionRenderer,
  ObjectFieldFrame,
  useObjectBinding,
} from "@paged-media/shell";
import { useOriginName } from "@paged-media/shell/control-bar";
import { SmartDialMicro } from "@paged-media/ui";
import type { Value } from "@paged-media/client";

import { appCatalogRegistry } from "../catalog-registry";
import {
  frameAutoFitComposition,
  frameFittingCropComposition,
  frameFittingFitComposition,
} from "./frame-fitting.composition";
import { PictureFit } from "./picture-fit";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.frameFittingPanel", {
  whenFrameChanges: "When the frame changes",
  resizeRule: "Resize rule",
  resizeKeeps: "Resizing the frame leaves the picture where it is.",
  resizeNeedsRule:
    "Choose a resize rule: without one the picture stays where it is.",
  resizeRefits: "Resizing the frame refits the picture around {point}.",
  resizeRefitsMixed:
    "Resizing a frame refits its picture around its focal point.",
  resetCrop: "Reset crop",
  rotationAboutCenter: "Rotation about center",
  pivotCenter: "Pivot · Center",
  resetAngle: "Reset angle",
});

// Row-major 3×3 ↔ IDML `FittingAlignment`, which takes the `AnchorPoint`
// names InDesign writes (not AutoSizingReferencePoint's `…Point` names;
// the engine reads and stores these, engine ADR 196).
// Index 0 = top-left … 8 = bottom-right.
const ANCHORS = [
  "TopLeftAnchor",
  "TopCenterAnchor",
  "TopRightAnchor",
  "LeftCenterAnchor",
  "CenterAnchor",
  "RightCenterAnchor",
  "BottomLeftAnchor",
  "BottomCenterAnchor",
  "BottomRightAnchor",
] as const;

// ADR 323 — the composition fields are migrated `PropertyField`s; the
// 9-point picker keeps its widget, reads/writes through `host.objects` and
// sits in an `ObjectFieldFrame` ("Bind to data…" + badges).
// `frameFittingReferencePoint` is `text` in the schema until core
// publishes the nine anchor members (ADR 132).
const element = (path: string) => ({ scope: "element" as const, path });
const REFERENCE_POINT = element("frameFittingReferencePoint");
const FITTING_TYPE = element("frameFittingType");
const AUTO_FIT = element("frameAutoFit");
const CROPS = element("frameFittingCrops");

/** The rules a resize refits by; the others leave the picture alone
 *  (the engine's `FitMode::from_idml`). */
const REFITS = new Set([
  "FillProportionally",
  "Proportionally",
  "ContentToFrame",
  "CenterContent",
  "ContentAwareFit",
]);

// Direct Layout 11.18 — the picture's angle in its frame (engine ADR 1393).
const CONTENT_ROTATION_BINDING = {
  value: { scope: "element" as const, path: "imageContentRotationAngle" },
};

/** The picture's angle, or null when mixed, absent, or when the picture
 *  fills its frame with no transform of its own to turn. */
function contentAngle(v: Value | null): number | null {
  if (!v || v.type !== "length") return null;
  return typeof v.value === "number" ? v.value : null;
}

/** The bound anchor as a grid index: the centre where the frame names
 *  none (or an unrecognised one), as the engine fits it; null when the
 *  frames disagree. */
function focalOf(v: Value | null, mixed: boolean): number | null {
  if (mixed) return null;
  const i =
    v?.type === "text"
      ? ANCHORS.indexOf(v.value as (typeof ANCHORS)[number])
      : -1;
  return i >= 0 ? i : 4;
}

const textOf = (v: Value | null) =>
  v?.type === "text" ? String(v.value ?? "") : "";

export function FrameFittingPanel() {
  const strings = useStrings();
  const originName = useOriginName();
  const refPoint = useObjectBinding(REFERENCE_POINT);
  const focal = focalOf(refPoint.value, refPoint.bindingState === "mixed");
  const pickFocal =
    refPoint.onCommit == null
      ? null
      : (i: number) =>
          refPoint.onCommit?.({ type: "text", value: ANCHORS[i] } as Value);

  const fitting = useObjectBinding(FITTING_TYPE);
  const autoFit = useObjectBinding(AUTO_FIT);
  const crops = useObjectBinding(CROPS);
  const cropped =
    crops.value?.type === "bounds" &&
    (crops.value.value as number[]).some((v) => v !== 0);

  const resizeNote = () => {
    if (autoFit.value?.type !== "bool" || autoFit.value.value !== true)
      return strings.t(M.resizeKeeps);
    if (fitting.bindingState !== "mixed" && !REFITS.has(textOf(fitting.value)))
      return strings.t(M.resizeNeedsRule);
    return focal === null
      ? strings.t(M.resizeRefitsMixed)
      : strings.t(M.resizeRefits, { point: originName(focal) });
  };

  const turn = useObjectBinding(CONTENT_ROTATION_BINDING.value);
  const angle = contentAngle(turn.value);
  const canTurn = turn.onCommit != null && angle !== null;
  const commitTurn = (next: number) => {
    turn.onCommit?.({ type: "length", value: next } as Value);
  };

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        className="p-3 flex flex-col gap-[9px]"
        data-frame-fitting-panel="ready"
      >
        <PictureFit at={focal} onPick={pickFocal}>
          {(picker) => (
            <ObjectFieldFrame
              field={refPoint}
              className="relative flex items-center gap-[10px]"
            >
              {picker}
            </ObjectFieldFrame>
          )}
        </PictureFit>
        <section className="flex flex-col gap-[6px]" data-resize-rules="">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {strings.t(M.whenFrameChanges)}
          </div>
          <CompositionRenderer composition={frameAutoFitComposition(strings)} />
          <CompositionRenderer
            composition={frameFittingFitComposition(
              strings,
              strings.t(M.resizeRule),
            )}
          />
          {autoFit.onCommit != null && (
            <p
              className="text-[10.5px] text-muted-foreground"
              data-resize-note=""
            >
              {resizeNote()}
            </p>
          )}
        </section>
        <ObjectFieldFrame
          field={turn}
          className="relative flex flex-col gap-[2px]"
          data-content-rotation=""
        >
          <SmartDialMicro
            label={strings.t(M.rotationAboutCenter)}
            value={angle}
            min={-180}
            max={180}
            unit="°"
            precision={2}
            signed
            disabled={!canTurn}
            onChange={() => {
              /* a drag previews on the dial; it commits on release */
            }}
            onCommit={commitTurn}
          />
          <div className="flex items-center justify-between gap-2">
            <span
              className="text-[10.5px]"
              style={{ color: "var(--pg-muted-fg)" }}
              data-content-rotation-pivot=""
            >
              {strings.t(M.pivotCenter)}
            </span>
            <button
              type="button"
              disabled={!canTurn || angle === 0}
              data-reset-content-angle=""
              className="h-[22px] rounded-[5px] border px-[8px] text-[10.5px] disabled:opacity-55"
              style={{ borderColor: "var(--pg-control-border)" }}
              onClick={() => commitTurn(0)}
            >
              {strings.t(M.resetAngle)}
            </button>
          </div>
        </ObjectFieldFrame>
        <CompositionRenderer
          composition={frameFittingCropComposition(strings)}
        />
        <button
          type="button"
          data-reset-crop=""
          disabled={crops.onCommit == null || !cropped}
          className="h-[22px] self-start rounded-[5px] border px-[8px] text-[10.5px] disabled:opacity-55"
          style={{ borderColor: "var(--pg-control-border)" }}
          onClick={() =>
            crops.onCommit?.({ type: "bounds", value: [0, 0, 0, 0] } as Value)
          }
        >
          {strings.t(M.resetCrop)}
        </button>
      </div>
    </CatalogRegistryProvider>
  );
}

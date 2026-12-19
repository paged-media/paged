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

// SDK Phase 5 / gallery pixel-parity — Frame Fitting panel. The
// deep1 card order: Fit segments → reference-point grid ("Align
// content") → Crop 4-up → auto-fit check rows.
// Rectangle-only — other kinds em-dash.
//
// Direct Layout 11.18 — the picture's own turn: a dial on
// `imageContentRotationAngle` (engine ADR 1393), which turns the picture
// about the centre of the frame's box and keeps its scale, mirror and the
// point under that centre; the frame's own angle and size stay. Wheel and
// arrow keys reach a FOCUSED dial only (SmartDialMicro), so scrolling the
// panel past it changes nothing.
//
// W2.3 (2026-06-06) — the reference-point grid flips LIVE on
// `frameFittingReferencePoint`. It's bespoke (not a composition leaf)
// because the 3×3 grid maps a row-major cell index ↔ the raw IDML
// `FittingAlignment` anchor string the read-side returns verbatim.

import {
  CatalogRegistryProvider,
  CompositionRenderer,
  ObjectFieldFrame,
  ReferencePointGrid,
  useObjectBinding,
} from "@paged-media/shell";
import { SmartDialMicro } from "@paged-media/ui";
import type { Value } from "@paged-media/client";

import { appCatalogRegistry } from "../catalog-registry";
import {
  frameFittingCropComposition,
  frameFittingFitComposition,
} from "./frame-fitting.composition";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.frameFittingPanel", {
  alignContent: "Align content",
  fillFrameProportionally: "Fill frame proportionally",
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
// 9-point grid and the fill action keep their widgets but read/write
// through `host.objects`; the grid sits in an `ObjectFieldFrame`
// ("Bind to data…" + badges). `frameFittingReferencePoint` is `text` in
// the schema until core publishes the nine anchor members (ADR 132).
const REFERENCE_POINT_BINDING = {
  value: { scope: "element" as const, path: "frameFittingReferencePoint" },
};

// W2.4 — the "Fill frame proportionally" action writes the existing
// `frameFittingType` enum to `"FillProportionally"` (a real persisted
// model property — not a client-side scale hack and not a new op).
const FITTING_TYPE_BINDING = {
  value: { scope: "element" as const, path: "frameFittingType" },
};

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

/** Resolve the bound anchor string to a grid index, or null when the
 *  value is absent / mixed / an unrecognised anchor (→ inert grid). */
function anchorToIndex(v: Value | null): number | null {
  if (!v || v.type !== "text") return null;
  const i = ANCHORS.indexOf(v.value as (typeof ANCHORS)[number]);
  return i >= 0 ? i : null;
}

/** Resolve `frameFittingType` to its current enum string, or null when
 *  absent / mixed. */
function fittingType(v: Value | null): string | null {
  if (!v || v.type !== "text") return null;
  return (v.value as string) ?? "";
}

export function FrameFittingPanel() {
  const strings = useStrings();
  const resolved = {
    value: useObjectBinding(REFERENCE_POINT_BINDING.value),
  };
  const refPoint = resolved.value;
  const index = anchorToIndex(refPoint.value);

  const fitting = useObjectBinding(FITTING_TYPE_BINDING.value);
  const fittingDisabled = fitting.onCommit == null;
  const isFillProp = fittingType(fitting.value) === "FillProportionally";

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
        <CompositionRenderer
          composition={frameFittingFitComposition(strings)}
        />
        <ObjectFieldFrame
          field={refPoint}
          className="relative my-[2px] flex items-center gap-[14px]"
        >
          <ReferencePointGrid
            value={index ?? 0}
            disabled={refPoint.onCommit == null}
            onChange={(i) => {
              refPoint.onCommit?.({
                type: "text",
                value: ANCHORS[i],
              } as Value);
            }}
          />
          <span
            className="text-[10.5px]"
            style={{ color: "var(--pg-muted-fg)" }}
          >
            {strings.t(M.alignContent)}
          </span>
        </ObjectFieldFrame>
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
        {/* W2.4 — fill-frame-proportionally action. Writes the real
            `frameFittingType` enum; reflects the current type so the
            button reads pressed when already FillProportionally. */}
        <button
          type="button"
          disabled={fittingDisabled}
          aria-pressed={isFillProp}
          data-fill-proportionally
          data-active={isFillProp ? "" : undefined}
          className="h-[28px] rounded-[6px] border px-[10px] text-[11px]"
          style={{
            borderColor: isFillProp
              ? "var(--pg-primary)"
              : "var(--pg-control-border)",
            background: isFillProp ? "var(--pg-primary)" : "var(--background)",
            color: isFillProp ? "var(--pg-primary-fg)" : "var(--pg-fg)",
            opacity: fittingDisabled ? 0.55 : 1,
          }}
          onClick={() => {
            fitting.onCommit?.({
              type: "text",
              value: "FillProportionally",
            } as Value);
          }}
        >
          {strings.t(M.fillFrameProportionally)}
        </button>
      </div>
    </CatalogRegistryProvider>
  );
}

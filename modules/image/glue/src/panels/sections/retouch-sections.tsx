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

// WP5.8 — the retouching surfaces: the Content-Aware Fill workspace (a
// dialog on the image panel, with its preview) and the Content-Aware
// Move and healing option sections. The Clone Source panel is
// `clone-source-panel.tsx`.
//
// Every component here is PURE over the state it is handed.

import { defineMessages, t } from "@paged-media/strings";
import { Checkbox, FieldSelect, Slider } from "@paged-media/panel-kit";

import type {
  CafWorkspace,
  HealOptions,
  MoveOptions,
  PendingMove,
} from "../../retouch";
import {
  CAF_OUTPUTS,
  COLOUR_ADAPTATIONS,
  ROTATION_ADAPTATIONS,
  SAMPLE_MODES,
  SPOT_TYPES,
  type CafOutput,
  type CafPreview,
  type ColourAdaptation,
  type FillSettings,
  type RotationAdaptation,
  type SampleMode,
  type SpotType,
} from "../../retouch-engine";
import { mono, note, panelTitle, row, sectionTitle } from "./styles";
import { NumberField } from "./number-field";

const M = defineMessages("image.caf", {
  title: "Content-Aware Fill",
  samplingArea: "Sampling area",
  auto: "Auto",
  rectangular: "Rectangular",
  custom: "Custom",
  showSampling: "Show sampling area",
  opacity: "Opacity",
  sampled: "{pct} % of the image is sampled",
  sampleAll: "Sample all layers",
  fillSettings: "Fill settings",
  colourAdaptation: "Color adaptation",
  rotationAdaptation: "Rotation adaptation",
  scale: "Scale",
  mirror: "Mirror",
  output: "Output to",
  preview: "Preview",
  noPreview: "No preview yet.",
  previewNote:
    "The preview is computed on a reduced copy around the selection; Fill " +
    "works at full resolution.",
  brushNote:
    "Paint the sampling area with the Sampling brush (in the healing tools); " +
    "Alt erases.",
  reset: "Reset",
  ok: "Fill",
  cancel: "Cancel",
  about:
    "PatchMatch over the sampling area, coarse to fine: the search reaches " +
    "every part of the area, a patch may be rotated, scaled or mirrored as " +
    "allowed, and the same settings give the same fill.",
});

const COLOUR_LABEL = defineMessages("image.cafColour", {
  none: "None",
  default: "Default",
  high: "High",
  "very-high": "Very high",
});
const ROTATION_LABEL = defineMessages("image.cafRotation", {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  full: "Full",
});
const OUTPUT_LABEL = defineMessages("image.cafOutput", {
  current: "Current layer",
  "new-layer": "New layer",
  duplicate: "Duplicate layer",
});
export const SAMPLE_LABEL = defineMessages("image.sampleMode", {
  current: "Current layer",
  below: "Current & below",
  all: "All layers",
});
const SPOT_LABEL = defineMessages("image.spotType", {
  "content-aware": "Content-aware",
  "create-texture": "Create texture",
  proximity: "Proximity match",
});

/** Paint a preview into a canvas element (a ref callback). */
function drawPreview(el: HTMLCanvasElement | null, p: CafPreview | null) {
  if (!el || !p) return;
  el.width = p.width;
  el.height = p.height;
  const ctx = el.getContext?.("2d");
  if (!ctx || typeof ImageData === "undefined") return;
  ctx.putImageData(
    new ImageData(new Uint8ClampedArray(p.rgba), p.width, p.height),
    0,
    0,
  );
}

export interface CafPatch {
  sampling?: CafWorkspace["sampling"];
  showSampling?: boolean;
  overlayOpacity?: number;
  sampleAll?: boolean;
  output?: CafOutput;
  fill?: Partial<FillSettings>;
}

/** THE CONTENT-AWARE FILL WORKSPACE — sampling area, fill settings,
 *  output and the preview, with OK / Cancel. */
export function ContentAwareFillWorkspace({
  caf,
  busy,
  onChange,
  onReset,
  onOk,
  onCancel,
}: {
  caf: CafWorkspace;
  busy: boolean;
  onChange: (patch: CafPatch) => void;
  onReset: () => void;
  onOk: () => void;
  onCancel: () => void;
}) {
  return (
    <div data-image-caf-workspace>
      <div style={panelTitle}>{t(M.title)}</div>
      <div style={sectionTitle}>{t(M.samplingArea)}</div>
      <div className="pg-row" role="radiogroup">
        {(
          [
            ["auto", M.auto],
            ["rect", M.rectangular],
            ["custom", M.custom],
          ] as const
        ).map(([v, label]) => (
          <label key={v}>
            <input
              type="radio"
              name="pg-image-caf-sampling"
              data-image-caf-sampling={v}
              checked={caf.sampling === v}
              disabled={busy}
              onChange={() => onChange({ sampling: v })}
            />
            {t(label)}
          </label>
        ))}
      </div>
      <div className="pg-row">
        <label htmlFor="pg-image-caf-show">{t(M.showSampling)}</label>
        <Checkbox
          label={null}
          checked={caf.showSampling}
          onChange={(on) => onChange({ showSampling: on })}
          inputProps={{ id: "pg-image-caf-show", "data-image-caf-show": true }}
        />
      </div>
      <div className="pg-slider-row">
        <label htmlFor="pg-image-caf-opacity">{t(M.opacity)}</label>
        <Slider
          id="pg-image-caf-opacity"
          min={0}
          max={100}
          data-image-caf-opacity
          value={Math.round(caf.overlayOpacity * 100)}
          onChange={(v) => onChange({ overlayOpacity: v / 100 })}
        />
      </div>
      <div style={note} data-image-caf-sampled>
        {t(M.sampled, { pct: Math.round(caf.sampledFraction * 1000) / 10 })}
      </div>
      <div style={note}>{t(M.brushNote)}</div>
      <div className="pg-row">
        <label htmlFor="pg-image-caf-all">{t(M.sampleAll)}</label>
        <Checkbox
          label={null}
          checked={caf.sampleAll}
          onChange={(on) => onChange({ sampleAll: on })}
          inputProps={{
            id: "pg-image-caf-all",
            "data-image-caf-sample-all": true,
          }}
        />
      </div>

      <div style={sectionTitle}>{t(M.fillSettings)}</div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-caf-colour">
          {t(M.colourAdaptation)}
        </label>
        <FieldSelect
          id="pg-image-caf-colour"
          data-image-caf-colour
          value={caf.fill.colour}
          onChange={(e) =>
            onChange({ fill: { colour: e.target.value as ColourAdaptation } })
          }
        >
          {COLOUR_ADAPTATIONS.map((v) => (
            <option key={v} value={v}>
              {t(COLOUR_LABEL[v])}
            </option>
          ))}
        </FieldSelect>
      </div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-caf-rotation">
          {t(M.rotationAdaptation)}
        </label>
        <FieldSelect
          id="pg-image-caf-rotation"
          data-image-caf-rotation
          value={caf.fill.rotation}
          onChange={(e) =>
            onChange({
              fill: { rotation: e.target.value as RotationAdaptation },
            })
          }
        >
          {ROTATION_ADAPTATIONS.map((v) => (
            <option key={v} value={v}>
              {t(ROTATION_LABEL[v])}
            </option>
          ))}
        </FieldSelect>
      </div>
      <div className="pg-row">
        <label htmlFor="pg-image-caf-scale">{t(M.scale)}</label>
        <Checkbox
          label={null}
          checked={caf.fill.scale}
          onChange={(on) => onChange({ fill: { scale: on } })}
          inputProps={{
            id: "pg-image-caf-scale",
            "data-image-caf-scale": true,
          }}
        />
      </div>
      <div className="pg-row">
        <label htmlFor="pg-image-caf-mirror">{t(M.mirror)}</label>
        <Checkbox
          label={null}
          checked={caf.fill.mirror}
          onChange={(on) => onChange({ fill: { mirror: on } })}
          inputProps={{
            id: "pg-image-caf-mirror",
            "data-image-caf-mirror": true,
          }}
        />
      </div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-caf-output">
          {t(M.output)}
        </label>
        <FieldSelect
          id="pg-image-caf-output"
          data-image-caf-output
          value={caf.output}
          onChange={(e) => onChange({ output: e.target.value as CafOutput })}
        >
          {CAF_OUTPUTS.map((v) => (
            <option key={v} value={v}>
              {t(OUTPUT_LABEL[v])}
            </option>
          ))}
        </FieldSelect>
      </div>

      <div style={sectionTitle}>{t(M.preview)}</div>
      {caf.preview ? (
        <canvas
          data-image-caf-preview
          data-width={caf.preview.width}
          data-height={caf.preview.height}
          style={{ maxWidth: "100%", imageRendering: "auto" }}
          ref={(el) => drawPreview(el, caf.preview)}
        />
      ) : (
        <div style={note} data-image-caf-no-preview>
          {caf.previewNote ?? t(M.noPreview)}
        </div>
      )}
      <div style={note}>{t(M.previewNote)}</div>

      <div className="pg-row">
        <button
          type="button"
          data-image-caf-reset
          disabled={busy}
          onClick={onReset}
        >
          {t(M.reset)}
        </button>
        <span>
          <button
            type="button"
            data-image-caf-cancel
            disabled={busy}
            onClick={onCancel}
          >
            {t(M.cancel)}
          </button>
          <button
            type="button"
            data-image-caf-ok
            disabled={busy}
            onClick={onOk}
          >
            {t(M.ok)}
          </button>
        </span>
      </div>
      <div style={note}>{t(M.about)}</div>
    </div>
  );
}

// ── Content-Aware Move and healing options ───────────────────────────

const MV = defineMessages("image.caMove", {
  title: "Content-Aware Move",
  mode: "Mode",
  move: "Move",
  extend: "Extend",
  structure: "Structure",
  colour: "Color",
  transformOnDrop: "Transform on drop",
  sampleAll: "Sample all layers",
  pending: "Moved by {dx}, {dy} px",
  scale: "Scale (%)",
  angle: "Angle (°)",
  commit: "Commit",
  cancel: "Cancel",
  note:
    "Drag the selection with the Content-Aware Move tool. Structure 7 keeps " +
    "the moved pixels exactly and re-synthesizes only the seam; 1 blends a " +
    "wide band. Color adapts the moved pixels' tone to their new place.",
});

const HL = defineMessages("image.heal", {
  title: "Healing",
  diffusion: "Diffusion",
  spotType: "Spot healing type",
  sample: "Sample",
  note:
    "Diffusion sets how far the tone correction spreads into the healed " +
    "area: low keeps grain and fine detail, high suits smooth areas.",
});

export function RetouchOptionsSection({
  move,
  pending,
  heal,
  busy,
  onMove,
  onTransform,
  onCommit,
  onCancel,
  onHeal,
}: {
  move: MoveOptions;
  pending: PendingMove | null;
  heal: HealOptions;
  busy: boolean;
  onMove: (patch: Partial<MoveOptions>) => void;
  onTransform: (patch: Partial<PendingMove>) => void;
  onCommit: () => void;
  onCancel: () => void;
  onHeal: (patch: Partial<HealOptions>) => void;
}) {
  return (
    <div data-image-retouch-options>
      <div style={sectionTitle}>{t(MV.title)}</div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-cam-mode">
          {t(MV.mode)}
        </label>
        <FieldSelect
          id="pg-image-cam-mode"
          data-image-cam-mode
          value={move.mode}
          onChange={(e) =>
            onMove({ mode: e.target.value === "extend" ? "extend" : "move" })
          }
        >
          <option value="move">{t(MV.move)}</option>
          <option value="extend">{t(MV.extend)}</option>
        </FieldSelect>
      </div>
      <div className="pg-row">
        <span>{t(MV.structure)}</span>
        <NumberField
          min={1}
          max={7}
          value={move.structure}
          onChange={(v) => onMove({ structure: v })}
          ariaLabel={t(MV.structure)}
          hook={{ "data-image-cam-structure": true }}
        />
      </div>
      <div className="pg-row">
        <span>{t(MV.colour)}</span>
        <NumberField
          min={0}
          max={10}
          value={move.colour}
          onChange={(v) => onMove({ colour: v })}
          ariaLabel={t(MV.colour)}
          hook={{ "data-image-cam-colour": true }}
        />
      </div>
      <div className="pg-row">
        <label htmlFor="pg-image-cam-tod">{t(MV.transformOnDrop)}</label>
        <Checkbox
          label={null}
          checked={move.transformOnDrop}
          onChange={(on) => onMove({ transformOnDrop: on })}
          inputProps={{
            id: "pg-image-cam-tod",
            "data-image-cam-transform-on-drop": true,
          }}
        />
      </div>
      <div className="pg-row">
        <label htmlFor="pg-image-cam-all">{t(MV.sampleAll)}</label>
        <Checkbox
          label={null}
          checked={move.sampleAll}
          onChange={(on) => onMove({ sampleAll: on })}
          inputProps={{
            id: "pg-image-cam-all",
            "data-image-cam-sample-all": true,
          }}
        />
      </div>
      {pending ? (
        <div data-image-cam-pending>
          <div style={{ ...row, ...mono }}>
            {t(MV.pending, { dx: pending.dx, dy: pending.dy })}
          </div>
          <div className="pg-row">
            <span>{t(MV.scale)}</span>
            <NumberField
              min={5}
              max={2000}
              value={pending.scale}
              onChange={(v) => onTransform({ scale: v })}
              ariaLabel={t(MV.scale)}
              hook={{ "data-image-cam-scale": true }}
            />
          </div>
          <div className="pg-row">
            <span>{t(MV.angle)}</span>
            <NumberField
              min={-180}
              max={180}
              value={pending.angle}
              onChange={(v) => onTransform({ angle: v })}
              ariaLabel={t(MV.angle)}
              hook={{ "data-image-cam-angle": true }}
            />
          </div>
          <div className="pg-row">
            <button
              type="button"
              data-image-cam-cancel
              disabled={busy}
              onClick={onCancel}
            >
              {t(MV.cancel)}
            </button>
            <button
              type="button"
              data-image-cam-commit
              disabled={busy}
              onClick={onCommit}
            >
              {t(MV.commit)}
            </button>
          </div>
        </div>
      ) : null}
      <div style={note}>{t(MV.note)}</div>

      <div style={sectionTitle}>{t(HL.title)}</div>
      <div className="pg-slider-row">
        <label htmlFor="pg-image-heal-diffusion">{t(HL.diffusion)}</label>
        <Slider
          id="pg-image-heal-diffusion"
          min={1}
          max={7}
          step={1}
          data-image-heal-diffusion
          value={heal.diffusion}
          onChange={(v) => onHeal({ diffusion: v })}
        />
        <span style={mono}>{heal.diffusion}</span>
      </div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-heal-spot">
          {t(HL.spotType)}
        </label>
        <FieldSelect
          id="pg-image-heal-spot"
          data-image-heal-spot
          value={heal.spotType}
          onChange={(e) => onHeal({ spotType: e.target.value as SpotType })}
        >
          {SPOT_TYPES.map((v) => (
            <option key={v} value={v}>
              {t(SPOT_LABEL[v])}
            </option>
          ))}
        </FieldSelect>
      </div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-heal-sample">
          {t(HL.sample)}
        </label>
        <FieldSelect
          id="pg-image-heal-sample"
          data-image-heal-sample
          value={heal.sample}
          onChange={(e) => onHeal({ sample: e.target.value as SampleMode })}
        >
          {SAMPLE_MODES.map((v) => (
            <option key={v} value={v}>
              {t(SAMPLE_LABEL[v])}
            </option>
          ))}
        </FieldSelect>
      </div>
      <div style={note}>{t(HL.note)}</div>
    </div>
  );
}

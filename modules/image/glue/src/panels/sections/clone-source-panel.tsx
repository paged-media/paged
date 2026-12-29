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

// The CLONE SOURCE panel (WP5.8; Direct Layout 25.03). Five saved
// sources, one row each: its sample miniature and anchor, or Empty, and
// for a set source its transform. The rows are one radio group: the arrow
// keys move between them and the focused source becomes the active one,
// the one a clone or healing stroke samples from. Set source arms the
// next click of a sampling tool to set the active source's anchor, as an
// Alt-click does. Reset transform resets the active source only. Video
// frame offsets have no place here: the image module has no video.
//
// The body is PURE over the state it is handed; the panel factory reads
// the session through a live view (react-live).

import type { BundleHost } from "@paged-media/plugin-api";
import {
  Checkbox,
  ChoiceGroup,
  ChoiceRow,
  FieldSelect,
} from "@paged-media/panel-kit";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { defineMessages, t } from "@paged-media/strings";
import * as React from "react";

import type {
  CloneOverlayOptions,
  CloneSourceSlot,
  CloneSourceState,
} from "../../retouch";
import { CLONE_SOURCE_COUNT } from "../../retouch";
import { SAMPLE_MODES, type SampleMode } from "../../retouch-engine";
import type { ImageSession } from "../../session";
import { SAMPLE_LABEL } from "./retouch-sections";
import { note, row } from "./styles";

const CS = defineMessages("image.cloneSource", {
  saved: "Saved sources",
  slotSet: "{n} · {x}, {y} px",
  slotEmpty: "{n} · Empty",
  transform: "Width {w}% · Height {h}%",
  turned: "{angle}°",
  flippedH: "Flipped horizontal",
  flippedV: "Flipped vertical",
  source: "Source {n}",
  offset: "Offset",
  offsetAuto: "at the first dab",
  width: "W (%)",
  height: "H (%)",
  angle: "Angle (°)",
  flipH: "Flip horizontal",
  flipV: "Flip vertical",
  reset: "Reset transform",
  showOverlay: "Show overlay",
  opacity: "Opacity",
  clipped: "Clipped",
  autoHide: "Auto hide",
  invert: "Invert",
  sample: "Sample",
  aligned: "Aligned",
  setSource: "Set source",
  cancel: "Cancel",
  hint: "Alt-click the image to sample into slot {n}.",
  armed:
    "Click the image with the Clone stamp or a healing brush to sample into slot {n}.",
  note:
    "Alt-click with the Clone stamp or the Healing brush sets the active " +
    "source. Each source keeps its own offset, scale, angle and flip.",
});

const thumb: React.CSSProperties = {
  width: 24,
  height: 24,
  flex: "none",
  border: "1px solid var(--pg-border, #e3e3e3)",
  borderRadius: 2,
  imageRendering: "pixelated",
  objectFit: "cover",
};

/** A set source's transform, in words ("Width 100% · Height 100%"). */
export function slotTransformLabel(slot: CloneSourceSlot): string {
  return [
    t(CS.transform, {
      w: Math.abs(slot.scaleW),
      h: Math.abs(slot.scaleH),
    }),
    slot.angle !== 0 ? t(CS.turned, { angle: slot.angle }) : null,
    slot.scaleW < 0 ? t(CS.flippedH) : null,
    slot.scaleH < 0 ? t(CS.flippedV) : null,
  ]
    .filter((x): x is string => x !== null)
    .join(" · ");
}

export function CloneSourceBody({
  host,
  cs,
  aligned,
  busy,
  onSelect,
  onSlot,
  onReset,
  onOverlay,
  onSample,
  onAligned,
  onArm,
}: {
  host: BundleHost;
  cs: CloneSourceState;
  aligned: boolean;
  busy: boolean;
  onSelect: (i: number) => void;
  onSlot: (i: number, patch: Partial<CloneSourceSlot>) => void;
  onReset: (i: number) => void;
  onOverlay: (patch: Partial<CloneOverlayOptions>) => void;
  onSample: (s: SampleMode) => void;
  onAligned: (a: boolean) => void;
  onArm: (on: boolean) => void;
}) {
  const { NumericField } = host.widgets;
  const i = cs.active;
  const slot = cs.slots[i];
  const num = (
    label: string,
    value: number | null,
    attr: string,
    commit: (v: number) => void,
    extra: {
      min?: number;
      max?: number;
      placeholder?: string;
      /** Half a line wide: two of them stand side by side. */
      short?: boolean;
    } = {},
  ) => (
    <div className="pg-field" data-short={extra.short ? "" : undefined}>
      <span className="pg-field-name">{label}</span>
      <span {...{ [attr]: "" }}>
        <NumericField
          value={value}
          ariaLabel={label}
          min={extra.min}
          max={extra.max}
          placeholder={extra.placeholder}
          onCommit={(v) => commit(v)}
        />
      </span>
    </div>
  );
  return (
    <div className="pg-fields" data-image-clone-source-panel>
      <div className="pg-panel-heading">{t(CS.saved)}</div>
      <ChoiceGroup label={t(CS.saved)} data-image-clone-slots>
        {Array.from({ length: CLONE_SOURCE_COUNT }, (_, k) => {
          const s = cs.slots[k];
          return (
            <ChoiceRow
              key={k}
              checked={k === i}
              style={{
                ...row,
                cursor: "pointer",
                fontWeight: k === i ? 600 : 400,
              }}
              title={t(CS.source, { n: k + 1 })}
              data-image-clone-slot={k}
              data-active={k === i}
              data-set={s.anchor !== null}
              onFocus={() => {
                if (k !== i) onSelect(k);
              }}
              onChoose={() => onSelect(k)}
            >
              {s.sample ? (
                <img
                  alt=""
                  src={s.sample}
                  style={thumb}
                  data-image-clone-sample-thumb
                />
              ) : (
                <span style={thumb} aria-hidden />
              )}
              <span style={{ flex: 1 }}>
                <span data-image-clone-slot-label>
                  {s.anchor
                    ? t(CS.slotSet, {
                        n: k + 1,
                        x: Math.round(s.anchor[0]),
                        y: Math.round(s.anchor[1]),
                      })
                    : t(CS.slotEmpty, { n: k + 1 })}
                </span>
                {s.anchor && (
                  <span
                    style={{ ...note, display: "block" }}
                    data-image-clone-slot-transform
                  >
                    {slotTransformLabel(s)}
                  </span>
                )}
              </span>
            </ChoiceRow>
          );
        })}
      </ChoiceGroup>

      <div className="pg-panel-heading">{t(CS.source, { n: i + 1 })}</div>
      {num(
        `${t(CS.offset)} X`,
        slot.offset?.[0] ?? null,
        "data-image-clone-offset-x",
        (v) => onSlot(i, { offset: [v, slot.offset?.[1] ?? 0] }),
        { placeholder: t(CS.offsetAuto), short: true },
      )}
      {num(
        `${t(CS.offset)} Y`,
        slot.offset?.[1] ?? null,
        "data-image-clone-offset-y",
        (v) => onSlot(i, { offset: [slot.offset?.[0] ?? 0, v] }),
        { placeholder: t(CS.offsetAuto), short: true },
      )}
      {num(
        t(CS.width),
        Math.abs(slot.scaleW),
        "data-image-clone-scale-w",
        (v) =>
          onSlot(i, { scaleW: Math.sign(slot.scaleW || 1) * Math.max(1, v) }),
        { min: 1, short: true },
      )}
      {num(
        t(CS.height),
        Math.abs(slot.scaleH),
        "data-image-clone-scale-h",
        (v) =>
          onSlot(i, { scaleH: Math.sign(slot.scaleH || 1) * Math.max(1, v) }),
        { min: 1, short: true },
      )}
      {num(t(CS.angle), slot.angle, "data-image-clone-angle", (v) =>
        onSlot(i, { angle: v }),
      )}
      <Checkbox
        label={t(CS.flipH)}
        checked={slot.scaleW < 0}
        onChange={() => onSlot(i, { scaleW: -slot.scaleW })}
        inputProps={{ "data-image-clone-flip-h": "" } as object}
      />
      <Checkbox
        label={t(CS.flipV)}
        checked={slot.scaleH < 0}
        onChange={() => onSlot(i, { scaleH: -slot.scaleH })}
        inputProps={{ "data-image-clone-flip-v": "" } as object}
      />
      <div className="pg-row">
        <button
          type="button"
          data-image-clone-reset
          disabled={busy}
          onClick={() => onReset(i)}
        >
          {t(CS.reset)}
        </button>
      </div>

      <Checkbox
        label={t(CS.showOverlay)}
        checked={cs.overlay.show}
        onChange={(on) => onOverlay({ show: on })}
        inputProps={{ "data-image-clone-overlay": "" } as object}
      />
      {num(
        t(CS.opacity),
        cs.overlay.opacity,
        "data-image-clone-overlay-opacity",
        (v) => onOverlay({ opacity: Math.max(0, Math.min(100, v)) }),
        { min: 0, max: 100 },
      )}
      {(
        [
          ["clipped", CS.clipped],
          ["autoHide", CS.autoHide],
          ["invert", CS.invert],
        ] as const
      ).map(([k, label]) => (
        <Checkbox
          key={k}
          label={t(label)}
          checked={cs.overlay[k]}
          onChange={(on) => onOverlay({ [k]: on })}
          inputProps={{ "data-image-clone-overlay-option": k } as object}
        />
      ))}
      <div className="pg-field">
        <span className="pg-field-name">{t(CS.sample)}</span>
        <FieldSelect
          aria-label={t(CS.sample)}
          data-image-clone-sample
          value={cs.sample}
          onChange={(e) => onSample(e.target.value as SampleMode)}
        >
          {SAMPLE_MODES.map((v) => (
            <option key={v} value={v}>
              {t(SAMPLE_LABEL[v])}
            </option>
          ))}
        </FieldSelect>
      </div>
      <Checkbox
        label={t(CS.aligned)}
        checked={aligned}
        onChange={onAligned}
        inputProps={{ "data-image-clone-panel-aligned": "" } as object}
      />
      <div style={note} data-image-clone-hint>
        {t(cs.armed ? CS.armed : CS.hint, { n: i + 1 })}
      </div>
      <div className="pg-row">
        {cs.armed ? (
          <button
            type="button"
            data-image-clone-set-source-cancel
            onClick={() => onArm(false)}
          >
            {t(CS.cancel)}
          </button>
        ) : (
          <button
            type="button"
            data-image-clone-set-source
            disabled={busy}
            onClick={() => onArm(true)}
          >
            {t(CS.setSource)}
          </button>
        )}
      </div>
      <div style={note}>{t(CS.note)}</div>
    </div>
  );
}

/** The Clone Source panel (its own dockable panel). */
export function makeCloneSourcePanel(session: ImageSession, host: BundleHost) {
  function CloneSourcePanel() {
    const live = useLive(session, onDidChangeOf);
    const s = live.state();
    return (
      <div className="pg-panel-body">
        <CloneSourceBody
          host={host}
          cs={s.retouch.cloneSource}
          aligned={s.cloneSource?.aligned ?? true}
          busy={s.busy}
          onSelect={(i) => session.selectCloneSource(i)}
          onSlot={(i, patch) => session.setCloneSourceSlot(i, patch)}
          onReset={(i) => session.resetCloneTransform(i)}
          onOverlay={(patch) => session.setCloneOverlay(patch)}
          onSample={(m) => session.setCloneSample(m)}
          onAligned={(a) => session.setCloneAligned(a)}
          onArm={(on) => session.armCloneSource(on)}
        />
      </div>
    );
  }
  return CloneSourcePanel;
}

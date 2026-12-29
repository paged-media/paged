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

// Image ▸ New image… (image ADR 490).

import { useState } from "react";
import { FieldSelect } from "@paged-media/panel-kit";
import { defineMessages, t } from "@paged-media/strings";

import {
  MAX_MEGAPIXELS,
  MAX_SIDE,
  NEW_IMAGE_DEFAULTS,
  validSize,
  type NewImageOptions,
} from "../../new-image";
import type { ImageSession } from "../../session";
import { DialogFrame } from "./dialog-frame";
import { NumberField } from "./number-field";
import { dialogStyle, title as dialogTitle } from "./image-dialogs";
import { mono, note, row } from "./styles";

const M = defineMessages("image.newImageDialog", {
  title: "New image",
  width: "Width",
  height: "Height",
  resolution: "Resolution",
  ppi: "pixels/inch",
  color: "Color mode",
  rgb: "RGB",
  cmyk: "CMYK",
  gray: "Grayscale",
  depth: "Bits per channel",
  background: "Background",
  white: "White",
  foreground: "Foreground color",
  transparent: "Transparent",
  tooLarge: "At most {side} pixels on a side and {area} megapixels.",
  note: "It is placed on the page in a frame of its own, ready to paint in.",
  create: "Create",
  cancel: "Cancel",
});

const COLOR = { rgb: M.rgb, cmyk: M.cmyk, gray: M.gray } as const;
const BACKGROUND = {
  white: M.white,
  foreground: M.foreground,
  transparent: M.transparent,
} as const;

/** The attribute a test finds a field by. */
const hook = (key: string): Record<string, true> =>
  Object.fromEntries([[`data-new-image-${key}`, true as const]]);

export function NewImageDialog({
  session,
  busy,
}: {
  session: ImageSession;
  busy: boolean;
}) {
  const [o, setO] = useState<NewImageOptions>(NEW_IMAGE_DEFAULTS);
  const set = (patch: Partial<NewImageOptions>) => setO({ ...o, ...patch });
  const fits = validSize(o.width, o.height);
  const number = (
    key: "width" | "height" | "ppi",
    label: string,
    unit: string,
  ) => (
    <div className="pg-row">
      <span>{label}</span>
      <NumberField
        min={1}
        value={o[key]}
        onChange={(v) => set({ [key]: Math.max(1, Math.round(v)) })}
        ariaLabel={label}
        hook={hook(key)}
      />
      <span style={mono}>{unit}</span>
    </div>
  );
  const choice = <K extends "color" | "background">(
    key: K,
    label: string,
    options: Record<
      string,
      | (typeof COLOR)[keyof typeof COLOR]
      | (typeof BACKGROUND)[keyof typeof BACKGROUND]
    >,
  ) => (
    <div className="pg-field">
      <span className="pg-field-name">{label}</span>
      <FieldSelect
        aria-label={label}
        {...hook(key)}
        value={o[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      >
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {t(text)}
          </option>
        ))}
      </FieldSelect>
    </div>
  );
  return (
    <DialogFrame
      label={t(M.title)}
      onCancel={() => void session.closeDialog()}
      data-new-image-dialog
      style={dialogStyle}
    >
      <div style={dialogTitle}>{t(M.title)}</div>
      {number("width", t(M.width), "px")}
      {number("height", t(M.height), "px")}
      {number("ppi", t(M.resolution), t(M.ppi))}
      {choice("color", t(M.color), COLOR)}
      <div className="pg-field">
        <span className="pg-field-name">{t(M.depth)}</span>
        <FieldSelect
          aria-label={t(M.depth)}
          data-new-image-bits
          value={o.bits}
          onChange={(e) => set({ bits: e.target.value === "16" ? 16 : 8 })}
        >
          <option value={8}>8</option>
          <option value={16}>16</option>
        </FieldSelect>
      </div>
      {choice("background", t(M.background), BACKGROUND)}
      <div style={note} role={fits ? undefined : "alert"}>
        {fits
          ? t(M.note)
          : t(M.tooLarge, { side: MAX_SIDE, area: MAX_MEGAPIXELS })}
      </div>
      <div style={{ ...row, borderBottom: "none", justifyContent: "flex-end" }}>
        <button
          type="button"
          data-dialog-cancel
          onClick={() => void session.closeDialog()}
        >
          {t(M.cancel)}
        </button>
        <button
          type="button"
          data-new-image-create
          disabled={busy || !fits}
          onClick={() => void session.newImage(o)}
        >
          {t(M.create)}
        </button>
      </div>
    </DialogFrame>
  );
}

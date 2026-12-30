// HUE / SATURATION — the full dialog: Master or one of six colour ranges,
// each with hue, saturation and lightness; Colorize. Moves go through
// setParams, so they preview live and edit a bound adjustment layer.

import { defineMessages, t } from "@paged-media/strings";
import { Checkbox, FieldSelect, Slider } from "@paged-media/panel-kit";

import { HUE_SAT_RANGES, type HueSatParams } from "../../engine";
import { hueSatRangeLabel } from "../../words";
import type { ImageSession } from "../../session";
import { mono, note, sectionTitle } from "./styles";

const slider = (
  label: string,
  id: string,
  min: number,
  max: number,
  value: number,
  onChange: (v: number) => void,
  disabled: boolean,
  unit = "",
) => (
  <div className="pg-slider-row" key={id}>
    <label htmlFor={id}>{label}</label>
    <Slider
      id={id}
      min={min}
      max={max}
      step={1}
      value={value}
      disabled={disabled}
      onChange={onChange}
    />
    <span style={mono}>
      {value}
      {unit}
    </span>
  </div>
);

const M = defineMessages("image.hueSat", {
  title: "Hue / Saturation",
  range: "Range",
  master: "Master",
  hue: "Hue",
  saturation: "Saturation",
  lightness: "Lightness",
  colorize: "Colorize",
  colorizeHue: "Colorize hue",
  colorizeSaturation: "Colorize saturation",
  note:
    "A color range is fully affected within 15° of its center and fades out " +
    "by 45°; grays belong to no range. Colorize tints every pixel with one " +
    "hue.",
});

export function HueSatSection({
  session,
  hueSat,
  range,
  onRange,
  disabled,
}: {
  session: ImageSession;
  hueSat: HueSatParams;
  /** -1 = Master, 0..5 = the colour ranges. */
  range: number;
  onRange: (r: number) => void;
  disabled: boolean;
}) {
  const hsl = range < 0 ? hueSat.master : hueSat.ranges[range];
  const set = (k: 0 | 1 | 2, v: number) => {
    const next: HueSatParams = {
      master: [...hueSat.master],
      ranges: hueSat.ranges.map((r) => [...r] as [number, number, number]),
      colorize: { ...hueSat.colorize },
    };
    const target = range < 0 ? next.master : next.ranges[range];
    target[k] = k === 0 ? v : v / 100;
    session.setParams({ hueSat: next });
  };
  const setColorize = (patch: Partial<HueSatParams["colorize"]>) =>
    session.setParams({
      hueSat: { ...hueSat, colorize: { ...hueSat.colorize, ...patch } },
    });
  const off = disabled || hueSat.colorize.on;
  return (
    <>
      <div style={sectionTitle}>{t(M.title)}</div>
      <div className="pg-field">
        <label className="pg-field-name" htmlFor="pg-image-hs-range">
          {t(M.range)}
        </label>
        <FieldSelect
          id="pg-image-hs-range"
          data-image-hs-range
          value={range}
          disabled={disabled}
          onChange={(e) => onRange(Number(e.target.value))}
        >
          <option value={-1}>{t(M.master)}</option>
          {HUE_SAT_RANGES.map((name, i) => (
            <option key={name} value={i}>
              {hueSatRangeLabel(name)}
            </option>
          ))}
        </FieldSelect>
      </div>
      {slider(
        t(M.hue),
        "pg-image-hs-hue",
        -180,
        180,
        Math.round(hsl[0]),
        (v) => set(0, v),
        off,
        "°",
      )}
      {slider(
        t(M.saturation),
        "pg-image-hs-sat",
        -100,
        100,
        Math.round(hsl[1] * 100),
        (v) => set(1, v),
        off,
      )}
      {slider(
        t(M.lightness),
        "pg-image-hs-light",
        -100,
        100,
        Math.round(hsl[2] * 100),
        (v) => set(2, v),
        disabled,
      )}
      <div className="pg-row">
        <label htmlFor="pg-image-hs-colorize">{t(M.colorize)}</label>
        <Checkbox
          label={null}
          checked={hueSat.colorize.on}
          disabled={disabled}
          onChange={(next) => setColorize({ on: next })}
          inputProps={{
            id: "pg-image-hs-colorize",
            "data-image-hs-colorize": true,
          }}
        />
      </div>
      {hueSat.colorize.on &&
        slider(
          t(M.colorizeHue),
          "pg-image-hs-c-hue",
          0,
          360,
          Math.round(hueSat.colorize.hue),
          (v) => setColorize({ hue: v }),
          disabled,
          "°",
        )}
      {hueSat.colorize.on &&
        slider(
          t(M.colorizeSaturation),
          "pg-image-hs-c-sat",
          0,
          100,
          Math.round(hueSat.colorize.saturation * 100),
          (v) => setColorize({ saturation: v / 100 }),
          disabled,
        )}
      <div style={note}>{t(M.note)}</div>
    </>
  );
}

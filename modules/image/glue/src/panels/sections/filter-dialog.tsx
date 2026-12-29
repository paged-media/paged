// THE FILTER DIALOG (WP5.2) — one component for every one-shot filter.
// It draws the filter's parameter schema (`filters.ts`): a slider per
// range, an angle dial, a choice, a switch, a colour. The canvas shows
// the result live (the session's preview: a resampled proxy while a
// slider moves, full resolution when it rests), with Preview, a
// before/after toggle and (image ADR 487) a before/after SPLIT whose line
// the split slider drags across the frame, and a line that says whether
// the frame shows a draft, the full-resolution pass rendering, or the
// full result; Apply keeps the filter as ONE undo step, Cancel puts the
// image back.

import { DialogFrame } from "./dialog-frame";
import { hexToRgb } from "@paged-media/helpers";
import { ColorInput } from "./color-input";
import type { FilterDef, FilterValue, ParamSpec } from "../../filters";
import type { FilterDialogState } from "../../session";
import { GalleryWorkspace } from "./filter-gallery-workspace";
import { defineMessages, t, formatFixed } from "@paged-media/strings";
import {
  Checkbox,
  color,
  FieldSelect,
  font,
  Slider,
  space,
} from "@paged-media/panel-kit";

import type { ReactNode } from "react";

import { kicker, mono, note, row } from "./styles";
import { FILTER_SPLIT } from "../../filter-split";

const M = defineMessages("image.filterDialog", {
  ok: "Apply",
  cancel: "Cancel",
  preview: "Preview",
  before: "Before",
  after: "After",
  beforeTitle: "Show the image without the filter while the dialog stays open",
  note:
    "The canvas previews the filter; while a slider moves it shows a reduced " +
    "copy, and the full image follows when it rests. Apply keeps the filter as " +
    "one undo step, in the active layer and inside the selection; Cancel " +
    "leaves the image as it was.",
  gpuOnly: "Filters run on the GPU; without WebGPU the dialog cannot apply.",
  thisImage: "This image (composite)",
  aFile: "A file…",
  pinBlur: "Pin {n}",
  removePin: "Remove pin {n}",
  points: "{count, plural, one {# point} other {# points}}",
  addPoint: "Add point",
  reset: "Reset",
  removePoint: "Remove last point",
  warpOnCanvas:
    "Drag a point of the mesh on the canvas to bend it freely (the warp " +
    "becomes Custom).",
  puppetOnCanvas:
    "Click the image to add a pin, drag a pin to bend the layer around " +
    "the others, Alt-click a pin to remove it.",
  liquifyOnCanvas:
    "Drag on the image with the chosen tool and brush; Freeze mask " +
    "protects an area from the other tools. Reset restores the image.",
  facesDetecting: "Looking for faces…",
  facesFound:
    "The sliders above (eye size to forehead) move the faces found in this " +
    "image; they run as Liquify strokes, with the brush strokes.",
  facesNone:
    "No face with readable landmarks was found; the face sliders do nothing.",
  facesUnavailable:
    "No landmarks model is available, so the face sliders do nothing. " +
    "Install one in Settings; nothing is downloaded from here.",
  onCanvas:
    "Drag the pins and handles on the canvas; with Field blur on, a click " +
    "on the image adds a pin and Alt-click removes one.",
});

/** The faces detection's state (`FACES_*` of filters-warp). */
const facesStatus = (values: Readonly<Record<string, FilterValue>>): number => {
  const v = values.facesStatus;
  return Array.isArray(v) ? (v[0] ?? 0) : 0;
};
const FACES_HINT: Record<number, string> = {
  1: M.facesDetecting,
  2: M.facesFound,
  3: M.facesNone,
  4: M.facesUnavailable,
};

/** Is `p` shown at these values (its `showIf` condition)? */
export function paramShown(
  p: ParamSpec,
  values: Readonly<Record<string, FilterValue>>,
): boolean {
  if (!p.showIf) return true;
  const v = values[p.showIf.key];
  return v === p.showIf.equals;
}

/** Hex `#rrggbb` ↔ straight RGB in [0, 1]. */
const toHex = (c: readonly [number, number, number]) =>
  "#" +
  c
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
const fromHex = (h: string): [number, number, number] => {
  const [r, g, b] = hexToRgb(h) ?? [0, 0, 0];
  return [r / 255, g / 255, b / 255];
};

/** Degrees from a pointer position on the dial (0° = right, counter-
 *  clockwise positive, as Photoshop's angle wheels read). */
export function dialAngle(dx: number, dy: number): number {
  // `0 - dy`, not `-dy`: a −0 would turn straight left into −180°, and
  // `+ 0` turns a −0 result (straight right) into 0.
  return Math.round((Math.atan2(0 - dy, dx) * 180) / Math.PI) + 0;
}

function AngleDial({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: number;
  disabled: boolean;
  onChange: (v: number) => void;
}) {
  const r = 14;
  const rad = (value * Math.PI) / 180;
  const set = (e: {
    clientX: number;
    clientY: number;
    currentTarget: Element;
  }) => {
    const box = e.currentTarget.getBoundingClientRect();
    onChange(
      dialAngle(
        e.clientX - (box.left + box.width / 2),
        e.clientY - (box.top + box.height / 2),
      ),
    );
  };
  return (
    <svg
      width={2 * r + 4}
      height={2 * r + 4}
      viewBox={`${-r - 2} ${-r - 2} ${2 * r + 4} ${2 * r + 4}`}
      role="slider"
      aria-valuemin={-180}
      aria-valuemax={180}
      aria-valuenow={value}
      aria-labelledby={id}
      data-filter-dial
      style={{ cursor: disabled ? "default" : "pointer", flex: "none" }}
      onPointerDown={(e) => {
        if (disabled) return;
        set(e);
      }}
    >
      <circle r={r} fill="none" stroke={color.border} strokeWidth={1.5} />
      <line
        x1={0}
        y1={0}
        x2={r * Math.cos(rad)}
        y2={-r * Math.sin(rad)}
        stroke="currentColor"
        strokeWidth={2}
      />
    </svg>
  );
}

function readout(p: ParamSpec, v: number): string {
  if (p.kind === "angle") return `${v}°`;
  if (p.kind !== "range") return String(v);
  if (p.percent) return `${Math.round(v * 100)} %`;
  const digits = p.step >= 1 ? 0 : p.step >= 0.1 ? 1 : 2;
  return `${formatFixed(v, digits)}${p.px ? " px" : ""}`;
}

function Param({
  filterId,
  p,
  value,
  disabled,
  onChange,
}: {
  filterId: string;
  p: ParamSpec;
  value: FilterValue;
  disabled: boolean;
  onChange: (v: FilterValue) => void;
}) {
  const id = `pg-filter-${filterId}-${p.key}`;
  const label = (
    <label htmlFor={id} id={`${id}-label`}>
      {t(p.label)}
    </label>
  );
  switch (p.kind) {
    case "range":
    case "angle": {
      const v = typeof value === "number" ? value : p.default;
      const [min, max, step] =
        p.kind === "angle" ? [-180, 180, 1] : [p.min, p.max, p.step];
      return (
        <div className="pg-slider-row">
          {label}
          {p.kind === "angle" && (
            <AngleDial
              id={`${id}-label`}
              value={v}
              disabled={disabled}
              onChange={onChange}
            />
          )}
          <Slider
            id={id}
            data-filter-param={p.key}
            min={min}
            max={max}
            step={step}
            value={v}
            disabled={disabled}
            onChange={onChange}
          />
          <span style={{ ...mono, minWidth: "4.5em", textAlign: "right" }}>
            {readout(p, v)}
          </span>
        </div>
      );
    }
    case "select":
      return (
        <div className="pg-field">
          <span className="pg-field-name">{label}</span>
          <FieldSelect
            id={id}
            data-filter-param={p.key}
            value={typeof value === "number" ? value : p.default}
            disabled={disabled}
            onChange={(e) => onChange(Number(e.target.value))}
          >
            {p.options.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </FieldSelect>
        </div>
      );
    case "toggle":
      return (
        <div className="pg-row">
          {label}
          <Checkbox
            label={null}
            checked={value === true}
            disabled={disabled}
            onChange={onChange}
            inputProps={{ id, "data-filter-param": p.key }}
          />
        </div>
      );
    case "color": {
      const c: readonly [number, number, number] =
        Array.isArray(value) && value.length === 3
          ? [value[0]!, value[1]!, value[2]!]
          : p.default;
      return (
        <div className="pg-field">
          <span className="pg-field-name">{label}</span>
          <ColorInput
            id={id}
            data-filter-param={p.key}
            value={toHex(c)}
            disabled={disabled}
            onChange={(picked) => onChange(fromHex(picked))}
          />
        </div>
      );
    }
    case "points":
      return (
        <PointsParam
          id={id}
          p={p}
          value={Array.isArray(value) ? value : p.default}
          label={label}
          onChange={onChange}
        />
      );
    case "image":
      return null;
    case "data": {
      // Geometry made on the canvas (WP5.6): its count and a reset.
      const list = Array.isArray(value) ? value : p.default;
      if (!p.count || !p.countLabel) return null;
      return (
        <div className="pg-row">
          {label}
          <span id={id} data-filter-data={p.key} style={mono}>
            {t(p.countLabel, { count: p.count(list) })}
          </span>
          <button
            type="button"
            data-filter-data-reset={p.key}
            disabled={list.length === 0}
            onClick={() => onChange([...p.default])}
          >
            {t(M.reset)}
          </button>
        </div>
      );
    }
  }
}

/** On-canvas points: the count, and for value-carrying points (Field
 *  Blur's pins) a slider and a remove button per point. Their positions
 *  are edited on the canvas. */
function PointsParam({
  id,
  p,
  value,
  label,
  onChange,
}: {
  id: string;
  p: Extract<ParamSpec, { kind: "points" }>;
  value: readonly number[];
  label: ReactNode;
  onChange: (v: FilterValue) => void;
}) {
  const count = Math.floor(value.length / p.stride);
  const rows =
    p.stride === 3
      ? Array.from({ length: count }, (_, i) => {
          const at = i * 3 + 2;
          return (
            <div key={i} className="pg-row">
              <label htmlFor={`${id}-${i}`}>{t(M.pinBlur, { n: i + 1 })}</label>
              <Slider
                id={`${id}-${i}`}
                data-filter-point={`${p.key}:${i}`}
                min={p.min}
                max={p.max}
                step={1}
                value={value[at] ?? 0}
                onChange={(v) => {
                  const next = [...value];
                  next[at] = v;
                  onChange(next);
                }}
              />
              <span style={{ ...mono, minWidth: "4.5em", textAlign: "right" }}>
                {Math.round(value[at] ?? 0)} px
              </span>
              <button
                type="button"
                aria-label={t(M.removePin, { n: i + 1 })}
                data-filter-point-remove={`${p.key}:${i}`}
                disabled={count <= 1}
                onClick={() => {
                  const next = [...value];
                  next.splice(i * 3, 3);
                  onChange(next);
                }}
              >
                ×
              </button>
            </div>
          );
        })
      : [];
  return (
    <>
      <div className="pg-row">
        {label}
        <span data-filter-points={p.key} style={mono}>
          {t(M.points, { count })}
        </span>
        {p.stride === 2 && (
          <span>
            <button
              type="button"
              data-filter-point-add={p.key}
              onClick={() => {
                // A new point beyond the last, toward the centre.
                const last = value.slice(-2);
                const x = Math.min(1, (last[0] ?? 0.5) + 0.1);
                onChange([...value, x, last[1] ?? 0.5]);
              }}
            >
              {t(M.addPoint)}
            </button>{" "}
            <button
              type="button"
              data-filter-point-drop={p.key}
              disabled={count <= 2}
              onClick={() => onChange(value.slice(0, -2))}
            >
              {t(M.removePoint)}
            </button>
          </span>
        )}
      </div>
      {rows}
    </>
  );
}

/** An `image` parameter: this image's composite, or a chosen file. */
function ImageParam({
  filterId,
  p,
  value,
  file,
  onChoose,
}: {
  filterId: string;
  p: ParamSpec;
  value: FilterValue;
  file: string | undefined;
  onChoose: (choice: 0 | 1) => void;
}) {
  const id = `pg-filter-${filterId}-${p.key}`;
  return (
    <div className="pg-field">
      <label className="pg-field-name" htmlFor={id}>
        {t(p.label)}
      </label>
      <FieldSelect
        id={id}
        data-filter-param={p.key}
        value={value === 1 ? 1 : 0}
        onChange={(e) => onChoose(Number(e.target.value) === 1 ? 1 : 0)}
      >
        <option value={0}>{t(M.thisImage)}</option>
        <option value={1}>{file ?? t(M.aFile)}</option>
      </FieldSelect>
    </div>
  );
}

/** The parameters, under their section headings and sub-groups, those
 *  whose condition is off left out. */
function Params({
  def,
  dialog,
  onChange,
  onChooseImage,
}: {
  def: FilterDef;
  dialog: FilterDialogState;
  onChange: (patch: Record<string, FilterValue>) => void;
  onChooseImage: (key: string, choice: 0 | 1) => void;
}) {
  const out: ReactNode[] = [];
  let section: string | undefined;
  let group: string | undefined;
  for (const p of def.params) {
    if (!paramShown(p, dialog.values)) continue;
    if (p.section !== section) {
      section = p.section;
      group = undefined;
      if (section)
        out.push(
          <div
            key={`s:${section}:${p.key}`}
            data-filter-section={section}
            style={{ ...kicker, marginTop: space[2] }}
          >
            {t(section)}
          </div>,
        );
    }
    if (p.group !== group) {
      group = p.group;
      if (group)
        out.push(
          <div
            key={`g:${group}:${p.key}`}
            style={{ fontWeight: 600, marginTop: space[1] }}
          >
            {t(group)}
          </div>,
        );
    }
    out.push(
      p.kind === "image" ? (
        <ImageParam
          key={p.key}
          filterId={def.id}
          p={p}
          value={dialog.values[p.key] ?? p.default}
          file={dialog.files[p.key]}
          onChoose={(c) => onChooseImage(p.key, c)}
        />
      ) : (
        <Param
          key={p.key}
          filterId={def.id}
          p={p}
          value={dialog.values[p.key] ?? p.default}
          // Never while a pass runs: a drag must not be cut off by the
          // preview it causes (the session coalesces, latest wins).
          disabled={false}
          onChange={(v) => onChange({ [p.key]: v })}
        />
      ),
    );
  }
  return <>{out}</>;
}

export function FilterDialog({
  def,
  dialog,
  gpu,
  busy,
  onChange,
  onPreview,
  onBefore,
  onSplit,
  onOk,
  onCancel,
  onChooseImage = () => {},
  effects = [],
}: {
  def: FilterDef;
  dialog: FilterDialogState;
  gpu: boolean;
  busy: boolean;
  onChange: (patch: Record<string, FilterValue>) => void;
  onPreview: (on: boolean) => void;
  onBefore: (before: boolean) => void;
  /** Image ADR 487 — the split view on at a position (0–1), or off. */
  onSplit?: (split: number | null) => void;
  onOk: () => void;
  onCancel: () => void;
  /** An `image` parameter's source changed (0 composite, 1 a file). */
  onChooseImage?: (key: string, choice: 0 | 1) => void;
  /** The Filter Gallery workspace's effects (its stack's choices). */
  effects?: readonly FilterDef[];
}) {
  return (
    <DialogFrame
      label={t(def.label)}
      onCancel={onCancel}
      data-filter-dialog={def.id}
      style={{
        border: `1px solid ${color.border}`,
        borderRadius: 4,
        padding: space[2],
        margin: `${space[2]} 0`,
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: space[1] }}>
        {t(def.label)}
      </div>
      {def.id === "filterGallery" ? (
        <GalleryWorkspace
          effects={effects}
          values={dialog.values}
          onValues={onChange}
          renderParams={(layerDef, values, set) => (
            <Params
              def={layerDef}
              dialog={{ ...dialog, values }}
              onChange={set}
              onChooseImage={onChooseImage}
            />
          )}
        />
      ) : (
        <Params
          def={def}
          dialog={dialog}
          onChange={onChange}
          onChooseImage={onChooseImage}
        />
      )}
      {def.id === "blurGallery" && <div style={note}>{t(M.onCanvas)}</div>}
      {def.id === "warp" && <div style={note}>{t(M.warpOnCanvas)}</div>}
      {def.id === "puppetWarp" && <div style={note}>{t(M.puppetOnCanvas)}</div>}
      {def.id === "liquify" && <div style={note}>{t(M.liquifyOnCanvas)}</div>}
      {def.id === "liquify" && FACES_HINT[facesStatus(dialog.values)] && (
        <div style={note} data-liquify-faces={facesStatus(dialog.values)}>
          {t(FACES_HINT[facesStatus(dialog.values)]!)}
        </div>
      )}
      <div style={{ ...row, borderBottom: "none", flexWrap: "wrap" }}>
        <Checkbox
          label={t(M.preview)}
          checked={dialog.preview}
          onChange={onPreview}
          labelProps={{
            style: { font: `var(--dock-text, 14px) ${font.sans}` },
          }}
          inputProps={{ "data-filter-preview": true }}
        />
        <button
          type="button"
          data-filter-before
          aria-pressed={dialog.before}
          title={t(M.beforeTitle)}
          disabled={!dialog.preview}
          onClick={() => onBefore(!dialog.before)}
        >
          {dialog.before ? t(M.before) : t(M.after)}
        </button>
        {onSplit ? (
          <Checkbox
            label={t(FILTER_SPLIT.split)}
            checked={dialog.split !== null}
            disabled={!dialog.preview || dialog.before}
            onChange={(on) => onSplit(on ? 0.5 : null)}
            labelProps={{
              style: { font: `var(--dock-text, 14px) ${font.sans}` },
              title: t(FILTER_SPLIT.splitTitle),
            }}
            inputProps={{ "data-filter-split-toggle": true }}
          />
        ) : null}
        <span style={{ flex: 1 }} />
        <button type="button" data-filter-cancel onClick={onCancel}>
          {t(M.cancel)}
        </button>
        <button
          type="button"
          data-filter-ok
          disabled={busy || !gpu}
          onClick={onOk}
        >
          {t(M.ok)}
        </button>
      </div>
      {onSplit && dialog.split !== null ? (
        <div style={{ ...row, borderBottom: "none" }}>
          <span style={{ font: `var(--dock-text-2, 13px) ${font.sans}` }}>
            {t(FILTER_SPLIT.before)}
          </span>
          <Slider
            min={0}
            max={1}
            step={0.01}
            value={dialog.split}
            aria-label={t(FILTER_SPLIT.splitPosition)}
            data-filter-split={dialog.split}
            onChange={onSplit}
            style={{ flex: 1 }}
          />
          <span style={{ font: `var(--dock-text-2, 13px) ${font.sans}` }}>
            {t(FILTER_SPLIT.after)}
          </span>
        </div>
      ) : null}
      <FilterQuality dialog={dialog} />
      <div style={note}>{gpu ? t(M.note) : t(M.gpuOnly)}</div>
    </DialogFrame>
  );
}

/** What the frame shows of the filter (image ADR 487): a draft on the
 *  reduced copy, the full-resolution pass rendering (an indeterminate bar:
 *  the engine reports no progress, so none is invented), or the full
 *  result. */
function FilterQuality({ dialog }: { dialog: FilterDialogState }) {
  const text = dialog.before
    ? t(FILTER_SPLIT.beforeShowing)
    : dialog.quality === "draft"
      ? t(FILTER_SPLIT.draft)
      : dialog.quality === "rendering"
        ? t(FILTER_SPLIT.rendering)
        : dialog.quality === "full"
          ? t(FILTER_SPLIT.full)
          : null;
  if (!text) return null;
  return (
    <div
      data-filter-quality={dialog.before ? "before" : (dialog.quality ?? "")}
      role="status"
      style={{ ...note, display: "flex", alignItems: "center", gap: space[1] }}
    >
      {dialog.quality === "rendering" && !dialog.before ? (
        <span
          role="progressbar"
          aria-label={t(FILTER_SPLIT.rendering)}
          style={{
            width: 48,
            height: 4,
            borderRadius: 2,
            background: `repeating-linear-gradient(90deg, ${color.primary} 0 8px, ${color.border} 8px 16px)`,
            flexShrink: 0,
          }}
        />
      ) : null}
      <span>{text}</span>
    </div>
  );
}

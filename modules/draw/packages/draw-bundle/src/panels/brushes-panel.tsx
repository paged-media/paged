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

// The BRUSHES panel (WP6.4, Illustrator's Brushes panel and Brush Options
// dialog in one, draw ADR 366). Three sections:
//
//   · BRUSHES — a library (Basic, Artistic, Decorative, the document's
//     own) and its brushes; a click applies the brush to the selection's
//     stroke as a live stroke style (engine ADR 1053), Remove takes it
//     off, New makes a brush of the selected artwork.
//   · BRUSH OPTIONS — the selected item's brush: size, spacing, scatter,
//     rotation, flips, tile proportion, bristles; Apply writes them (one
//     undo step for the selection).
//   · WIDTH PROFILES — the profile library; a click gives the selection's
//     stroke that live width profile (Uniform takes it off).
//
// AUDITION, THEN APPLY (Direct Layout 24.13). Focusing a brush or a width
// profile (the arrow keys move through each list) makes it PENDING: the
// panel says what would change on the selected path and writes nothing.
// Enter, a click or Apply stroke writes the pending brush, its options and
// the pending width profile together, one undo step (`applyStrokeStyle`);
// Revert drops them. Options edited and not yet written are marked. The
// menu row finds this panel as "Vector brushes" too.

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import { WIDTH_PROFILE_PRESETS } from "@paged-media/vector-geometry";
import {
  About,
  Checkbox,
  ChoiceGroup,
  ChoiceRow,
  color,
  FieldSelect,
  font,
  Refusal,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import * as React from "react";

import {
  applyStrokeStyle,
  BRUSH_LIBRARIES,
  BRUSH_MESSAGES,
  BRUSH_OPTION_RANGES,
  BRUSH_TYPES,
  BUILTIN_BRUSHES,
  DEFAULT_BRUSH_OPTIONS,
  documentBrushes,
  newBrushFromSelection,
  readStroke,
  removeBrush,
  takesStrokeStyle,
  type BrushDef,
  type BrushOptions,
  type BrushType,
} from "../commands/brushes";
import { widthProfilePreview } from "../commands/width-profile-preview";
import { NumberRow, PanelIntro } from "./panel-parts";
import { usePanelReload } from "./use-panel-reload";

const M = defineMessages("draw.brushesPanel", {
  title: "Brushes",
  summary:
    "Brushes draw a path's stroke as artwork along it, and a width profile makes the stroke wider and narrower along the path. Both stay live: the path keeps its anchors.",
  library: "Library",
  remove: "Remove brush",
  newBrush: "New brush from the selection",
  newType: "Type",
  noBrush: "Select an object with a brush to change its options.",
  strokeOptions: "Stroke options",
  notApplied: "Not applied",
  brushList: "Brushes in this library",
  profileList: "Width profiles",
  pendingBrush: "{brush} ({type})",
  pending: "Not yet written: {what}. Enter or Apply stroke writes it.",
  previewProfile: "Previewing a new width profile on the selected path.",
  pendingOptions: "new options",
  pendingProfile: "the width profile {profile}",
  and: "{a} and {b}",
  selectPath: "Select a path with a stroke to audition brushes on it.",
  revert: "Revert",
  revertHint: "Drop the brush, options and width profile not yet applied",
  applyStroke: "Apply stroke",
  applyStrokeHint:
    "Write the pending brush, its options and the width profile to the selected path, as one step",
  widthProfiles: "Width profiles",
  art: "Art",
  scatter: "Scatter",
  pattern: "Pattern",
  bristle: "Bristle",
  scalePct: "Size (%)",
  spacingPct: "Spacing (%)",
  scatterPct: "Scatter (%)",
  rotateDeg: "Rotation (°)",
  rotateVariationDeg: "Rotation variation (°)",
  sizeMinPct: "Smallest size (%)",
  tileAspect: "Tile proportion",
  bristles: "Bristles",
  bristleThicknessPct: "Bristle thickness (%)",
  seed: "Seed",
  flipAlong: "Flip along",
  flipAcross: "Flip across",
  note: "A brush's artwork is painted with the stroke's color. IDML has no brushes: an export writes the artwork as a path, keeps the brush in a label a paged reader restores, and lists it as a loss.",
});

export const BRUSHES_PANEL_NOTE = M.note;

const TYPE_NAMES: Record<BrushType, string> = {
  art: M.art,
  scatter: M.scatter,
  pattern: M.pattern,
  bristle: M.bristle,
};

/** The options each type reads, in form order. */
const OPTIONS_OF: Record<
  BrushType,
  readonly (keyof typeof BRUSH_OPTION_RANGES)[]
> = {
  art: ["scalePct"],
  pattern: ["scalePct", "spacingPct", "tileAspect"],
  scatter: [
    "scalePct",
    "spacingPct",
    "scatterPct",
    "rotateDeg",
    "rotateVariationDeg",
    "sizeMinPct",
    "seed",
  ],
  bristle: ["scalePct", "bristles", "bristleThicknessPct", "seed"],
};

/** The width profile library's names (vector-geometry's presets). */
const PROFILE_NAMES: Record<string, string> = defineMessages(
  "draw.widthProfiles",
  {
    uniform: "Uniform",
    lens: "Lens",
    taperEnd: "Taper to the end",
    taperStart: "Taper from the start",
    bulge: "Bulge",
    pinch: "Pinch",
    teardrop: "Teardrop",
  },
);

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "2px 0",
  font: `12px ${font.sans}`,
};
const headStyle: React.CSSProperties = {
  ...rowStyle,
  fontWeight: 600,
  paddingTop: 8,
};
const pickStyle = (on: boolean, pending: boolean): React.CSSProperties => ({
  ...rowStyle,
  cursor: "pointer",
  padding: "2px 4px",
  borderRadius: 3,
  fontWeight: on ? 600 : 400,
  outline: pending ? `1px dashed ${color.primary}` : undefined,
});

/** The selection's brush, as the panel edits it. */
interface Current {
  type: BrushType;
  options: BrushOptions;
}

function currentOf(stack: readonly Record<string, unknown>[]): Current | null {
  const e = stack.find((x) => x.kind === "brush");
  if (!e) return null;
  const type = (
    BRUSH_TYPES.includes(e.brushType as BrushType) ? e.brushType : "art"
  ) as BrushType;
  const options = { ...DEFAULT_BRUSH_OPTIONS };
  for (const k of Object.keys(options) as (keyof BrushOptions)[]) {
    const v = e[k];
    if (typeof v === typeof options[k])
      (options as Record<string, unknown>)[k] = v;
  }
  return { type, options };
}

export function makeBrushesPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [library, setLibrary] = React.useState("basic");
    const [docBrushes, setDocBrushes] = React.useState<BrushDef[]>([]);
    const [current, setCurrent] = React.useState<Current | null>(null);
    const [edit, setEdit] = React.useState<BrushOptions | null>(null);
    const [newType, setNewType] = React.useState<BrushType>("art");
    /** What is auditioned and not yet written. */
    const [pendingBrush, setPendingBrush] = React.useState<string | null>(null);
    const [pendingProfile, setPendingProfile] = React.useState<string | null>(
      null,
    );
    const [optionsDirty, setOptionsDirty] = React.useState(false);
    const [hasTarget, setHasTarget] = React.useState(false);
    const [target, setTarget] = React.useState<{
      kind: string;
      id: string;
    } | null>(null);

    const reload = usePanelReload(host, "brushes", async ({ live }) => {
      const brushes = await documentBrushes(host);
      const id = host.selection.get().find(takesStrokeStyle);
      const read = id ? await readStroke(host, id) : null;
      if (!live()) return;
      setDocBrushes(brushes);
      const cur = read ? currentOf(read.stack) : null;
      setCurrent(cur);
      setHasTarget(id !== undefined);
      setTarget(id ? { kind: id.kind, id: id.id as string } : null);
      setEdit(cur ? cur.options : null);
      setPendingBrush(null);
      setPendingProfile(null);
      setOptionsDirty(false);
    });
    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    const shown =
      library === "document"
        ? docBrushes
        : BUILTIN_BRUSHES.filter((b) => b.library === library);
    const name = (b: BrushDef) =>
      b.library === "document" ? b.name : s.t(b.name);
    const allShown = [...BUILTIN_BRUSHES, ...docBrushes];
    const pendingDef = allShown.find((b) => b.id === pendingBrush) ?? null;
    /** The brush the options form edits: the pending one, else the
     *  stroke's own. */
    const formType: BrushType | null =
      pendingDef?.type ?? current?.type ?? null;
    const formOptions: BrushOptions | null =
      edit ??
      (pendingDef ? { ...DEFAULT_BRUSH_OPTIONS, ...pendingDef.options } : null);

    const audition = (brush: string) => {
      if (!hasTarget) return;
      const def = allShown.find((b) => b.id === brush);
      setPendingBrush(brush);
      if (!optionsDirty && def)
        setEdit({ ...DEFAULT_BRUSH_OPTIONS, ...def.options });
    };
    const profileName = (id: string) => {
      const p = WIDTH_PROFILE_PRESETS.find((w) => w.id === id);
      return PROFILE_NAMES[id] ? s.t(PROFILE_NAMES[id]!) : (p?.name ?? id);
    };
    const pendingParts = [
      pendingDef
        ? s.t(M.pendingBrush, {
            brush: name(pendingDef),
            type: s.t(TYPE_NAMES[pendingDef.type]),
          })
        : optionsDirty
          ? s.t(M.pendingOptions)
          : null,
      pendingProfile
        ? s.t(M.pendingProfile, { profile: profileName(pendingProfile) })
        : null,
    ].filter((x): x is string => x !== null);
    const isPending = pendingParts.length > 0;

    /** Write what is pending (and `extra`), one step. */
    const commit = (extra: { brush?: string; profile?: string } = {}) => {
      const brush = extra.brush ?? pendingBrush;
      const profile = extra.profile ?? pendingProfile;
      // Edited options go with the brush (over its own), or to the
      // stroke's own brush when none is pending.
      const options = optionsDirty ? edit : null;
      void run(() => applyStrokeStyle(host, { brush, options, profile }));
    };
    const revert = () => {
      setPendingBrush(null);
      setPendingProfile(null);
      setOptionsDirty(false);
      setEdit(current ? current.options : null);
    };
    // The pending width profile, drawn on the selected path.
    React.useEffect(() => {
      if (!target || !pendingProfile) return;
      const layer = host.overlay.layer();
      let live = true;
      void widthProfilePreview(
        host,
        { kind: target.kind, id: target.id } as never,
        pendingProfile,
      ).then((shapes) => {
        if (live) layer.set(shapes);
      });
      return () => {
        live = false;
        layer.dispose();
      };
    }, [target, pendingProfile]);

    const enterCommits = (e: React.KeyboardEvent) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      commit();
    };

    return (
      <div style={{ padding: 12 }} data-draw-brushes-panel>
        <PanelIntro summary={s.t(M.summary)} attr="data-draw-brushes-intro" />
        <label style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.library)}</span>
          <FieldSelect
            aria-label={s.t(M.library)}
            data-draw-brushes-library
            value={library}
            onChange={(e) => setLibrary(e.target.value)}
          >
            {BRUSH_LIBRARIES.map((l) => (
              <option key={l.id} value={l.id}>
                {s.t(l.name)}
              </option>
            ))}
            <option value="document">{s.t(BRUSH_MESSAGES.document)}</option>
          </FieldSelect>
        </label>
        {!hasTarget && (
          <div style={{ ...rowStyle, opacity: 0.6 }}>{s.t(M.selectPath)}</div>
        )}
        <ChoiceGroup label={s.t(M.brushList)} data-draw-brushes-list>
          {shown.map((b) => (
            <ChoiceRow
              key={b.id}
              checked={pendingBrush === b.id}
              style={pickStyle(pendingBrush === b.id, pendingBrush === b.id)}
              data-draw-brush={b.id}
              data-draw-brush-type={b.type}
              onFocus={() => audition(b.id)}
              onKeyDown={enterCommits}
              onChoose={() => commit({ brush: b.id })}
            >
              <span style={{ flex: 1 }}>{name(b)}</span>
              <span style={{ opacity: 0.6 }}>{s.t(TYPE_NAMES[b.type])}</span>
            </ChoiceRow>
          ))}
        </ChoiceGroup>
        <div style={rowStyle}>
          <button
            type="button"
            data-draw-brush-remove
            disabled={!current}
            onClick={() => void run(() => removeBrush(host))}
          >
            {s.t(M.remove)}
          </button>
        </div>
        <div style={rowStyle}>
          <FieldSelect
            data-draw-brush-new-type
            aria-label={s.t(M.newType)}
            value={newType}
            onChange={(e) => setNewType(e.target.value as BrushType)}
          >
            {(["art", "scatter", "pattern"] as const).map((k) => (
              <option key={k} value={k}>
                {s.t(TYPE_NAMES[k])}
              </option>
            ))}
          </FieldSelect>
          <button
            type="button"
            data-draw-brush-new
            onClick={() =>
              void run(async () => {
                await newBrushFromSelection(host, { type: newType });
                setLibrary("document");
              })
            }
          >
            {s.t(M.newBrush)}
          </button>
        </div>

        <div style={headStyle}>
          <span style={{ flex: 1 }}>{s.t(M.strokeOptions)}</span>
          {optionsDirty && (
            <span
              style={{ fontWeight: 400, opacity: 0.7 }}
              data-draw-brush-options-dirty
            >
              • {s.t(M.notApplied)}
            </span>
          )}
        </div>
        {!formType || !formOptions ? (
          <div
            style={{ ...rowStyle, opacity: 0.6 }}
            data-draw-brush-options-none
          >
            {s.t(M.noBrush)}
          </div>
        ) : (
          <div data-draw-brush-options={formType}>
            {OPTIONS_OF[formType].map((k) => (
              <NumberRow
                key={k}
                host={host}
                label={s.t(M[k])}
                value={formOptions[k]}
                min={BRUSH_OPTION_RANGES[k][0]}
                max={BRUSH_OPTION_RANGES[k][1]}
                attr={["data-draw-brush-option", k]}
                onCommit={(v) => {
                  setEdit({ ...formOptions, [k]: v });
                  setOptionsDirty(true);
                }}
              />
            ))}
            {formType !== "bristle"
              ? (["flipAlong", "flipAcross"] as const).map((k) => (
                  <Checkbox
                    key={k}
                    label={s.t(M[k])}
                    checked={formOptions[k]}
                    onChange={(on) => {
                      setEdit({ ...formOptions, [k]: on });
                      setOptionsDirty(true);
                    }}
                    inputProps={{ "data-draw-brush-option": k } as object}
                  />
                ))
              : null}
          </div>
        )}

        <div style={headStyle}>{s.t(M.widthProfiles)}</div>
        <ChoiceGroup label={s.t(M.profileList)} data-draw-width-profiles>
          {WIDTH_PROFILE_PRESETS.map((p) => (
            <ChoiceRow
              key={p.id}
              checked={pendingProfile === p.id}
              style={pickStyle(
                pendingProfile === p.id,
                pendingProfile === p.id,
              )}
              data-draw-width-profile={p.id}
              onFocus={() => {
                if (hasTarget) setPendingProfile(p.id);
              }}
              onKeyDown={enterCommits}
              onChoose={() => commit({ profile: p.id })}
            >
              {profileName(p.id)}
            </ChoiceRow>
          ))}
        </ChoiceGroup>

        {pendingProfile && (
          <div style={{ ...rowStyle, opacity: 0.8 }} data-draw-brush-previewing>
            {s.t(M.previewProfile)}
          </div>
        )}
        {isPending && (
          <div style={{ ...rowStyle, opacity: 0.8 }} data-draw-brush-pending>
            {s.t(M.pending, {
              what:
                pendingParts.length === 2
                  ? s.t(M.and, { a: pendingParts[0]!, b: pendingParts[1]! })
                  : pendingParts[0]!,
            })}
          </div>
        )}
        <div style={{ ...rowStyle, justifyContent: "flex-end" }}>
          <button
            type="button"
            title={s.t(M.revertHint)}
            data-draw-brush-revert
            disabled={!isPending}
            onClick={revert}
          >
            {s.t(M.revert)}
          </button>
          <button
            type="button"
            title={s.t(M.applyStrokeHint)}
            data-draw-brush-apply
            disabled={!isPending || !hasTarget}
            onClick={() => commit()}
          >
            {s.t(M.applyStroke)}
          </button>
        </div>
        <Refusal text={refusal} />
        <About attr="data-draw-brushes-note">{s.t(BRUSHES_PANEL_NOTE)}</About>
      </div>
    );
  };
  return { title: t(M.title), component: Component, defaultDock: "right" };
}

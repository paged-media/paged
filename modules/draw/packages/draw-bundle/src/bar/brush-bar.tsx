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

// DIRECT LAYOUT 09.40 and 09.41 — what a brush or the Width tool will
// make, on the bar: the nib preset (a changed value stays this tool's
// until Save preset keeps it), the ink, and whether the result stays
// adjustable or becomes a filled outline. The nib's own fields (size,
// angle, roundness, fidelity) and the result are the tool's options,
// which the host draws from the tools' options spec; a preset writes
// them into the same store.
//
// Nothing here touches the document: a preset or an ink applies to the
// next stroke, never to one already drawn.

import type { BundleHost, ControlContribution } from "@paged-media/plugin-api";
import { BarButton, BarReadout } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useEffect, useState } from "react";

import {
  BLOB_BRUSH_OPTIONS,
  PAINTBRUSH_OPTIONS,
  WIDTH_OPTIONS,
  onToolSettings,
  toolSettingsFor,
  type NumberOption,
  type ToolOptionsDef,
} from "../tool-options";
import { brushInk, brushPresetChosen } from "./brush-state";
import { BAR } from "./messages";
import { createLiveRead, useBarStore } from "./store";

type Value = number | string | boolean;

/** The nib's keys a preset sets. */
export const NIB_KEYS = ["size", "angle", "roundness", "fidelity"] as const;
type NibValues = Record<(typeof NIB_KEYS)[number], number>;

/** A named nib. Built in: `label` is a message key; saved: the name. */
export interface BrushPreset {
  id: string;
  label: string;
  values: NibValues;
  saved?: boolean;
}

export const BUILT_IN_BRUSH_PRESETS: readonly BrushPreset[] = [
  {
    id: "ink",
    label: BAR.presetInk,
    values: { size: 6, angle: 25, roundness: 45, fidelity: 2 },
  },
  {
    id: "marker",
    label: BAR.presetMarker,
    values: { size: 12, angle: 0, roundness: 100, fidelity: 2 },
  },
  {
    id: "fine",
    label: BAR.presetFine,
    values: { size: 1, angle: 0, roundness: 100, fidelity: 1 },
  },
];

/** The bundle storage key of the saved presets. */
export const SAVED_BRUSH_PRESETS_KEY = "bar.brushPresets";

/** The presets the user saved, in the order saved. */
export function savedBrushPresets(host: BundleHost): BrushPreset[] {
  let raw: unknown;
  try {
    raw = host.storage.get(SAVED_BRUSH_PRESETS_KEY);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p: unknown) => {
    const r = p as { id?: unknown; name?: unknown; values?: unknown };
    if (typeof r.id !== "string" || typeof r.name !== "string") return [];
    const v = r.values as Partial<NibValues> | undefined;
    if (!v || NIB_KEYS.some((k) => typeof v[k] !== "number")) return [];
    return [{ id: r.id, label: r.name, values: v as NibValues, saved: true }];
  });
}

const presetName = (p: BrushPreset) => (p.saved ? p.label : t(p.label));

/** The tool's value for `key`: the store's, else the option's default. */
function valueOf(host: BundleHost, def: ToolOptionsDef, key: string): Value {
  const door = toolSettingsFor(host);
  let v: unknown;
  try {
    v = door
      ? door.getValue(def.toolId, key)
      : host.tools.settings(def.toolId)[key];
  } catch {
    v = undefined;
  }
  const field = def.fields.find((f) => f.key === key);
  if (v === undefined || v === null) return field?.default ?? 0;
  return v as Value;
}

/** The nib values the tool holds now. */
export function nibOf(host: BundleHost, def: ToolOptionsDef): NibValues {
  const out = {} as NibValues;
  for (const k of NIB_KEYS) out[k] = Number(valueOf(host, def, k));
  return out;
}

const sameNib = (a: NibValues, b: NibValues) =>
  NIB_KEYS.every((k) => Math.abs(a[k] - b[k]) < 1e-9);

/** Write a preset's nib into the tool's options (the next stroke's). */
export function choosePreset(
  host: BundleHost,
  def: ToolOptionsDef,
  preset: BrushPreset,
): boolean {
  const door = toolSettingsFor(host);
  if (!door?.set) return false;
  for (const k of NIB_KEYS) {
    const field = def.fields.find((f) => f.key === k) as NumberOption;
    door.set(
      def.toolId,
      k,
      Math.min(field.max, Math.max(field.min, preset.values[k])),
    );
  }
  const chosen = brushPresetChosen(host);
  chosen.set({ ...chosen.get(), [def.toolId]: preset.id });
  return true;
}

/** Keep the tool's nib as a new preset ("Brush n"), and choose it. */
export function saveBrushPreset(
  host: BundleHost,
  def: ToolOptionsDef,
): BrushPreset {
  const saved = savedBrushPresets(host);
  const preset: BrushPreset = {
    id: `saved-${saved.length + 1}-${Date.now().toString(36)}`,
    label: t(BAR.presetNamed, { n: saved.length + 1 }),
    values: nibOf(host, def),
    saved: true,
  };
  host.storage.set(SAVED_BRUSH_PRESETS_KEY, [
    ...saved.map((p) => ({ id: p.id, name: p.label, values: p.values })),
    { id: preset.id, name: preset.label, values: preset.values },
  ]);
  const chosen = brushPresetChosen(host);
  chosen.set({ ...chosen.get(), [def.toolId]: preset.id });
  return preset;
}

/** What the preset chooser shows for the tool's nib now: the preset it
 *  matches, else the last chosen one marked as edited. */
export function presetReading(
  host: BundleHost,
  def: ToolOptionsDef,
): { id: string | null; text: string; edited: boolean } {
  const all = [...BUILT_IN_BRUSH_PRESETS, ...savedBrushPresets(host)];
  const nib = nibOf(host, def);
  const last = brushPresetChosen(host).get()[def.toolId];
  const lastPreset = all.find((p) => p.id === last);
  if (lastPreset && sameNib(lastPreset.values, nib))
    return { id: lastPreset.id, text: presetName(lastPreset), edited: false };
  const match = all.find((p) => sameNib(p.values, nib));
  if (match) return { id: match.id, text: presetName(match), edited: false };
  if (lastPreset)
    return {
      id: lastPreset.id,
      text: t(BAR.presetEdited, { name: presetName(lastPreset) }),
      edited: true,
    };
  return { id: null, text: "—", edited: true };
}

/** Re-render on a change of the tool's options, from any surface. */
function useToolSettingsRevision(host: BundleHost, toolId: string): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const bump = () => setRevision((n) => n + 1);
    const sub = host.tools.onDidChangeSettings(toolId, bump);
    const off = onToolSettings(host, bump);
    const offChosen = brushPresetChosen(host).subscribe(bump);
    return () => {
      sub.dispose();
      off();
      offChosen();
    };
  }, [host, toolId]);
  return revision;
}

function PresetChooser({
  host,
  def,
}: {
  host: BundleHost;
  def: ToolOptionsDef;
}) {
  useToolSettingsRevision(host, def.toolId);
  const { Select } = host.widgets;
  const [, setSaved] = useState(0);
  const reading = presetReading(host, def);
  const all = [...BUILT_IN_BRUSH_PRESETS, ...savedBrushPresets(host)];
  const options = all.map((p) => ({
    value: p.id,
    label: p.id === reading.id && reading.edited ? reading.text : presetName(p),
  }));
  const canWrite = toolSettingsFor(host)?.set !== undefined;
  return (
    <span
      data-draw-bar-field="brush.preset"
      data-edited={reading.edited ? "" : undefined}
      style={{ display: "inline-flex", gap: 4 }}
    >
      <Select
        value={reading.id}
        options={options}
        ariaLabel={t(BAR.preset)}
        disabled={!canWrite}
        onChange={(id) => {
          const p = all.find((x) => x.id === id);
          if (p) choosePreset(host, def, p);
        }}
      />
      <BarButton
        id="brush.savePreset"
        label={t(BAR.savePreset)}
        unavailable={reading.edited ? null : t(BAR.presetSavedAlready)}
        onClick={() => {
          saveBrushPreset(host, def);
          setSaved((n) => n + 1);
        }}
      />
    </span>
  );
}

/** The document's swatches, read while the Ink control is shown. */
function createSwatchList(host: BundleHost) {
  return createLiveRead<readonly { selfId: string; name: string }[]>(
    [],
    async () =>
      (
        await host.document.collection<{ selfId: string; name: string }>(
          "swatches",
        )
      ).map((s) => ({ selfId: s.selfId, name: s.name })),
    (changed) => {
      const sub = host.document.onDidChange(changed);
      return () => sub.dispose();
    },
  );
}

function InkChooser({
  host,
  swatches,
}: {
  host: BundleHost;
  swatches: ReturnType<typeof createSwatchList>;
}) {
  const list = useBarStore(swatches);
  const ink = useBarStore(brushInk(host));
  const { Select } = host.widgets;
  const DEFAULT = "";
  return (
    <span data-draw-bar-field="brush.ink">
      <Select
        value={ink ?? DEFAULT}
        options={[
          { value: DEFAULT, label: t(BAR.inkDefault) },
          ...list.map((s) => ({ value: s.selfId, label: s.name })),
        ]}
        ariaLabel={t(BAR.ink)}
        onChange={(v) => brushInk(host).set(v === DEFAULT ? null : v)}
      />
    </span>
  );
}

/** Whether the result stays adjustable: the brushes' `result` and the
 *  Width tool's `mode` say it the same way. */
function ResultNote({
  host,
  def,
  keyName,
  outline,
}: {
  host: BundleHost;
  def: ToolOptionsDef;
  keyName: string;
  outline: string;
}) {
  useToolSettingsRevision(host, def.toolId);
  const isOutline = valueOf(host, def, keyName) === outline;
  const widthTool = def.toolId === WIDTH_OPTIONS.toolId;
  return isOutline ? (
    <BarReadout
      id={`${widthTool ? "width" : "brush"}.result`}
      text={t(widthTool ? BAR.widthOutlineNote : BAR.brushOutlineNote)}
      title={t(widthTool ? BAR.widthOutlineTitle : BAR.brushOutlineTitle)}
      tone="warn"
    />
  ) : (
    <BarReadout
      id={`${widthTool ? "width" : "brush"}.result`}
      text={t(widthTool ? BAR.widthLiveNote : BAR.brushLiveNote)}
    />
  );
}

/** The swatch list each editor's Ink controls share. */
const swatchLists = new WeakMap<
  BundleHost,
  ReturnType<typeof createSwatchList>
>();
const swatchListOf = (host: BundleHost) => {
  let l = swatchLists.get(host);
  if (!l) swatchLists.set(host, (l = createSwatchList(host)));
  return l;
};

export const BRUSH_GROUP = "media.paged.draw.bar.brush";
export const WIDTH_GROUP = "media.paged.draw.bar.width";

const toolContext = (toolId: string) => `paged.layout.tool:${toolId}`;

/** The brushes' controls (Paintbrush, Blob Brush) and the Width tool's. */
export function brushControls(host: BundleHost): ControlContribution[] {
  const brushes = [PAINTBRUSH_OPTIONS, BLOB_BRUSH_OPTIONS];
  const out: ControlContribution[] = [];
  for (const def of brushes) {
    const kind = def.toolId.split(".").pop()!;
    const contexts = [toolContext(def.toolId)];
    out.push(
      {
        id: `media.paged.draw.bar.${kind}.preset`,
        label: t(BAR.preset),
        contexts,
        group: BRUSH_GROUP,
        type: "custom",
        minWidth: 220,
        priority: 90,
        render: () => <PresetChooser host={host} def={def} />,
      },
      {
        id: `media.paged.draw.bar.${kind}.result`,
        label: t(BAR.brushResult),
        contexts,
        group: BRUSH_GROUP,
        type: "custom",
        minWidth: 120,
        priority: 70,
        render: () => (
          <ResultNote
            host={host}
            def={def}
            keyName="result"
            outline="outline"
          />
        ),
      },
      {
        id: `media.paged.draw.bar.${kind}.ink`,
        label: t(BAR.ink),
        contexts,
        group: BRUSH_GROUP,
        type: "custom",
        minWidth: 120,
        priority: 80,
        render: () => <InkChooser host={host} swatches={swatchListOf(host)} />,
      },
    );
  }
  out.push({
    id: "media.paged.draw.bar.width.result",
    label: t(BAR.widthResult),
    contexts: [toolContext(WIDTH_OPTIONS.toolId)],
    group: WIDTH_GROUP,
    type: "custom",
    minWidth: 180,
    priority: 90,
    render: () => (
      <ResultNote
        host={host}
        def={WIDTH_OPTIONS}
        keyName="mode"
        outline="outline"
      />
    ),
  });
  return out;
}

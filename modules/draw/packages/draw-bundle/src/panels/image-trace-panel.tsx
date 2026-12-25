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

// The IMAGE TRACE panel (WP6.6) — where the Draw ▸ Trace image… row's
// ellipsis asks its question: a PRESET (Illustrator's names), the options
// it sets (any of which can be changed — the preset then reads "Custom"),
// LIVE (re-trace when the image's link changes) and the two verbs: Trace
// the selected image, or Re-trace the selected traced image / artwork
// with these options, which replaces the previous result in one undo
// step. A selected traced image shows the options its record keeps.
//
// It writes through the exact appliers the commands use.
//
// Direct Layout 24.10: the panel names the traced image's file and its
// current trace, and offers two ways on a traced image. Replace… asks
// first, saying how many regions were edited by hand since the trace
// (`trace-edits.ts`) and so would be lost; Trace as copy traces again as
// new artwork in a new generation, so the trace and its edits stay. A
// Compare view shows the placed image beside the trace at the same scale,
// and the live option says what a changed link does.

import type {
  BundleHost,
  ElementId,
  PanelProps,
} from "@paged-media/plugin-api";
import {
  About,
  Checkbox,
  color,
  FieldSelect,
  font,
  Refusal,
  Tab,
  TabList,
  TabPanel,
  useActionFeedback,
  useConfirm,
} from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import * as React from "react";

import {
  applyImageTrace,
  applyKeepEditedTrace,
  applyRetraceImage,
  imageTraceOf,
  retraceSourceOf,
  type ImageTraceRecord,
} from "../commands/image-trace";
import {
  presetMatching,
  tracePresetOptions,
  TRACE_PRESET_IDS,
  TRACE_PRESET_NAMES,
  type TracePresetId,
} from "../commands/trace-presets";
import { linkIndex } from "../link-index";
import {
  bytesPrint,
  sourceNameOf,
  traceEditsOf,
  type TraceEdits,
} from "../commands/trace-edits";
import { TRACE_DEFAULTS, type TraceOptions } from "../trace-engine";
import { ElementThumb } from "./element-thumb";
import { NumberRow, PanelIntro } from "./panel-parts";
import { usePanelReload } from "./use-panel-reload";
import { hostHere } from "../open-document";

const M = defineMessages("draw.imageTracePanel", {
  title: "Image trace",
  summary:
    "Turn the selected placed image into vector paths, starting from a preset; Re-trace replaces a trace with new options in one undo step.",
  preset: "Preset",
  custom: "Custom",
  mode: "Mode",
  modeColor: "Color",
  modeBw: "Black and white",
  modeCenterline: "Centerline (strokes)",
  paths: "Paths",
  pathsSpline: "Curves",
  pathsPolygon: "Corners",
  maxColors: "Colors (0 = automatic)",
  grayscale: "Grays only",
  threshold: "Threshold",
  speckle: "Ignore areas smaller than (px)",
  ignoreWhite: "Ignore white",
  live: "Re-trace on link change",
  liveOn:
    "On: a new link traces the image again and replaces this trace, unless it was edited by hand.",
  liveOff: "Off: a new link leaves this trace as it is.",
  source: "Source · {name}",
  views: "Image trace views",
  traceTab: "Trace",
  compareTab: "Compare",
  comparePlaced: "Placed image",
  compareTrace: "Trace",
  compareNone: "Nothing to show",
  editsFound:
    "Replacing this trace discards edits in {n, plural, one {# region} other {# regions}}. Trace a copy to retain them.",
  editsRemoved:
    "{n, plural, one {# region was} other {# regions were}} deleted by hand and would come back.",
  editsGroup: "The trace's group has a look of its own, which would be lost.",
  sampled:
    "Traced at {width} × {height} px ({percent}% of the image's resolution), {n, plural, one {# path} other {# paths}}",
  outdated:
    "The image changed since this trace was made. Replace the trace, trace a copy, or keep it as it is.",
  keep: "Keep edited",
  keepHint: "Leave this trace as it is; it no longer follows its image",
  editsNone:
    "No region of this trace was edited by hand ({n, plural, one {# region} other {# regions}} checked).",
  editsUnknown:
    "{n, plural, one {# region was} other {# regions were}} traced before edits were tracked and cannot be checked.",
  replaceQuestion: "Replace the trace of {name}?",
  replaceAction: "Replace",
  copy: "Trace as copy",
  copyHint:
    "Trace the image again as new artwork; the current trace and its edits stay",
  trace: "Trace",
  traceHint: "Trace the selected placed image with these options",
  retrace: "Replace…",
  retraceHint:
    "Trace the selected traced image again with these options and replace its previous result",
  traced: "Selected trace: {preset}",
  notTraced: "The selection is not a traced image.",
  note: "A trace is ordinary artwork: its regions can be edited, but a Re-trace replaces them. Centerline presets trace the middle of the ink as open strokes at the ink's average width. Color counts snap the image to that many colors first. A live trace is traced again inside the edit that changes the image's link, so one Undo takes both back.",
});

export const IMAGE_TRACE_PANEL_NOTE = M.note;

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `12px ${font.sans}`,
};
const buttonStyle: React.CSSProperties = {
  font: `12px ${font.sans}`,
  padding: "2px 10px",
  color: color.fg,
};
const tabStyle = (on: boolean): React.CSSProperties => ({
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 4px",
  font: `12px ${font.sans}`,
  fontWeight: on ? 600 : 400,
  color: color.fg,
});

export function makeImageTracePanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [options, setOptions] = React.useState<Required<TraceOptions>>({
      ...TRACE_DEFAULTS,
    });
    const [live, setLive] = React.useState(false);
    const [traced, setTraced] = React.useState<string | null>(null);
    const [followed, setFollowed] = React.useState<string | null>(null);
    /** The traced image the panel speaks of, and its file's name. */
    const [source, setSource] = React.useState<ElementId | null>(null);
    const [sourceName, setSourceName] = React.useState<string | null>(null);
    const [view, setView] = React.useState<"trace" | "compare">("trace");
    /** The last check of the trace's hand edits (on request). */
    const [edits, setEdits] = React.useState<TraceEdits | null>(null);
    const [reloads, setReloads] = React.useState(0);
    /** What the current trace was made from. */
    const [made, setMade] = React.useState<{
      record: ImageTraceRecord | null;
      outdated: boolean;
    }>({ record: null, outdated: false });

    const reload = usePanelReload(
      host,
      "image-trace",
      async ({ live: alive }) => {
        const found = await retraceSourceOf(host);
        if (!alive()) return;
        setReloads((n) => n + 1);
        if (!found) {
          setTraced(null);
          setSource(null);
          setSourceName(null);
          setMade({ record: null, outdated: false });
          return;
        }
        const record = imageTraceOf(
          await linkIndex(host)
            .envelopeOf(found)
            .catch(() => null),
        );
        if (!alive()) return;
        const key = record
          ? `${String(found.id)}|${JSON.stringify(record.options)}`
          : null;
        const asset = record?.print
          ? await host.assets.getPlacedImage(String(found.id)).catch(() => null)
          : null;
        if (!alive()) return;
        setMade({
          record,
          outdated: asset !== null && bytesPrint(asset.bytes) !== record?.print,
        });
        setTraced(record ? (record.preset ?? "") : null);
        setSource(record ? found : null);
        setSourceName(record ? sourceNameOf(record) : null);
        // Follow a newly selected trace's own options once, not on every
        // reload (a typed change must survive a selection reload).
        if (record && key !== followed) {
          setFollowed(key);
          setOptions({ ...record.options });
          setLive(record.live === true);
          setEdits(null);
        }
      },
    );
    const { refusal, run } = useActionFeedback(host, reload, "draw panel");
    const confirm = useConfirm({
      target: source ? String(source.id) : undefined,
    });

    const preset: TracePresetId | null = presetMatching(options);
    const set = <K extends keyof TraceOptions>(
      k: K,
      v: Required<TraceOptions>[K],
    ) => setOptions({ ...options, [k]: v });
    const payload = () => ({ ...options, live, ...(preset ? { preset } : {}) });
    const presetName = (id: TracePresetId | null): string =>
      id ? s.t(TRACE_PRESET_NAMES[id]) : s.t(M.custom);

    const check = async (): Promise<TraceEdits | null> => {
      const found = source ? await traceEditsOf(host, source) : null;
      setEdits(found);
      return found;
    };
    const editsLine = (e: TraceEdits): string =>
      [
        e.edited > 0
          ? s.t(M.editsFound, { n: e.edited })
          : s.t(M.editsNone, { n: e.regions - e.unknown }),
        e.removed > 0 ? s.t(M.editsRemoved, { n: e.removed }) : null,
        e.group ? s.t(M.editsGroup) : null,
        e.unknown > 0 ? s.t(M.editsUnknown, { n: e.unknown }) : null,
      ]
        .filter((x): x is string => x !== null)
        .join(" ");
    const askReplace = async (from: HTMLElement) => {
      const found = await check();
      if (!found) return;
      confirm.confirm(
        "replace",
        () =>
          void run(() =>
            applyRetraceImage(host, { ...payload(), replaceEdited: true }),
          ),
        {
          question: s.t(M.replaceQuestion, { name: sourceName ?? "" }),
          details: editsLine(found),
          action: s.t(M.replaceAction),
        },
        from,
      );
    };
    const traceAsCopy = () =>
      void run(async () => {
        const here = hostHere(host);
        if (source) await here.selection.set([source]);
        return applyImageTrace(here, payload());
      });
    const openCompare = () => {
      setView("compare");
      void check();
    };

    const optionsView = (
      <>
        <label style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.preset)}</span>
          <FieldSelect
            aria-label={s.t(M.preset)}
            data-draw-image-trace-preset-select
            value={preset ?? ""}
            onChange={(e) => {
              const id = e.target.value as TracePresetId;
              if (TRACE_PRESET_IDS.includes(id))
                setOptions(tracePresetOptions(id));
            }}
          >
            {preset === null && <option value="">{s.t(M.custom)}</option>}
            {TRACE_PRESET_IDS.map((id) => (
              <option key={id} value={id}>
                {s.t(TRACE_PRESET_NAMES[id])}
              </option>
            ))}
          </FieldSelect>
        </label>
        <label style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.mode)}</span>
          <FieldSelect
            aria-label={s.t(M.mode)}
            data-draw-image-trace-mode
            value={options.mode}
            onChange={(e) =>
              set("mode", e.target.value as Required<TraceOptions>["mode"])
            }
          >
            <option value="color">{s.t(M.modeColor)}</option>
            <option value="bw">{s.t(M.modeBw)}</option>
            <option value="centerline">{s.t(M.modeCenterline)}</option>
          </FieldSelect>
        </label>
        <label style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.paths)}</span>
          <FieldSelect
            aria-label={s.t(M.paths)}
            data-draw-image-trace-paths
            value={options.pathMode}
            onChange={(e) =>
              set(
                "pathMode",
                e.target.value as Required<TraceOptions>["pathMode"],
              )
            }
          >
            <option value="spline">{s.t(M.pathsSpline)}</option>
            <option value="polygon">{s.t(M.pathsPolygon)}</option>
          </FieldSelect>
        </label>
        {options.mode === "color" ? (
          <>
            <NumberRow
              host={host}
              label={s.t(M.maxColors)}
              value={options.maxColors}
              min={0}
              max={256}
              attr={["data-draw-image-trace-colors", ""]}
              onCommit={(v) => set("maxColors", Math.max(0, Math.round(v)))}
            />
            <Checkbox
              label={s.t(M.grayscale)}
              checked={options.grayscale}
              onChange={(on) => set("grayscale", on)}
              inputProps={{ "data-draw-image-trace-grayscale": "" } as object}
            />
          </>
        ) : (
          <NumberRow
            host={host}
            label={s.t(M.threshold)}
            value={options.bwThreshold}
            min={0}
            max={255}
            attr={["data-draw-image-trace-threshold", ""]}
            onCommit={(v) => set("bwThreshold", Math.round(v))}
          />
        )}
        <NumberRow
          host={host}
          label={s.t(M.speckle)}
          value={options.filterSpeckle}
          min={0}
          attr={["data-draw-image-trace-speckle", ""]}
          onCommit={(v) => set("filterSpeckle", Math.max(0, Math.round(v)))}
        />
        <Checkbox
          label={s.t(M.ignoreWhite)}
          checked={options.ignoreWhite}
          onChange={(on) => set("ignoreWhite", on)}
          inputProps={{ "data-draw-image-trace-ignore-white": "" } as object}
        />
      </>
    );

    const compareView = (
      <div style={{ ...rowStyle, alignItems: "flex-start" }}>
        {(
          [
            [M.comparePlaced, source, "source"],
            [M.compareTrace, edits?.artwork ?? null, "trace"],
          ] as const
        ).map(([label, id, which]) => (
          <div key={which} style={{ flex: 1, textAlign: "center" }}>
            <ElementThumb
              host={host}
              kind={id ? id.kind : null}
              id={id ? String(id.id) : null}
              stamp={reloads}
              label={s.t(label)}
              fallback={s.t(M.compareNone)}
              size={96}
              attr={["data-draw-image-trace-compare", which]}
            />
            <div style={{ opacity: 0.7 }}>{s.t(label)}</div>
          </div>
        ))}
      </div>
    );

    return (
      <div
        style={{ padding: 12 }}
        data-draw-image-trace-panel
        data-draw-image-trace-preset={preset ?? "custom"}
        data-draw-image-trace-traced={traced === null ? "" : "true"}
      >
        <PanelIntro
          summary={s.t(M.summary)}
          attr="data-draw-image-trace-intro"
        />
        {sourceName !== null && (
          <div style={rowStyle} data-draw-image-trace-source>
            {s.t(M.source, { name: sourceName })}
          </div>
        )}
        <div style={{ ...rowStyle, opacity: 0.7 }} data-draw-image-trace-status>
          {traced === null
            ? s.t(M.notTraced)
            : s.t(M.traced, {
                preset: presetName(
                  traced === "" ? null : (traced as TracePresetId),
                ),
              })}
        </div>
        {made.record?.count !== undefined && (
          <div
            style={{ ...rowStyle, opacity: 0.7 }}
            data-draw-image-trace-sampled
          >
            {s.t(M.sampled, {
              width: made.record.traced[0],
              height: made.record.traced[1],
              percent: Math.round(made.record.scale * 100),
              n: made.record.count,
            })}
          </div>
        )}
        {made.outdated && (
          <div style={rowStyle} data-draw-image-trace-outdated>
            {s.t(M.outdated)}
          </div>
        )}
        <TabList label={s.t(M.views)} style={{ ...rowStyle, paddingTop: 6 }}>
          <Tab
            selected={view === "trace"}
            style={tabStyle(view === "trace")}
            data-draw-image-trace-tab="trace"
            onClick={() => setView("trace")}
          >
            {s.t(M.traceTab)}
          </Tab>
          <Tab
            selected={view === "compare"}
            style={tabStyle(view === "compare")}
            data-draw-image-trace-tab="compare"
            disabled={source === null}
            onClick={openCompare}
          >
            {s.t(M.compareTab)}
          </Tab>
        </TabList>
        <TabPanel selected={view === "trace"}>{optionsView}</TabPanel>
        <TabPanel selected={view === "compare"}>{compareView}</TabPanel>

        <Checkbox
          label={s.t(M.live)}
          checked={live}
          onChange={setLive}
          inputProps={{ "data-draw-image-trace-live": "" } as object}
        />
        <div
          style={{ ...rowStyle, opacity: 0.7, paddingLeft: 20 }}
          data-draw-image-trace-live-effect
        >
          {s.t(live ? M.liveOn : M.liveOff)}
        </div>
        {edits && (
          <div
            style={{ ...rowStyle, opacity: 0.8 }}
            data-draw-image-trace-edits
          >
            {editsLine(edits)}
          </div>
        )}
        <div style={{ ...rowStyle, paddingTop: 8 }}>
          {traced === null ? (
            <button
              type="button"
              style={buttonStyle}
              title={s.t(M.traceHint)}
              data-draw-image-trace-run
              onClick={() => void run(() => applyImageTrace(host, payload()))}
            >
              {s.t(M.trace)}
            </button>
          ) : (
            <>
              <button
                type="button"
                style={buttonStyle}
                title={s.t(M.retraceHint)}
                data-draw-image-trace-retrace
                onClick={(e) => void askReplace(e.currentTarget)}
              >
                {s.t(M.retrace)}
              </button>
              <button
                type="button"
                style={buttonStyle}
                title={s.t(M.copyHint)}
                data-draw-image-trace-copy
                onClick={traceAsCopy}
              >
                {s.t(M.copy)}
              </button>
              {made.outdated && live && source !== null && (
                <button
                  type="button"
                  style={buttonStyle}
                  title={s.t(M.keepHint)}
                  data-draw-image-trace-keep
                  onClick={() =>
                    void run(async () => {
                      if (await applyKeepEditedTrace(host, source))
                        setLive(false);
                    })
                  }
                >
                  {s.t(M.keep)}
                </button>
              )}
            </>
          )}
        </div>
        {confirm.dialogFor("replace")}
        <Refusal text={refusal} />
        <About attr="data-draw-image-trace-note">
          {s.t(IMAGE_TRACE_PANEL_NOTE)}
        </About>
      </div>
    );
  };
  return { title: t(M.title), component: Component, defaultDock: "right" };
}

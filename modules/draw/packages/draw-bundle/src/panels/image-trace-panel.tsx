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
// It writes through the exact appliers the commands use, and reads what the
// engine says of a trace and of a set of options (`imageTraces`,
// `tracePlan`, engine ADR 1560).
//
// Direct Layout 24.10: the panel names the traced image's file and its
// current trace, and offers two ways on a traced image. Replace… asks
// first, saying how many regions were edited by hand since the trace and
// so would be lost; Trace as copy traces again as new artwork, so the
// trace and its edits stay. A Compare view shows the placed image beside
// the trace at the same scale, and the live option says what a changed
// link does.

import type {
  BundleHost,
  ImageTrace,
  PanelProps,
  TraceSettings,
} from "@paged-media/plugin-api";
import {
  About,
  Checkbox,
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
  imageTraces,
  traceMeant,
  tracePlan,
} from "../commands/image-trace";
import {
  TRACE_PRESET_IDS,
  TRACE_PRESET_NAMES,
  type TracePresetId,
} from "../commands/trace-presets";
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
  speckle: "Smallest area (px)",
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

/** A picture's file name, for "Source · castle.png". */
export function sourceNameOf({ uri }: Pick<ImageTrace, "uri">): string {
  if (uri.startsWith("data:")) return uri.slice(0, 24);
  // The last path segment, without a scheme ("file:blocks.png").
  const last = uri.split(/[\\/]/).pop() ?? uri;
  const name = last.replace(/^[a-z][a-z0-9+.-]*:/i, "");
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** The options shown, in full, and the preset they are. */
interface Draft {
  settings: TraceSettings;
  preset: TracePresetId | null;
}

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `var(--dock-text, 14px) ${font.sans}`,
};

export function makeImageTracePanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [{ settings, preset }, setDraft] = React.useState<Draft>({
      settings: {},
      preset: null,
    });
    const [live, setLive] = React.useState(false);
    const [followed, setFollowed] = React.useState<string | null>(null);
    /** The trace the panel speaks of. */
    const [traced, setTraced] = React.useState<ImageTrace | null>(null);
    const [view, setView] = React.useState<"trace" | "compare">("trace");
    const [reloads, setReloads] = React.useState(0);

    const showOptions = async (next: TraceSettings) => {
      const plan = await tracePlan(host, null, next);
      if (plan)
        setDraft({ settings: plan.settings, preset: plan.preset ?? null });
    };
    const reload = usePanelReload(
      host,
      "image-trace",
      async ({ live: alive }) => {
        const found = await traceMeant(host);
        if (!alive()) return;
        setReloads((n) => n + 1);
        setTraced(found);
        // Follow a newly selected trace's own options once, not on every
        // reload (a typed change must survive a selection reload).
        const key = found
          ? `${String(found.item.id)}|${JSON.stringify(found.settings)}`
          : (followed ?? "");
        if (key === followed) return;
        setFollowed(key);
        if (found) setLive(found.live);
        await showOptions(found?.settings ?? {});
      },
    );
    const { refusal, run } = useActionFeedback(host, reload, "draw panel");
    const confirm = useConfirm({
      target: traced ? String(traced.item.id) : undefined,
    });

    const set = (given: TraceSettings) => {
      const next = { ...settings, ...given };
      setDraft({ settings: next, preset });
      void showOptions(next);
    };
    const payload = () => ({ ...settings, live });
    const presetName = (id: TracePresetId | undefined): string =>
      id ? s.t(TRACE_PRESET_NAMES[id]) : s.t(M.custom);

    const editsLine = (e: ImageTrace): string =>
      [
        e.edited > 0
          ? s.t(M.editsFound, { n: e.edited })
          : s.t(M.editsNone, { n: e.regions.length - e.unknown }),
        e.removed > 0 ? s.t(M.editsRemoved, { n: e.removed }) : null,
        e.groupEdited ? s.t(M.editsGroup) : null,
        e.unknown > 0 ? s.t(M.editsUnknown, { n: e.unknown }) : null,
      ]
        .filter((x): x is string => x !== null)
        .join(" ");
    const askReplace = async (from: HTMLElement) => {
      const [now] = traced ? await imageTraces(host, [traced.item]) : [];
      if (!now) return;
      confirm.confirm(
        "replace",
        () =>
          void run(() =>
            applyRetraceImage(host, {
              ...payload(),
              sourceId: now.item,
              replaceEdited: true,
            }),
          ),
        {
          question: s.t(M.replaceQuestion, { name: sourceNameOf(now) }),
          details: editsLine(now),
          action: s.t(M.replaceAction),
        },
        from,
      );
    };
    const traceAsCopy = () =>
      void run(async () => {
        const here = hostHere(host);
        if (traced) await here.selection.set([traced.item]);
        return applyImageTrace(here, payload());
      });

    const optionsView = (
      <>
        <label className="pg-field">
          <span className="pg-field-name">{s.t(M.preset)}</span>
          <FieldSelect
            aria-label={s.t(M.preset)}
            data-draw-image-trace-preset-select
            value={preset ?? ""}
            onChange={(e) => {
              const id = e.target.value as TracePresetId;
              if (!TRACE_PRESET_IDS.includes(id)) return;
              setDraft({ settings, preset: id });
              void showOptions({ preset: id });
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
        <label className="pg-field">
          <span className="pg-field-name">{s.t(M.mode)}</span>
          <FieldSelect
            aria-label={s.t(M.mode)}
            data-draw-image-trace-mode
            value={settings.mode ?? "color"}
            onChange={(e) =>
              set({ mode: e.target.value as TraceSettings["mode"] })
            }
          >
            <option value="color">{s.t(M.modeColor)}</option>
            <option value="bw">{s.t(M.modeBw)}</option>
            <option value="centerline">{s.t(M.modeCenterline)}</option>
          </FieldSelect>
        </label>
        <label className="pg-field">
          <span className="pg-field-name">{s.t(M.paths)}</span>
          <FieldSelect
            aria-label={s.t(M.paths)}
            data-draw-image-trace-paths
            value={settings.pathMode ?? "spline"}
            onChange={(e) =>
              set({ pathMode: e.target.value as TraceSettings["pathMode"] })
            }
          >
            <option value="spline">{s.t(M.pathsSpline)}</option>
            <option value="polygon">{s.t(M.pathsPolygon)}</option>
          </FieldSelect>
        </label>
        {(settings.mode ?? "color") === "color" ? (
          <>
            <NumberRow
              host={host}
              label={s.t(M.maxColors)}
              value={settings.maxColors ?? 0}
              min={0}
              max={256}
              attr={["data-draw-image-trace-colors", ""]}
              onCommit={(v) => set({ maxColors: Math.max(0, Math.round(v)) })}
            />
            <Checkbox
              label={s.t(M.grayscale)}
              checked={settings.grayscale ?? false}
              onChange={(on) => set({ grayscale: on })}
              inputProps={{ "data-draw-image-trace-grayscale": "" } as object}
            />
          </>
        ) : (
          <NumberRow
            host={host}
            label={s.t(M.threshold)}
            value={settings.bwThreshold ?? 0}
            min={0}
            max={255}
            attr={["data-draw-image-trace-threshold", ""]}
            onCommit={(v) => set({ bwThreshold: Math.round(v) })}
          />
        )}
        <NumberRow
          host={host}
          label={s.t(M.speckle)}
          value={settings.filterSpeckle ?? 0}
          min={0}
          attr={["data-draw-image-trace-speckle", ""]}
          onCommit={(v) => set({ filterSpeckle: Math.max(0, Math.round(v)) })}
        />
        <Checkbox
          label={s.t(M.ignoreWhite)}
          checked={settings.ignoreWhite ?? false}
          onChange={(on) => set({ ignoreWhite: on })}
          inputProps={{ "data-draw-image-trace-ignore-white": "" } as object}
        />
      </>
    );

    const compareView = (
      <div style={{ ...rowStyle, alignItems: "flex-start" }}>
        {(
          [
            [M.comparePlaced, traced?.item, "source"],
            [M.compareTrace, traced?.group ?? traced?.regions[0], "trace"],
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
        className="pg-panel-body"
        data-draw-image-trace-panel
        data-draw-image-trace-preset={preset ?? "custom"}
        data-draw-image-trace-traced={traced === null ? "" : "true"}
      >
        <PanelIntro
          summary={s.t(M.summary)}
          attr="data-draw-image-trace-intro"
        />
        {traced && (
          <div className="pg-row" data-draw-image-trace-source>
            {s.t(M.source, { name: sourceNameOf(traced) })}
          </div>
        )}
        <div className="pg-row pg-panel-note" data-draw-image-trace-status>
          {traced === null
            ? s.t(M.notTraced)
            : s.t(M.traced, { preset: presetName(traced.preset) })}
        </div>
        {traced?.made !== undefined && (
          <div className="pg-row pg-panel-note" data-draw-image-trace-sampled>
            {s.t(M.sampled, {
              width: traced.size[0],
              height: traced.size[1],
              percent: Math.round(traced.scale * 100),
              n: traced.made,
            })}
          </div>
        )}
        {traced?.changed && (
          <div className="pg-row" data-draw-image-trace-outdated>
            {s.t(M.outdated)}
          </div>
        )}
        <TabList label={s.t(M.views)}>
          <Tab
            selected={view === "trace"}

            data-draw-image-trace-tab="trace"
            onClick={() => setView("trace")}
          >
            {s.t(M.traceTab)}
          </Tab>
          <Tab
            selected={view === "compare"}

            data-draw-image-trace-tab="compare"
            disabled={traced === null}
            onClick={() => setView("compare")}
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
        <div className="pg-panel-note" data-draw-image-trace-live-effect>
          {s.t(live ? M.liveOn : M.liveOff)}
        </div>
        {traced && (
          <div className="pg-row pg-panel-note" data-draw-image-trace-edits>
            {editsLine(traced)}
          </div>
        )}
        <div className="pg-row">
          {traced === null ? (
            <button
              type="button"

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

                title={s.t(M.retraceHint)}
                data-draw-image-trace-retrace
                onClick={(e) => void askReplace(e.currentTarget)}
              >
                {s.t(M.retrace)}
              </button>
              <button
                type="button"

                title={s.t(M.copyHint)}
                data-draw-image-trace-copy
                onClick={traceAsCopy}
              >
                {s.t(M.copy)}
              </button>
              {traced.changed && live && (
                <button
                  type="button"

                  title={s.t(M.keepHint)}
                  data-draw-image-trace-keep
                  onClick={() =>
                    void run(async () => {
                      if (await applyKeepEditedTrace(host, traced.item))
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

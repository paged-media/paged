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

// The REPEAT OPTIONS panel — §12.4's parameters, the three make verbs,
// and the two that take a repeat apart again. Every knob here is a real
// `RepeatParams` field the recipe persists, and the buttons drive the
// SAME appliers the commands do — no second write path to drift from.
//
// An expert-leaf REACT panel for the Layers / Appearance / Graphic
// Styles / Symbols / Live Paint / Pattern reason (B-01): a list of
// records with per-row actions, plus an enum + numeric form, is above
// the v1 schema panel's scalar binding ceiling.
//
// Direct Layout 24.06: the original counts in the requested total, so a
// record reads "1 original + 7 copies"; a clipped record says how many
// copies its frame cuts and outlines them on the page (`repeat-clip.ts`),
// a wholly hidden one included; and the two exits say what they keep —
// Expand into separate objects, Remove copies (keep the original).

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import type { RepeatKind } from "@paged-media/vector-geometry";
import * as React from "react";

import {
  applyExpandRepeat,
  applyMakeRepeat,
  applyReleaseRepeat,
  applySelectRepeatInstances,
  applyUpdateRepeat,
  readRepeatLibrary,
  repeatInstanceCounts,
  resolveRepeat,
  REPEAT_DEFAULTS,
  REPEAT_KINDS,
  type RepeatParams,
  type RepeatRecord,
} from "../commands/repeat";
import {
  repeatClipReport,
  type RepeatClipReport,
} from "../commands/repeat-clip";
import { useFollowedDraft, usePanelReload } from "./use-panel-reload";
import {
  Checkbox,
  About,
  color,
  font,
  Refusal,
  Tab,
  TabList,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { RecipeAutoUpdateToggle } from "./recipe-auto-update-toggle";
import { NumberRow, PanelIntro, tokenLabel } from "./panel-parts";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("draw.repeatPanel", {
  summary:
    "Repeat the selected artwork around a circle, in a grid or as a mirror image; Update this rebuilds the copies after you edit the original.",
  note: "A repeat makes real copies of the artwork and remembers how it built them. The original counts as one of the positions: eight positions are the original and seven copies. While Update automatically is on, editing the original rebuilds the copies in the same undo step; with it off, they move only when you choose Update this. Dragging the on-canvas handle changes one setting and shows a guide; the copies are rebuilt when you let go, as one undo step. Clipping groups the copies with a frame on top that crops them (a clipping mask), and every position is placed, even one the frame hides completely; the original stays outside the frame so you can keep editing it. Building or updating a repeat is one undo step, clipped or not (two when clipping on an engine without clipping masks). Expand keeps every copy as separate artwork; Remove copies deletes them and keeps the original where it is. Undo takes the saved settings back with the copies.",
  rowAround: "{count} around {radius} pt",
  rowAxis: "axis {angle}°",
  rowClipped: " · clipped",
  rowPlaced: "({count, plural, one {# copy} other {# copies}} placed)",
  heading: "Repeats",
  buildHint: "Build a {kind} repeat from the selection",
  selectArtwork: "Select artwork first",
  kinds: "Repeat kind",
  totalPositions: "Total positions (the original is one)",
  radius: "Radius",
  startAngle: "Start angle",
  arc: "Arc (360° = full ring)",
  rotate: "Rotate copies with the arc",
  columns: "Columns",
  rows: "Rows",
  hSpacing: "Horizontal gap (negative overlaps)",
  vSpacing: "Vertical gap (negative overlaps)",
  flipColumns: "Flip odd columns",
  flipRows: "Flip odd rows",
  axisAngle: "Axis angle (90° = vertical)",
  axisOffset: "Axis offset (blank = the edge)",
  frame: "Frame",
  clip: "Clip copies to frame",
  keepOnPage: "Keep copies on the page",
  keepOnPageClipped:
    "A clipped repeat places every position; the frame crops what crosses its edge",
  showClipped: "Show clipped outlines",
  empty:
    "No repeats yet. Select artwork and choose + Radial, + Grid or + Mirror.",
  counted:
    "{originals, plural, one {# original} other {# originals}} + {copies, plural, one {# copy} other {# copies}}",
  partly:
    "{count, plural, one {# copy partly clipped} other {# copies partly clipped}}",
  hidden:
    "{count, plural, one {# copy hidden by the frame} other {# copies hidden by the frame}}",
  updateHint:
    "Rebuild the copies with the settings above and the original's current shape",
  update: "Update this",
  selectHint: "Select this repeat's copies",
  select: "Select copies",
  expandHint:
    "Stop tracking the repeat and keep all objects: every copy becomes separate artwork",
  expand: "Expand into separate objects",
  releaseHint: "Delete every copy; the original keeps its position and size",
  release: "Remove copies, keep original",
  title: "Repeat options",
});

export const REPEAT_PANEL_ID = "media.paged.draw.panel.repeat";

/** What the panel is for, in one sentence (shown at the top). */
export const REPEAT_SUMMARY = M.summary;

/** The "About" text. Exported so the conformance spec pins the wording. */
export const REPEAT_PANEL_NOTE = M.note;

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `12px ${font.sans}`,
};
const iconBtn: React.CSSProperties = {
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 3px",
  font: `12px ${font.sans}`,
  color: color.fg,
};
const sectionStyle: React.CSSProperties = {
  font: `11px ${font.sans}`,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  opacity: 0.65,
  paddingTop: 8,
};
const mutedStyle: React.CSSProperties = {
  opacity: 0.6,
  font: `12px ${font.sans}`,
};

/** The one-line summary a repeat row shows: its kind, what it asked for
 *  and how many instances are actually on the page. Pure — exported so
 *  the conformance spec pins the wording without a DOM. */
export function repeatRowLabel(record: RepeatRecord, placed: number): string {
  const p = record.params;
  const asked =
    p.kind === "radial"
      ? t(M.rowAround, { count: p.count, radius: Math.round(p.radiusPt) })
      : p.kind === "grid"
        ? `${p.columns} × ${p.rows}`
        : t(M.rowAxis, { angle: Math.round(p.angleDeg) });
  return (
    `${tokenLabel(p.kind)} · ${asked}${p.clip ? t(M.rowClipped) : ""} ` +
    t(M.rowPlaced, { count: placed })
  );
}

/** "1 original + 7 copies · 2 copies partly clipped": the originals count
 *  in the total, and a clipped record says what its frame cuts. Pure —
 *  exported so a spec pins the wording. */
export function repeatCountLabel(
  record: RepeatRecord,
  placed: number,
  clip: RepeatClipReport | null,
): string {
  const parts = [
    t(M.counted, { originals: record.sources.length, copies: placed }),
  ];
  const partly = clip?.clipped.filter((c) => c.cut === "partly").length ?? 0;
  const hidden = clip?.clipped.filter((c) => c.cut === "hidden").length ?? 0;
  if (partly > 0) parts.push(t(M.partly, { count: partly }));
  if (hidden > 0) parts.push(t(M.hidden, { count: hidden }));
  return parts.join(" · ");
}

/** The overlay of a record's clipped copies: a dashed outline each. */
function clippedOutlines(
  host: BundleHost,
  report: RepeatClipReport | null,
): () => void {
  if (!report?.pageId || report.clipped.length === 0) return () => {};
  const pageId = report.pageId;
  const layer = host.overlay.layer();
  layer.set(
    report.clipped.map((c) => {
      const [top, left, bottom, right] = c.bounds;
      const corner = (x: number, y: number) => ({
        anchor: [x, y] as [number, number],
        left: [x, y] as [number, number],
        right: [x, y] as [number, number],
      });
      return {
        pageId,
        anchors: [
          corner(left, top),
          corner(right, top),
          corner(right, bottom),
          corner(left, bottom),
        ],
        close: true,
        dashed: true,
      };
    }),
  );
  return () => layer.dispose();
}

export function makeRepeatPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [records, setRecords] = React.useState<RepeatRecord[]>([]);
    const [active, setActive] = React.useState<string | null>(null);
    const [placed, setPlaced] = React.useState<Record<string, number>>({});
    const [clip, setClip] = React.useState<RepeatClipReport | null>(null);
    const [showClipped, setShowClipped] = React.useState(true);
    const [hasSelection, setHasSelection] = React.useState(false);
    const [draft, setDraft, followDraft] =
      useFollowedDraft<RepeatParams>(REPEAT_DEFAULTS);

    // WHAT A RELOAD COSTS (`test/panels/repeat-panel.dom.test.tsx`, and it
    // may only go down): the recipe part once, and the document's links
    // once per document REVISION, tallied for every record in one pass.
    // It used to walk the whole document — and re-read the recipe — once
    // per RECORD, on every event. A CLIPPED active record adds what its
    // clip report reads (the sources' geometry and the page size).
    const reload = usePanelReload(
      host,
      "repeat",
      async ({ live, selection }) => {
        const library = await readRepeatLibrary(host);
        if (!live()) return;
        const id = await resolveRepeat(host, undefined, library);
        if (!live()) return;
        const tally = await repeatInstanceCounts(host, library);
        if (!live()) return;
        const saved = library.repeats.find((r) => r.id === id);
        const report = saved ? await repeatClipReport(host, saved) : null;
        if (!live()) return;
        setRecords(library.repeats);
        setHasSelection(selection.length > 0);
        setActive(id);
        setPlaced(tally);
        setClip(report);
        if (saved) followDraft(saved.id, saved.params);
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    React.useEffect(
      () => (showClipped ? clippedOutlines(host, clip) : undefined),
      [showClipped, clip],
    );

    const numberRow = (
      label: string,
      value: number | null,
      onCommit: (n: number) => void,
      attr: string,
      extra: {
        suffix?: string;
        length?: boolean;
        min?: number;
        step?: number;
      } = {},
    ) => (
      <NumberRow
        host={host}
        label={label}
        value={value}
        onCommit={onCommit}
        attr={["data-draw-repeat-field", attr]}
        {...extra}
      />
    );

    const checkRow = (
      label: string,
      value: boolean,
      onChange: (b: boolean) => void,
      attr: string,
      disabled?: string,
    ) => (
      <div style={{ padding: "2px 0" }} title={disabled}>
        <Checkbox
          label={label}
          description={disabled}
          checked={value}
          disabled={disabled !== undefined}
          onChange={onChange}
          inputProps={{ "data-draw-repeat-toggle": attr } as object}
        />
      </div>
    );

    return (
      <div
        style={{ padding: 12 }}
        data-draw-repeat-panel={records.length}
        data-draw-repeat-active={active ?? ""}
      >
        <PanelIntro
          summary={s.t(REPEAT_SUMMARY)}
          attr="data-draw-repeat-intro"
        />
        <RecipeAutoUpdateToggle host={host} panel="repeat" />
        <div style={{ ...rowStyle, justifyContent: "space-between" }}>
          <span style={{ ...sectionStyle, paddingTop: 0 }}>
            {s.t(M.heading)} ({records.length})
          </span>
        </div>
        <div style={rowStyle}>
          {REPEAT_KINDS.map((kind: RepeatKind) => (
            <button
              key={kind}
              type="button"
              style={iconBtn}
              title={
                hasSelection
                  ? s.t(M.buildHint, { kind: tokenLabel(kind) })
                  : s.t(M.selectArtwork)
              }
              data-draw-repeat-make={kind}
              disabled={!hasSelection}
              onClick={() =>
                void run(() => applyMakeRepeat(host, kind, { ...draft, kind }))
              }
            >
              + {tokenLabel(kind)}
            </button>
          ))}
        </div>

        <Refusal text={refusal} />

        <TabList
          label={s.t(M.kinds)}
          style={{ ...rowStyle, paddingTop: 8 }}
          data-draw-repeat-kinds
        >
          {REPEAT_KINDS.map((kind: RepeatKind) => (
            <Tab
              key={kind}
              selected={draft.kind === kind}
              style={{
                ...iconBtn,
                fontWeight: draft.kind === kind ? 600 : 400,
              }}
              data-draw-repeat-kind={kind}
              onClick={() => setDraft({ ...draft, kind })}
            >
              {tokenLabel(kind)}
            </Tab>
          ))}
        </TabList>

        {draft.kind === "radial" && (
          <>
            {numberRow(
              s.t(M.totalPositions),
              draft.count,
              (n) => setDraft({ ...draft, count: Math.round(n) }),
              "count",
              { min: 2 },
            )}
            {numberRow(
              s.t(M.radius),
              draft.radiusPt,
              (n) => setDraft({ ...draft, radiusPt: n }),
              "radiusPt",
              { length: true },
            )}
            {numberRow(
              s.t(M.startAngle),
              draft.startDeg,
              (n) => setDraft({ ...draft, startDeg: n }),
              "startDeg",
              { suffix: "°" },
            )}
            {numberRow(
              s.t(M.arc),
              draft.sweepDeg,
              (n) => setDraft({ ...draft, sweepDeg: n }),
              "sweepDeg",
              { suffix: "°" },
            )}
            {checkRow(
              s.t(M.rotate),
              draft.rotateInstances,
              (b) => setDraft({ ...draft, rotateInstances: b }),
              "rotateInstances",
            )}
          </>
        )}

        {draft.kind === "grid" && (
          <>
            {numberRow(
              s.t(M.columns),
              draft.columns,
              (n) => setDraft({ ...draft, columns: Math.round(n) }),
              "columns",
              { min: 1 },
            )}
            {numberRow(
              s.t(M.rows),
              draft.rows,
              (n) => setDraft({ ...draft, rows: Math.round(n) }),
              "rows",
              { min: 1 },
            )}
            {numberRow(
              s.t(M.hSpacing),
              draft.spacing[0],
              (n) => setDraft({ ...draft, spacing: [n, draft.spacing[1]] }),
              "spacingX",
              { length: true },
            )}
            {numberRow(
              s.t(M.vSpacing),
              draft.spacing[1],
              (n) => setDraft({ ...draft, spacing: [draft.spacing[0], n] }),
              "spacingY",
              { length: true },
            )}
            {checkRow(
              s.t(M.flipColumns),
              draft.flipColumns,
              (b) => setDraft({ ...draft, flipColumns: b }),
              "flipColumns",
            )}
            {checkRow(
              s.t(M.flipRows),
              draft.flipRows,
              (b) => setDraft({ ...draft, flipRows: b }),
              "flipRows",
            )}
          </>
        )}

        {draft.kind === "mirror" && (
          <>
            {numberRow(
              s.t(M.axisAngle),
              draft.angleDeg,
              (n) => setDraft({ ...draft, angleDeg: n }),
              "angleDeg",
              { suffix: "°" },
            )}
            {numberRow(
              s.t(M.axisOffset),
              draft.offsetPt,
              (n) => setDraft({ ...draft, offsetPt: n }),
              "offsetPt",
              { length: true },
            )}
          </>
        )}

        <div style={sectionStyle}>{s.t(M.frame)}</div>
        {checkRow(
          s.t(M.clip),
          draft.clip,
          (b) => setDraft({ ...draft, clip: b }),
          "clip",
        )}
        {checkRow(
          s.t(M.keepOnPage),
          draft.fitToArtboard && !draft.clip,
          (b) => setDraft({ ...draft, fitToArtboard: b }),
          "fitToArtboard",
          draft.clip ? s.t(M.keepOnPageClipped) : undefined,
        )}
        {checkRow(
          s.t(M.showClipped),
          showClipped,
          setShowClipped,
          "showClipped",
        )}

        {records.length === 0 ? (
          <div style={mutedStyle}>{s.t(M.empty)}</div>
        ) : (
          records.map((record) => {
            const count = placed[record.id] ?? 0;
            const report = record.id === active ? clip : null;
            return (
              <div key={record.id} data-draw-repeat-row={record.id}>
                <div style={{ ...rowStyle, paddingTop: 8 }}>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={repeatRowLabel(record, count)}
                  >
                    {record.name}
                  </span>
                  <button
                    type="button"
                    style={iconBtn}
                    title={s.t(M.updateHint)}
                    data-draw-repeat-update
                    onClick={() =>
                      void run(() =>
                        applyUpdateRepeat(host, {
                          repeatId: record.id,
                          ...draft,
                        }),
                      )
                    }
                  >
                    {s.t(M.update)}
                  </button>
                  <button
                    type="button"
                    style={iconBtn}
                    title={s.t(M.selectHint)}
                    data-draw-repeat-select
                    onClick={() =>
                      void run(() =>
                        applySelectRepeatInstances(host, {
                          repeatId: record.id,
                        }),
                      )
                    }
                  >
                    {s.t(M.select)}
                  </button>
                </div>
                <div style={mutedStyle}>{repeatRowLabel(record, count)}</div>
                <div style={mutedStyle} data-draw-repeat-count={record.id}>
                  {repeatCountLabel(record, count, report)}
                </div>
                <div style={{ ...rowStyle, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    style={iconBtn}
                    title={s.t(M.expandHint)}
                    data-draw-repeat-expand
                    onClick={() =>
                      void run(() =>
                        applyExpandRepeat(host, { repeatId: record.id }),
                      )
                    }
                  >
                    {s.t(M.expand)}
                  </button>
                  <button
                    type="button"
                    style={iconBtn}
                    title={s.t(M.releaseHint)}
                    data-draw-repeat-release
                    onClick={() =>
                      void run(() =>
                        applyReleaseRepeat(host, { repeatId: record.id }),
                      )
                    }
                  >
                    {s.t(M.release)}
                  </button>
                </div>
              </div>
            );
          })
        )}

        <About attr="data-draw-repeat-note">{s.t(REPEAT_PANEL_NOTE)}</About>
      </div>
    );
  };
  return {
    title: t(M.title),
    component: Component,
    defaultDock: "right",
  };
}

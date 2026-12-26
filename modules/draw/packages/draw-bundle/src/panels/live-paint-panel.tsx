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

// The LIVE PAINT panel — the view over the document-resident RECIPES
// that `commands/live-paint.ts` models, plus the face list that makes
// "select individual faces for styling or deletion" reachable without a
// pointer.
//
// An expert-leaf REACT panel for the Layers / Appearance / Graphic
// Styles / Symbols reason (B-01): a LIST of records with per-row actions
// is above the v1 schema panel's scalar binding ceiling. It reloads on
// BOTH `selection.onDidChange` and `document.onDidChange` and writes
// through the EXACT appliers the commands use — no second write path to
// drift from.
//
// WHAT THE ROWS SAY, and why each word is load-bearing:
//   · the FACE COUNT per row is how many faces carry paint — the blast
//     radius of a Regenerate, which replaces every one of them.
//   · each FACE row shows the engine's own face id, because that id is
//     the thing that may not survive a member edit. Showing it is how a
//     user can tell "the same face" from "the same colour".
//   · the SWATCH select drives the bucket's fill (module state in
//     `handlers/live-paint.ts`) — the tool has nothing else to read.
//
// THE REGION LIST (draw ADR 371): a group the selection names, or one
// with painted regions, lists the regions of its members' arrangement
// (`commands/live-paint-regions.ts`), numbered in the engine's order and
// filtered All / Filled / Empty. A region a gap opens (engine ADR 1395)
// says so above the list, and its row offers Show edge, which marks the
// gap on the canvas and changes neither the selection nor the document.
// Its fill stays until the group is updated (Update this).

import type {
  BundleHost,
  ElementId,
  PanelProps,
  SwatchSummary,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import * as React from "react";

import {
  applyDeleteLivePaintFace,
  applyReleaseLivePaint,
  applySelectLivePaintFaces,
  applyMakeLivePaintGroup,
  livePaintLinks,
  readLivePaintLibrary,
  selectedLivePaintGroup,
  type LivePaintRecipe,
} from "../commands/live-paint";
import {
  livePaintFaceOutline,
  livePaintFillOutline,
  livePaintGapMarks,
  livePaintRegenerateLoss,
} from "../commands/live-paint-preview";
import {
  livePaintOpenedFills,
  livePaintRegionShown,
  readLivePaintRegions,
  LIVE_PAINT_REGION_FILTERS,
  type LivePaintRegion,
  type LivePaintRegionFilter,
  type LivePaintRegionList,
} from "../commands/live-paint-regions";
import type { LivePaintQuestion } from "../commands/live-paint-succession";
import { applyRegenerateLivePaint } from "../commands/live-paint-update";
import { getLivePaintFill, setLivePaintFill } from "../handlers/live-paint";
import { linkIndex } from "../link-index";
import { usePanelReload } from "./use-panel-reload";
import {
  About,
  color,
  FieldSelect,
  font,
  Refusal,
  useActionFeedback,
  useConfirm,
} from "@paged-media/panel-kit";
import { RecipeAutoUpdateToggle } from "./recipe-auto-update-toggle";
import {
  CloseGapButton,
  EdgeStrokeRow,
  GapSizeRow,
  PaintedEdges,
  UpdateQuestions,
} from "./live-paint-sections";
import { PanelIntro } from "./panel-parts";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("draw.livePaintPanel", {
  summary:
    "Fill the areas where the selected paths overlap; after you edit the paths, choose Update this to update the fills.",
  note: "A live paint group remembers its paths and a color for each area, and each filled area is a real shape placed over that region, under the paths that bound it. While Update automatically is on, editing a path updates the group in the same undo step; with it off, nothing is repainted until you choose Update this. An update moves each color to what its area became. If an area was split, or areas of different colors were joined, it asks, and that paint stays as it is until you answer. Hold Shift with the Bucket to paint an edge: its stroke is placed over the path, which keeps its own. Show edge marks where a path stops short; Close gaps up to treats small gaps as closed, and Close gap repairs the path. A group can have at most 1000 paths and 100 000 areas, and one too complex to work out in reasonable time is refused. Undo takes the group's record back with the artwork.",
  rowLabel:
    "{members, plural, one {# member} other {# members}} · {faces, plural, one {# painted face} other {# painted faces}}",
  heading: "Live paint",
  makeHint: "Make a live paint group from the selected paths (up to 1000)",
  selectPathsFirst: "Select two or more overlapping paths first",
  fromSelection: "+ From selection",
  bucketFill: "Bucket fill",
  none: "None",
  empty:
    "No live paint groups yet. Select two or more overlapping paths and choose + From selection.",
  regenerateHint:
    "Rebuild the fills from the paths' current shapes; areas that no longer exist or are open lose their fill",
  regenerate: "Update this",
  selectFacesHint: "Select every filled area of this group",
  selectFaces: "Select faces",
  releaseHint:
    "Stop tracking this group; the paths and the filled areas stay as ordinary artwork",
  release: "Release",
  area: "Region {n}",
  noFill: "No fill",
  selectAreaHint: "Select this region's fill",
  select: "Select",
  deleteAreaHint: "Remove this region's fill",
  delete: "Remove fill",
  title: "Live paint",
  focusHint:
    "Focus or point at a region to outline it on the page; the selection stays as it is.",
  removeQuestion: "Remove the fill of {region}?",
  removeDetails: "Undo puts it back.",
  removeAction: "Remove fill",
  releaseQuestion: "Release {name}?",
  releaseDetails:
    "The paths, fills and edge strokes stay as ordinary artwork. Undo brings the group back.",
  releaseAction: "Release",
  lossQuestion:
    "{count, plural, one {Updating will remove # fill} other {Updating will remove # fills}}.",
  lossDetails:
    "An edited path changed these regions, so they no longer exist: {regions}. Undo restores them.",
  lossAction: "Update anyway",
  lostEdges:
    "{count, plural, one {# painted edge is gone, with its stroke.} other {# painted edges are gone, with their strokes.}}",
  regionFill: "{region} · {fill}",
  lossUndo: "Undo restores them.",
  openedWarn:
    "The edited edge opens region {n}. Updating will remove its {fill} fill.",
  emptyFill: "Empty",
  filterAll: "All {count}",
  filterFilled: "Filled {count}",
  filterEmpty: "Empty {count}",
  filterHint: "List every region, the filled ones or the empty ones",
  showEdge: "Show edge",
  showEdgeHint:
    "Mark on the page where this region's outline is open; the selection and the document stay as they are",
});

const FILTER_LABEL = {
  all: M.filterAll,
  filled: M.filterFilled,
  empty: M.filterEmpty,
} as const;

export const LIVE_PAINT_PANEL_ID = "media.paged.draw.panel.livePaint";

/** What the panel is for, in one sentence (shown at the top). */
export const LIVE_PAINT_SUMMARY = M.summary;

/** The "About" text. Exported so the conformance spec pins the wording. */
export const LIVE_PAINT_NOTE = M.note;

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
const warnStyle: React.CSSProperties = {
  margin: "4px 0",
  padding: "4px 6px",
  borderLeft: `2px solid ${color.primary}`,
  background: color.muted,
  font: `12px ${font.sans}`,
};

/** The one-line summary a group row shows: how many members form the
 *  arrangement basis and how many of its faces carry paint. Pure —
 *  exported so the conformance spec pins the wording without a DOM. */
export function livePaintRowLabel(group: LivePaintRecipe): string {
  const members = group.inputs.length;
  const faces = group.faces.length;
  return t(M.rowLabel, { members, faces });
}

export function makeLivePaintPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [groups, setGroups] = React.useState<LivePaintRecipe[]>([]);
    const [active, setActive] = React.useState<string | null>(null);
    const [swatches, setSwatches] = React.useState<SwatchSummary[]>([]);
    const [fill, setFill] = React.useState<string | null>(getLivePaintFill());
    const [hasSelection, setHasSelection] = React.useState(false);
    const [painted, setPainted] = React.useState<Record<string, string[]>>({});
    const [fillIds, setFillIds] = React.useState<
      Record<string, Record<string, ElementId>>
    >({});
    // The region row with focus (or under the pointer): its fill is
    // outlined on the canvas, the selection untouched.
    const [focused, setFocused] = React.useState<{
      group: string;
      face: string;
    } | null>(null);
    // Each group's regions (a group the selection names, or one with
    // painted regions), the filter each shows, and the region whose gap
    // Show edge marks.
    const [regions, setRegions] = React.useState<
      Record<string, LivePaintRegionList>
    >({});
    const [filters, setFilters] = React.useState<
      Record<string, LivePaintRegionFilter>
    >({});
    const [shownGap, setShownGap] = React.useState<{
      group: string;
      face: string;
    } | null>(null);

    // What an update has to ask about a group, once Update was chosen.
    const [asking, setAsking] = React.useState<{
      group: string;
      questions: LivePaintQuestion[];
    } | null>(null);

    // WHAT A RELOAD COSTS (`test/panels/live-paint-panel.dom.test.tsx`, and
    // it may only go down): the recipe part once, and — once per document
    // REVISION, not per reload — the links (out of the walk every panel
    // shares) and the swatch collection. A selection change cannot have
    // changed either, and reads neither.
    const reload = usePanelReload(
      host,
      "live-paint",
      async ({ live, selection }) => {
        const library = await readLivePaintLibrary(host);
        if (!live()) return;
        const group = await selectedLivePaintGroup(host, library);
        if (!live()) return;
        const swatches = await linkIndex(host)
          .cached("collection:swatches", async () =>
            (await host.document.collection<SwatchSummary>("swatches")).slice(),
          )
          .catch(() => [] as SwatchSummary[]);
        if (!live()) return;
        const links = await livePaintLinks(host);
        if (!live()) return;
        const tally: Record<string, string[]> = {};
        const elements: Record<string, Record<string, ElementId>> = {};
        for (const f of links.fills) {
          // Not `??=`: the React Compiler does not lower it (ADR 229).
          const faces = tally[f.ref.group] ?? [];
          tally[f.ref.group] = faces;
          faces.push(f.ref.face);
          const byFace = elements[f.ref.group] ?? {};
          elements[f.ref.group] = byFace;
          byFace[f.ref.face] = f.id;
        }
        // The arrangement once per document revision per group, and only
        // for a group that has something to list: one the selection names
        // or one with something painted or bridged.
        const lists: Record<string, LivePaintRegionList> = {};
        for (const g of library.groups) {
          const listed = g.faces.length || g.edges?.length || g.gapSize;
          if (g.id !== group?.id && !listed) continue;
          const list = await readLivePaintRegions(host, g);
          if (!live()) return;
          if (list) lists[g.id] = list;
        }
        setGroups(library.groups);
        setRegions(lists);
        setHasSelection(selection.length > 0);
        setActive(group?.id ?? null);
        setSwatches(swatches);
        setPainted(tally);
        setFillIds(elements);
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");
    const confirm = useConfirm();

    const focusedFill = focused
      ? (fillIds[focused.group]?.[focused.face] ?? null)
      : null;
    React.useEffect(() => {
      if (!focusedFill) return;
      const layer = host.overlay.layer();
      let live = true;
      void livePaintFillOutline(host, focusedFill).then((shapes) => {
        if (live) layer.set(shapes);
      });
      return () => {
        live = false;
        layer.dispose();
      };
    }, [focusedFill]);

    // A focused region with no fill on the page is outlined from the
    // arrangement instead. Shapes travel as JSON so the effect runs when
    // they change, not on every render.
    const regionOf = (
      at: { group: string; face: string } | null,
    ): LivePaintRegion | undefined =>
      at
        ? regions[at.group]?.regions.find((r) => r.face === at.face)
        : undefined;
    const pageOf = (at: { group: string } | null): string | undefined =>
      at ? regions[at.group]?.pageId : undefined;
    const focusedRegion = regionOf(focused);
    const focusedPage = pageOf(focused);
    const faceOutline =
      !focusedFill && focusedRegion?.outline && focusedPage
        ? JSON.stringify(
            livePaintFaceOutline(focusedRegion.outline, focusedPage),
          )
        : null;
    React.useEffect(() => {
      if (!faceOutline) return;
      const layer = host.overlay.layer();
      layer.set(JSON.parse(faceOutline) as ToolPreviewShape[]);
      return () => layer.dispose();
    }, [faceOutline]);

    // Show edge: the gap of the chosen region, on its own layer, until
    // it is chosen again or the region is no longer open.
    const shownRegion = regionOf(shownGap);
    const shownPage = pageOf(shownGap);
    const gapMarks =
      shownRegion && shownPage && shownRegion.gaps.length > 0
        ? JSON.stringify(
            shownRegion.gaps.flatMap((g) => livePaintGapMarks(g, shownPage)),
          )
        : null;
    React.useEffect(() => {
      if (!gapMarks) return;
      const layer = host.overlay.layer();
      layer.set(JSON.parse(gapMarks) as ToolPreviewShape[]);
      return () => layer.dispose();
    }, [gapMarks]);

    const fillName = (fill: string | null): string =>
      fill === null
        ? s.t(M.noFill)
        : (swatches.find((sw) => sw.selfId === fill)?.name ?? fill);
    // "Region n": the region list's number when the group has one, else
    // the painted face's place in the record.
    const regionNumber = (group: LivePaintRecipe, face: string): number =>
      regions[group.id]?.regions.find((r) => r.face === face)?.n ??
      group.faces.findIndex((f) => f.face === face) + 1;
    const regionName = (group: LivePaintRecipe, face: string): string =>
      s.t(M.area, { n: regionNumber(group, face) });
    // The rows a group shows: its regions under its filter (painted ones
    // by default), or, without a region list, its painted faces.
    const filterOf = (group: LivePaintRecipe): LivePaintRegionFilter =>
      filters[group.id] ?? "filled";
    const rowsOf = (group: LivePaintRecipe): LivePaintRegion[] => {
      const list = regions[group.id];
      if (list) {
        return list.regions.filter((r) =>
          livePaintRegionShown(r, filterOf(group)),
        );
      }
      return group.faces.map((record, i) => ({
        face: record.face,
        n: i + 1,
        record,
        present: true,
        gaps: [],
        outline: null,
      }));
    };

    // Update this, after saying what it costs: the regions an edit closed,
    // merged or opened lose their fills, and the count is read before
    // anything is written.
    const askRegenerate = async (group: LivePaintRecipe, from: HTMLElement) => {
      const loss = await livePaintRegenerateLoss(host, group);
      const regenerate = () =>
        void run(() => applyRegenerateLivePaint(host, { groupId: group.id }));
      if (loss && loss.questions.length > 0) {
        setAsking({ group: group.id, questions: loss.questions });
        return;
      }
      const count = loss ? loss.lost.length + loss.edges.length : 0;
      if (!loss || count === 0) {
        regenerate();
        return;
      }
      const opened = new Set(loss.opened.map((f) => f.face));
      const retired = loss.lost.filter((f) => !opened.has(f.face));
      const details = loss.opened.map((f) =>
        s.t(M.openedWarn, {
          n: regionNumber(group, f.face),
          fill: fillName(f.fill),
        }),
      );
      if (loss.edges.length > 0 && loss.lost.length > 0)
        details.push(s.t(M.lostEdges, { count: loss.edges.length }));
      details.push(
        retired.length > 0
          ? s.t(M.lossDetails, {
              regions: retired
                .map((f) =>
                  s.t(M.regionFill, {
                    region: regionName(group, f.face),
                    fill: fillName(f.fill),
                  }),
                )
                .join(", "),
            })
          : s.t(M.lossUndo),
      );
      confirm.confirm(
        `regenerate:${group.id}`,
        regenerate,
        {
          question:
            loss.lost.length > 0
              ? s.t(M.lossQuestion, { count: loss.lost.length })
              : s.t(M.lostEdges, { count: loss.edges.length }),
          details: details.join(" "),
          action: s.t(M.lossAction),
        },
        from,
      );
    };

    return (
      <div
        style={{ padding: 12 }}
        data-draw-live-paint-panel={groups.length}
        data-draw-live-paint-active={active ?? ""}
      >
        <PanelIntro
          summary={s.t(LIVE_PAINT_SUMMARY)}
          attr="data-draw-live-paint-intro"
        />
        <RecipeAutoUpdateToggle host={host} panel="live-paint" />
        <div style={{ ...rowStyle, justifyContent: "space-between" }}>
          <span style={{ ...sectionStyle, paddingTop: 0 }}>
            {s.t(M.heading)} ({groups.length})
          </span>
          <button
            type="button"
            style={iconBtn}
            title={hasSelection ? s.t(M.makeHint) : s.t(M.selectPathsFirst)}
            data-draw-live-paint-make
            disabled={!hasSelection}
            onClick={() => void run(() => applyMakeLivePaintGroup(host))}
          >
            {s.t(M.fromSelection)}
          </button>
        </div>

        <Refusal text={refusal} />

        <div style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.bucketFill)}</span>
          <FieldSelect
            style={{ font: `12px ${font.sans}` }}
            data-draw-live-paint-fill
            value={fill ?? ""}
            onChange={(e) => {
              const next = e.target.value.length > 0 ? e.target.value : null;
              setFill(next);
              setLivePaintFill(next);
            }}
          >
            <option value="">{s.t(M.none)}</option>
            {swatches.map((s) => (
              <option key={s.selfId} value={s.selfId}>
                {s.name}
              </option>
            ))}
          </FieldSelect>
        </div>

        <EdgeStrokeRow host={host} swatches={swatches} />

        {groups.length === 0 ? (
          <div style={mutedStyle}>{s.t(M.empty)}</div>
        ) : (
          groups.map((group) => (
            <div key={group.id} data-draw-live-paint-row={group.id}>
              <div style={{ ...rowStyle, paddingTop: 8 }}>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={livePaintRowLabel(group)}
                >
                  {group.name}
                </span>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.regenerateHint)}
                  data-draw-live-paint-regenerate
                  onClick={(e) => void askRegenerate(group, e.currentTarget)}
                >
                  {s.t(M.regenerate)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.selectFacesHint)}
                  data-draw-live-paint-select
                  onClick={() =>
                    void run(() =>
                      applySelectLivePaintFaces(host, { groupId: group.id }),
                    )
                  }
                >
                  {s.t(M.selectFaces)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.releaseHint)}
                  data-draw-live-paint-release
                  onClick={(e) =>
                    confirm.confirm(
                      `release:${group.id}`,
                      () =>
                        void run(() =>
                          applyReleaseLivePaint(host, { groupId: group.id }),
                        ),
                      {
                        question: s.t(M.releaseQuestion, { name: group.name }),
                        details: s.t(M.releaseDetails),
                        action: s.t(M.releaseAction),
                      },
                      e.currentTarget,
                    )
                  }
                >
                  {s.t(M.release)}
                </button>
              </div>
              <div style={mutedStyle}>{livePaintRowLabel(group)}</div>
              {confirm.dialogFor(`regenerate:${group.id}`)}
              {confirm.dialogFor(`release:${group.id}`)}
              {asking?.group === group.id ? (
                <UpdateQuestions
                  host={host}
                  groupId={group.id}
                  questions={asking.questions}
                  swatchName={fillName}
                  run={run}
                  onDone={() => setAsking(null)}
                />
              ) : null}
              <GapSizeRow
                host={host}
                group={group}
                list={regions[group.id]}
                run={run}
              />
              <PaintedEdges
                host={host}
                group={group}
                list={regions[group.id]}
                swatchName={fillName}
                run={run}
              />
              {regions[group.id] ? (
                <div
                  style={rowStyle}
                  title={s.t(M.filterHint)}
                  data-draw-live-paint-filters={group.id}
                >
                  {LIVE_PAINT_REGION_FILTERS.map((f, i) => (
                    <React.Fragment key={f}>
                      {i > 0 ? <span style={mutedStyle}> · </span> : null}
                      <button
                        type="button"
                        style={{
                          ...iconBtn,
                          padding: 0,
                          fontWeight: filterOf(group) === f ? 600 : 400,
                        }}
                        aria-pressed={filterOf(group) === f}
                        data-draw-live-paint-filter={f}
                        onClick={() =>
                          setFilters({ ...filters, [group.id]: f })
                        }
                      >
                        {s.t(FILTER_LABEL[f], {
                          count: regions[group.id]!.counts[f],
                        })}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              ) : null}
              {(regions[group.id]
                ? livePaintOpenedFills(regions[group.id]!)
                : []
              ).map((region) => (
                <div
                  key={region.face}
                  role="status"
                  style={warnStyle}
                  data-draw-live-paint-opened={region.face}
                >
                  {s.t(M.openedWarn, {
                    n: region.n,
                    fill: fillName(region.record?.fill ?? null),
                  })}
                </div>
              ))}
              {rowsOf(group).length > 0 ? (
                <div style={mutedStyle} data-draw-live-paint-focus-hint>
                  {s.t(M.focusHint)}
                </div>
              ) : null}
              {rowsOf(group).map((region) => {
                const record = region.record;
                const materialised = (painted[group.id] ?? []).includes(
                  region.face,
                );
                const label = s.t(M.area, { n: region.n });
                const fillText = record
                  ? fillName(record.fill)
                  : s.t(M.emptyFill);
                const open = region.gaps.length > 0;
                const showing =
                  shownGap?.group === group.id && shownGap.face === region.face;
                return (
                  <div
                    key={region.face}
                    style={rowStyle}
                    tabIndex={0}
                    aria-label={s.t(M.regionFill, {
                      region: label,
                      fill: fillText,
                    })}
                    data-draw-live-paint-face={region.face}
                    data-draw-live-paint-face-materialised={
                      materialised ? "true" : "false"
                    }
                    data-draw-live-paint-face-filled={record ? "true" : "false"}
                    data-draw-live-paint-face-open={open ? "true" : undefined}
                    data-draw-live-paint-face-focused={
                      focused?.group === group.id &&
                      focused.face === region.face
                        ? "true"
                        : undefined
                    }
                    onFocus={() =>
                      setFocused({ group: group.id, face: region.face })
                    }
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node))
                        setFocused(null);
                    }}
                    onPointerEnter={() =>
                      setFocused({ group: group.id, face: region.face })
                    }
                    onPointerLeave={(e) => {
                      if (!e.currentTarget.contains(document.activeElement))
                        setFocused(null);
                    }}
                  >
                    <span style={{ flex: 1 }} title={region.face}>
                      {label}
                    </span>
                    <span style={mutedStyle}>{fillText}</span>
                    {open ? (
                      <button
                        type="button"
                        style={iconBtn}
                        title={s.t(M.showEdgeHint)}
                        aria-pressed={showing}
                        data-draw-live-paint-show-edge
                        onClick={() =>
                          setShownGap(
                            showing
                              ? null
                              : { group: group.id, face: region.face },
                          )
                        }
                      >
                        {s.t(M.showEdge)}
                      </button>
                    ) : null}
                    {open ? (
                      <CloseGapButton
                        host={host}
                        groupId={group.id}
                        gaps={region.gaps.map((g) => g.id)}
                        run={run}
                      />
                    ) : null}
                    {record ? (
                      <>
                        <button
                          type="button"
                          style={iconBtn}
                          title={s.t(M.selectAreaHint)}
                          data-draw-live-paint-face-select
                          onClick={() =>
                            void run(() =>
                              applySelectLivePaintFaces(host, {
                                groupId: group.id,
                                face: region.face,
                              }),
                            )
                          }
                        >
                          {s.t(M.select)}
                        </button>
                        <button
                          type="button"
                          style={iconBtn}
                          title={s.t(M.deleteAreaHint)}
                          data-draw-live-paint-face-delete
                          aria-label={`${s.t(M.delete)} · ${label}`}
                          onClick={(e) =>
                            confirm.confirm(
                              `remove:${group.id}:${region.face}`,
                              () =>
                                void run(() =>
                                  applyDeleteLivePaintFace(host, {
                                    groupId: group.id,
                                    face: region.face,
                                  }),
                                ),
                              {
                                question: s.t(M.removeQuestion, {
                                  region: label,
                                }),
                                details: s.t(M.removeDetails),
                                action: s.t(M.removeAction),
                              },
                              e.currentTarget,
                            )
                          }
                        >
                          {s.t(M.delete)}
                        </button>
                        {confirm.dialogFor(`remove:${group.id}:${region.face}`)}
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))
        )}

        <About attr="data-draw-live-paint-note">{s.t(LIVE_PAINT_NOTE)}</About>
      </div>
    );
  };
  return {
    title: t(M.title),
    component: Component,
    defaultDock: "right",
  };
}

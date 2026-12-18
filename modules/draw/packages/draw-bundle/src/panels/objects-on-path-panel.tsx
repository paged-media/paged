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

// The OBJECTS ON PATH panel — §16.3's distribution form. It exists as a
// panel for the B-01 reason the other expert-leaf panels do (a record
// list with per-row actions plus enums and numerics is above the schema
// panel's scalar binding ceiling), and it carries one thing the form
// itself cannot: `OBJECTS_ON_PATH_NOTE`, which states that this row
// MOVES your objects rather than copying them — the opposite of every
// other arranging feature in this bundle — and what the page rect costs
// if you switch the artboard fit off. Its wording is pinned by a
// conformance test.
//
// Direct Layout 24.08: the path is named, not implied. The line under the
// heading says which selected object is the path and why ("last
// selected"); Change path picks another one of the selection in place, so
// a selection made in the wrong order is corrected without starting over;
// and before anything moves, the path is outlined on the page with each
// destination numbered (`objects-on-path-preview.ts`). The make button
// says what it does: "Move 4 objects onto path".

import type {
  BundleHost,
  ElementId,
  PanelProps,
} from "@paged-media/plugin-api";
import * as React from "react";

import {
  applyExpandObjectsOnPath,
  applyMakeObjectsOnPath,
  applyReleaseObjectsOnPath,
  applySelectObjectsOnPath,
  applyUpdateObjectsOnPath,
  objectsOnPathLinks,
  readObjectsOnPathLibrary,
  resolveObjectsOnPath,
  OBJECTS_ON_PATH_DEFAULTS,
  ON_PATH_DISTRIBUTIONS,
  ON_PATH_PIVOTS,
  type ObjectsOnPathParams,
  type ObjectsOnPathRecord,
  type OnPathDistribute,
  type OnPathPivot,
} from "../commands/objects-on-path";
import {
  objectsOnPathPreview,
  type OnPathPreview,
} from "../commands/objects-on-path-preview";
import { linkIndex } from "../link-index";
import { useFollowedDraft, usePanelReload } from "./use-panel-reload";
import {
  Checkbox,
  FieldSelect,
  About,
  ChoiceGroup,
  ChoiceRow,
  color,
  font,
  Refusal,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { RecipeAutoUpdateToggle } from "./recipe-auto-update-toggle";
import {
  elementKindLabel,
  NumberRow,
  PanelIntro,
  tokenLabel,
} from "./panel-parts";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("draw.objectsOnPathPanel", {
  summary:
    "Move the selected objects onto a path, spaced evenly or at a set distance; the path is the object you select last, or the one you choose with Change path.",
  note: "This moves the objects you selected; it does not copy them (for copies, use a repeat). Text frames work too. The path is the object you selected last unless you choose another with Change path; the numbers on the page show where each object will go before it moves. Release puts every object back exactly where it was. While Update automatically is on, editing the path or one of the objects places them again in the same undo step; with it off, they move only when you choose Update. Objects are kept on the page: an object moved far off the page could not be measured to place it again. Making, updating, expanding and releasing are one undo step each; the saved settings are kept outside undo.",
  selectObjectsThenPath: "Select the objects, then the path last",
  selectAtLeastOne: "Select at least one object and then the path",
  lastIsPath: "The last object you select is used as the path.",
  pathLast: "{name} · Path · last selected",
  pathChosen: "{name} · Path · chosen",
  willMove:
    "{count, plural, one {# object} other {# objects}} will move onto it.",
  destinations:
    "{count, plural, one {Position 1 shows where the object will move.} other {Positions 1–# show where the objects will move.}} Release restores their starting positions.",
  changePath: "Change path",
  changePathHint: "Choose which selected object is the path",
  pathChoices: "Selected objects",
  usePath: "Use as path",
  rowEven: "{count} even",
  rowEvery: "every {distance} pt",
  rowAligned: " · aligned",
  rowPivot: " · pivot {pivot}",
  rowOffset: " · offset {offset} pt",
  rowReversed: " · reversed",
  rowOnPath: "({count, plural, one {# object} other {# objects}} on the path)",
  heading: "Objects on path",
  makeHint: "Move the selected objects onto the path named above",
  onPath: "Move {count, plural, one {# object} other {# objects}} onto path",
  distribute: "Distribute",
  by: "By",
  count: "Count (evenly)",
  spacing: "Spacing",
  countNote:
    "One position per selected object; nothing is copied. For more copies, use a repeat.",
  spacingPt: "Spacing",
  moveAlong: "Move along path",
  placement: "Placement",
  alignToPath: "Align to the path",
  pivot: "Pivot",
  reverseOrder: "Reverse the order",
  keepOnPage: "Keep objects on the page",
  empty:
    "Nothing on a path yet. Select some objects, then the path, and choose Move onto path.",
  updateHint: "Place the objects again with the settings above",
  update: "Update",
  selectHint: "Select the objects on this path",
  select: "Select",
  expandHint: "Stop tracking and leave the objects on the path",
  expand: "Expand",
  releaseHint: "Put every object back exactly where it was",
  release: "Release",
  title: "Objects on path",
});

export const OBJECTS_ON_PATH_PANEL_ID = "media.paged.draw.panel.objectsOnPath";

/** What the panel is for, in one sentence (shown at the top). */
export const OBJECTS_ON_PATH_SUMMARY = M.summary;

/** The "About" text. Pinned by a test. */
export const OBJECTS_ON_PATH_PANEL_NOTE = M.note;

/** Why "+ On path" is unavailable, or null when it is available. */
export function onPathMakeBlocker(selected: number): string | null {
  if (selected >= 2) return null;
  return selected === 0 ? t(M.selectObjectsThenPath) : t(M.selectAtLeastOne);
}

/** The line that names which selected object is the path: its name (its
 *  kind when it has none) and why it is the path. */
export function onPathTargetLine(
  path: ElementId | null,
  selected: number,
  options: { name?: string | null; chosen?: boolean } = {},
): string {
  if (path === null || selected < 2) {
    return t(M.lastIsPath);
  }
  const name = options.name || elementKindLabel(path);
  return `${t(options.chosen ? M.pathChosen : M.pathLast, { name })}. ${t(
    M.willMove,
    { count: selected - 1 },
  )}`;
}

/** The overlay of a preview: the path's run and a number per destination. */
function previewShapes(
  host: BundleHost,
  preview: OnPathPreview | null,
): () => void {
  if (!preview) return () => {};
  const layer = host.overlay.layer();
  layer.set([
    {
      pageId: preview.pageId,
      points: preview.path,
      close: preview.closed,
    },
    ...preview.destinations.map((d) => ({
      kind: "text" as const,
      pageId: preview.pageId,
      x: d.point[0],
      y: d.point[1],
      text: String(d.n),
      anchor: "middle" as const,
      background: true,
    })),
  ]);
  return () => layer.dispose();
}

/** The name of every id in `ids` that has one (its `itemName`): one
 *  property read per element per document revision. */
async function labelsOf(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const props = await linkIndex(host)
      .propertiesOf(id)
      .catch(() => null);
    const entry = props?.entries.find((e) => e.path === "itemName");
    const value = entry?.value;
    if (
      value?.type === "text" &&
      typeof value.value === "string" &&
      value.value
    )
      out[String(id.id)] = value.value;
  }
  return out;
}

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

/** The one-line summary a row shows. Pure — exported so the conformance
 *  spec pins the wording without a DOM. */
export function objectsOnPathRowLabel(
  record: ObjectsOnPathRecord,
  placed: number,
): string {
  const p = record.params;
  const how =
    p.distribute === "count"
      ? t(M.rowEven, { count: record.objects.length })
      : t(M.rowEvery, { distance: p.spacingPt });
  return (
    `${how}${p.alignToPath ? t(M.rowAligned) : ""}${t(M.rowPivot, { pivot: tokenLabel(p.pivot).toLowerCase() })}` +
    `${p.startOffsetPt !== 0 ? t(M.rowOffset, { offset: p.startOffsetPt }) : ""}` +
    `${p.reverseOrder ? t(M.rowReversed) : ""} ` +
    t(M.rowOnPath, { count: placed })
  );
}

export function makeObjectsOnPathPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [records, setRecords] = React.useState<ObjectsOnPathRecord[]>([]);
    const [active, setActive] = React.useState<string | null>(null);
    const [placed, setPlaced] = React.useState<Record<string, number>>({});
    const [selection, setSelection] = React.useState<readonly ElementId[]>([]);
    const [labels, setLabels] = React.useState<Record<string, string>>({});
    // Change path: the selected object the user chose (null: the last one).
    const [chosenPath, setChosenPath] = React.useState<ElementId | null>(null);
    const [choosing, setChoosing] = React.useState(false);
    const [preview, setPreview] = React.useState<OnPathPreview | null>(null);
    const [draft, setDraft, followDraft] =
      useFollowedDraft<ObjectsOnPathParams>(OBJECTS_ON_PATH_DEFAULTS);

    // WHAT A RELOAD COSTS (`test/panels/objects-on-path-panel.dom.test.tsx`,
    // and it may only go down): the recipe part once, and the document's
    // links once per document REVISION — one unfiltered
    // `objectsOnPathLinks`, tallied for every record at once. It used to
    // walk the whole document once per RECORD, on every event.
    const reload = usePanelReload(
      host,
      "objects-on-path",
      async ({ live, selection }) => {
        const library = await readObjectsOnPathLibrary(host);
        if (!live()) return;
        const id = await resolveObjectsOnPath(host, undefined, library);
        if (!live()) return;
        const links = await objectsOnPathLinks(host);
        if (!live()) return;
        const tally: Record<string, number> = {};
        for (const object of links.objects) {
          tally[object.ref.onPath] = (tally[object.ref.onPath] ?? 0) + 1;
        }
        const names =
          selection.length >= 2 ? await labelsOf(host, selection) : {};
        if (!live()) return;
        setRecords(library.associations);
        setSelection(selection);
        setLabels(names);
        setActive(id);
        setPlaced(tally);
        const saved = library.associations.find((r) => r.id === id);
        if (saved) followDraft(saved.id, saved.params);
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    const selected = selection.length;
    // The path: the chosen one while it is still selected, else the last.
    const pathId =
      chosenPath &&
      selection.some((id) => String(id.id) === String(chosenPath.id))
        ? chosenPath
        : (selection[selection.length - 1] ?? null);
    const chosen = pathId !== null && pathId === chosenPath;
    const pathKey = pathId ? String(pathId.id) : "";

    // The preview of where the objects go: the path outlined, each
    // destination numbered. Read again when the selection (every reload:
    // a document change moves the path), the path or the options change;
    // nothing is written.
    React.useEffect(() => {
      if (selected < 2 || pathId === null) {
        setPreview(null);
        return;
      }
      let live = true;
      void objectsOnPathPreview(host, pathId, selection, draft)
        .catch(() => null)
        .then((next) => {
          if (live) setPreview(next);
        });
      return () => {
        live = false;
      };
    }, [selected, selection, pathId, draft]);
    React.useEffect(() => previewShapes(host, preview), [preview]);

    const numberRow = (
      label: string,
      value: number,
      onCommit: (n: number) => void,
      attr: string,
    ) => (
      <NumberRow
        host={host}
        label={label}
        value={value}
        onCommit={onCommit}
        attr={["data-draw-onpath-field", attr]}
        length
      />
    );

    const checkRow = (
      label: string,
      value: boolean,
      onChange: (b: boolean) => void,
      attr: string,
    ) => (
      <div style={{ padding: "2px 0" }}>
        <Checkbox
          label={label}
          checked={value}
          onChange={onChange}
          inputProps={{ "data-draw-onpath-toggle": attr } as object}
        />
      </div>
    );

    return (
      <div
        style={{ padding: 12 }}
        data-draw-onpath-panel={records.length}
        data-draw-onpath-active={active ?? ""}
      >
        <PanelIntro
          summary={s.t(OBJECTS_ON_PATH_SUMMARY)}
          attr="data-draw-onpath-intro"
        />
        <RecipeAutoUpdateToggle host={host} panel="onpath" />
        <div style={{ ...rowStyle, justifyContent: "space-between" }}>
          <span style={{ ...sectionStyle, paddingTop: 0 }}>
            {s.t(M.heading)} ({records.length})
          </span>
          <button
            type="button"
            style={iconBtn}
            title={onPathMakeBlocker(selected) ?? s.t(M.makeHint)}
            data-draw-onpath-make
            disabled={onPathMakeBlocker(selected) !== null}
            onClick={() =>
              void run(() =>
                applyMakeObjectsOnPath(host, {
                  ...draft,
                  ...(pathId ? { pathId } : {}),
                }),
              )
            }
          >
            {s.t(M.onPath, { count: Math.max(selected - 1, 0) })}
          </button>
        </div>

        <div style={rowStyle}>
          <span
            style={{ ...mutedStyle, flex: 1 }}
            data-draw-onpath-target
            data-draw-onpath-path={pathKey}
          >
            {onPathTargetLine(pathId, selected, {
              name: labels[pathKey],
              chosen,
            })}
          </span>
          <button
            type="button"
            style={iconBtn}
            title={s.t(M.changePathHint)}
            aria-expanded={choosing}
            data-draw-onpath-change-path
            disabled={selected < 2}
            onClick={() => setChoosing(!choosing)}
          >
            {s.t(M.changePath)}
          </button>
        </div>
        {choosing && selected >= 2 && (
          <ChoiceGroup label={s.t(M.pathChoices)} data-draw-onpath-path-choices>
            {selection.map((id) => {
              const key = String(id.id);
              return (
                <ChoiceRow
                  key={key}
                  style={rowStyle}
                  checked={key === pathKey}
                  data-draw-onpath-path-choice={key}
                  title={s.t(M.usePath)}
                  onChoose={() => {
                    setChosenPath(id);
                    setChoosing(false);
                  }}
                >
                  {labels[key] || elementKindLabel(id)}
                </ChoiceRow>
              );
            })}
          </ChoiceGroup>
        )}
        {preview && preview.destinations.length > 0 && (
          <div style={mutedStyle} data-draw-onpath-destinations>
            {s.t(M.destinations, { count: preview.destinations.length })}
          </div>
        )}

        <Refusal text={refusal} />

        <div style={sectionStyle}>{s.t(M.distribute)}</div>
        <div style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.by)}</span>
          <FieldSelect
            aria-label={s.t(M.by)}
            style={{ font: `12px ${font.sans}` }}
            data-draw-onpath-distribute
            value={draft.distribute}
            onChange={(e) =>
              setDraft({
                ...draft,
                distribute: e.target.value as OnPathDistribute,
              })
            }
          >
            {ON_PATH_DISTRIBUTIONS.map((d) => (
              <option key={d} value={d}>
                {d === "count" ? s.t(M.count) : s.t(M.spacing)}
              </option>
            ))}
          </FieldSelect>
        </div>
        {draft.distribute === "count" ? (
          <div style={mutedStyle}>{s.t(M.countNote)}</div>
        ) : (
          numberRow(
            s.t(M.spacingPt),
            draft.spacingPt,
            (n) => setDraft({ ...draft, spacingPt: n }),
            "spacingPt",
          )
        )}
        {numberRow(
          s.t(M.moveAlong),
          draft.startOffsetPt,
          (n) => setDraft({ ...draft, startOffsetPt: n }),
          "startOffsetPt",
        )}

        <div style={sectionStyle}>{s.t(M.placement)}</div>
        {checkRow(
          s.t(M.alignToPath),
          draft.alignToPath,
          (b) => setDraft({ ...draft, alignToPath: b }),
          "alignToPath",
        )}
        <div style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.pivot)}</span>
          <FieldSelect
            aria-label={s.t(M.pivot)}
            style={{ font: `12px ${font.sans}` }}
            data-draw-onpath-pivot
            value={draft.pivot}
            onChange={(e) =>
              setDraft({ ...draft, pivot: e.target.value as OnPathPivot })
            }
          >
            {ON_PATH_PIVOTS.map((k) => (
              <option key={k} value={k}>
                {tokenLabel(k)}
              </option>
            ))}
          </FieldSelect>
        </div>
        {checkRow(
          s.t(M.reverseOrder),
          draft.reverseOrder,
          (b) => setDraft({ ...draft, reverseOrder: b }),
          "reverseOrder",
        )}
        {checkRow(
          s.t(M.keepOnPage),
          draft.fitToArtboard,
          (b) => setDraft({ ...draft, fitToArtboard: b }),
          "fitToArtboard",
        )}

        {records.length === 0 ? (
          <div style={mutedStyle}>{s.t(M.empty)}</div>
        ) : (
          records.map((record) => (
            <div key={record.id} data-draw-onpath-row={record.id}>
              <div style={{ ...rowStyle, paddingTop: 8 }}>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={objectsOnPathRowLabel(record, placed[record.id] ?? 0)}
                >
                  {record.name}
                </span>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.updateHint)}
                  data-draw-onpath-update
                  onClick={() =>
                    void run(() =>
                      applyUpdateObjectsOnPath(host, {
                        onPathId: record.id,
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
                  data-draw-onpath-select
                  onClick={() =>
                    void run(() =>
                      applySelectObjectsOnPath(host, { onPathId: record.id }),
                    )
                  }
                >
                  {s.t(M.select)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.expandHint)}
                  data-draw-onpath-expand
                  onClick={() =>
                    void run(() =>
                      applyExpandObjectsOnPath(host, { onPathId: record.id }),
                    )
                  }
                >
                  {s.t(M.expand)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.releaseHint)}
                  data-draw-onpath-release
                  onClick={() =>
                    void run(() =>
                      applyReleaseObjectsOnPath(host, { onPathId: record.id }),
                    )
                  }
                >
                  {s.t(M.release)}
                </button>
              </div>
              <div style={mutedStyle}>
                {objectsOnPathRowLabel(record, placed[record.id] ?? 0)}
              </div>
            </div>
          ))
        )}

        <About attr="data-draw-onpath-note">
          {s.t(OBJECTS_ON_PATH_PANEL_NOTE)}
        </About>
      </div>
    );
  };
  return {
    title: t(M.title),
    component: Component,
    defaultDock: "right",
  };
}

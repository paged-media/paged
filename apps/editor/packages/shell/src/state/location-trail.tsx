/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The location trail's editor side (Direct Layout plan §3, "Location
// trail"; the brief's 07.10; editor ADR 1211, amendment of 2026-12-17).
// The navigation history (navigation-history.ts) keeps places; this
// controller tells it what a place IS when a navigation leaves it, and
// takes the user back to one:
//
// · A location is the camera's place in a document: its page (the one rule
//   of current-page.ts), the pages it showed, how it was zoomed (a fit or a
//   manual zoom), the document point at the viewport's centre, the entered
//   group, the selection (page items and a table cell), the query that led
//   there, and the selection in words.
// · The selection that a navigation makes for where it goes belongs to
//   where it goes: a reveal selects its target and then fits it (Issues,
//   Preflight, Find), so the place it leaves is the selection the user had
//   before that. A reveal says so itself (`revealing`), however long it
//   takes; for one that does not (a plugin's), a change within
//   REVEAL_WINDOW_MS counts, when the camera has not moved since.
// · Going back restores the camera and the recorded selection. Selecting is
//   not an undo step (ADR 1201 D-15): nothing here mutates the document,
//   and nothing opens a panel.
// · A place whose page is gone goes to the nearest surviving page, and one
//   whose objects are gone keeps the view and selects what survives; a
//   notice says what changed.
//
// One controller per editor, mounted with the shell's services; the canvas
// app hands it its camera tween (`bindLocationCamera`) so a return animates
// as every navigation does.

import { defineMessages, t } from "@paged-media/strings";
import { useEffect, useLayoutEffect, useRef } from "react";

import type { Camera, ElementId } from "@paged-media/client";

import { HOVER, ZOOM } from "../chrome/messages";
import { layoutPageRects } from "../cockpit/canvas-frame/page-layout";
import { useCamera } from "./camera-context";
import { useOptionalCanvasClient } from "./canvas-client-context";
import { currentPageIndex, viewportCentreInDocument } from "./current-page";
import { useOptionalContentSelection } from "./content-selection-context";
import { useOptionalDocument } from "./document-context";
import {
  documentScoped,
  scoped,
  useEditorScope,
  type EditorScope,
} from "./editor-scope";
import type {
  Arrival,
  Location,
  LocationCell,
  LocationSelection,
  LocationText,
  NavigationEntry,
} from "./navigation-history";
import { operationFeedbackOf } from "./operation-feedback";
import { useSelection } from "./selection-context";
import {
  tableCellElementId,
  useOptionalTableSelection,
} from "./table-selection-context";

export const LOCATIONS = defineMessages("shell.locations", {
  page: "p. {page}",
  pages: "pp. {first}–{last}",
  cell: "Row {row}, Column {col}",
  objects: "{count, plural, one {# object} other {# objects}}",
  fitPage: "Fit page",
  fitSpread: "Fit spread",
  fitSelection: "Fit selection",
  zoom: "{percent}%",
  returnAction: "go back to a location",
  pageRemoved: "Page {page} no longer exists. Showing page {nearest}.",
  objectsRemoved:
    "What was selected there no longer exists. The view is restored.",
});

/** How soon after a selection change a navigation counts it as its own
 *  (a reveal selects, then fits) when the reveal did not say it is one
 *  (`revealing`), in ms. */
export const REVEAL_WINDOW_MS = 400;

const EMPTY_SELECTION: LocationSelection = { elements: [], cell: null };

// ── words ──────────────────────────────────────────────────────────────

/** The type of a page item, in words. */
export function kindNoun(kind: string): string {
  switch (kind) {
    case "rectangle":
      return t(HOVER.rectangle);
    case "oval":
      return t(HOVER.oval);
    case "polygon":
      return t(HOVER.polygon);
    case "graphicLine":
      return t(HOVER.line);
    case "textFrame":
      return t(HOVER.textFrame);
    case "group":
      return t(HOVER.group);
    default:
      return t(HOVER.item);
  }
}

const keyOf = (id: ElementId) => `${id.kind}:${JSON.stringify(id.id)}`;

/** A selection in words: the cell (by its row and column from 1, as the
 *  Table panel names it), the one object's name (or its type), or a count;
 *  "" when nothing is selected. */
export function selectionLabel(
  selection: LocationSelection,
  names: ReadonlyMap<string, string>,
): string {
  if (selection.cell)
    return t(LOCATIONS.cell, {
      row: selection.cell.row + 1,
      col: selection.cell.col + 1,
    });
  const { elements } = selection;
  if (elements.length === 0) return "";
  if (elements.length === 1) {
    const only = elements[0]!;
    return names.get(keyOf(only)) ?? kindNoun(only.kind);
  }
  return t(LOCATIONS.objects, { count: elements.length });
}

/** The parts of a location's row: its pages, what was selected, and its
 *  zoom ("pp. 6–7", "Fit spread · 61%"). `pageIds` reads the pages' numbers
 *  in the document as it is now (a page that is gone keeps its old one). */
export function locationParts(
  location: Location,
  pageIds: readonly string[],
): { pages: string; label: string; zoom: string } {
  const number = (id: string, fallback: number) => {
    const at = pageIds.indexOf(id);
    return (at >= 0 ? at : fallback) + 1;
  };
  const shown = location.pageIds.length > 0 ? location.pageIds : [];
  const numbers = shown
    .map((id) => number(id, location.pageIndex))
    .sort((a, b) => a - b);
  const pages =
    numbers.length === 0
      ? ""
      : numbers.length === 1 || numbers[0] === numbers[numbers.length - 1]
        ? t(LOCATIONS.page, { page: numbers[0]! })
        : t(LOCATIONS.pages, {
            first: numbers[0]!,
            last: numbers[numbers.length - 1]!,
          });
  const percent = t(LOCATIONS.zoom, {
    percent: Math.round(location.zoom * 100),
  });
  const fit =
    location.zoomStrategy === "fitPage"
      ? t(LOCATIONS.fitPage)
      : location.zoomStrategy === "fitSpread"
        ? t(LOCATIONS.fitSpread)
        : location.zoomStrategy === "fitSelection"
          ? t(LOCATIONS.fitSelection)
          : location.zoomStrategy === "fitDocument"
            ? t(ZOOM.fitDocument)
            : null;
  return {
    pages,
    label: location.label,
    zoom: fit ? `${fit} · ${percent}` : percent,
  };
}

/** The row of a location, its parts joined ("p. 9 · Final frame · 125%"). */
export function locationText(
  location: Location,
  pageIds: readonly string[],
): string {
  const { pages, label, zoom } = locationParts(location, pageIds);
  return [pages, label, zoom].filter(Boolean).join(" · ");
}

// ── the rules ──────────────────────────────────────────────────────────

/** What the selection was as it is left: the one before a change the
 *  navigation itself made (within the window, the camera unmoved since),
 *  else the one now. */
export interface SelectionTrack {
  readonly current: LocationSelection;
  readonly previous: LocationSelection;
  /** When `current` replaced `previous` (performance.now()). */
  readonly changedAt: number;
  /** The camera's write count then. */
  readonly revision: number;
}

export function selectionLeft(
  track: SelectionTrack,
  now: number,
  revision: number,
): LocationSelection {
  return now - track.changedAt < REVEAL_WINDOW_MS && revision === track.revision
    ? track.previous
    : track.current;
}

/** The page a location falls back to when its own is gone: the one now at
 *  its old place in the order, else the last; null without pages. */
export function nearestSurvivingPage(
  location: Pick<Location, "pageIndex">,
  pageIds: readonly string[],
): { pageId: string; index: number } | null {
  if (pageIds.length === 0) return null;
  const index = Math.max(
    0,
    Math.min(
      pageIds.length - 1,
      location.pageIndex < 0 ? 0 : location.pageIndex,
    ),
  );
  return { pageId: pageIds[index]!, index };
}

/** A camera that fits `rect` in a `size` viewport with a 40 px margin, at
 *  `rotation` 0 (the fallback's view of the surviving page). */
export function fitRectCamera(
  rect: { x: number; y: number; w: number; h: number },
  size: readonly [number, number],
): Camera | null {
  const [vw, vh] = size;
  if (!(vw > 80 && vh > 80 && rect.w > 0 && rect.h > 0)) return null;
  const scale = Math.min((vw - 80) / rect.w, (vh - 80) / rect.h);
  return {
    scale,
    tx: vw / 2 - (rect.x + rect.w / 2) * scale,
    ty: vh / 2 - (rect.y + rect.h / 2) * scale,
    rotation: 0,
  };
}

// ── the camera the canvas app lends ──────────────────────────────────────

export interface LocationCamera {
  /** Go to a camera as a navigation's tween does (not recorded: the history
   *  moved already). */
  animate(target: Camera): void;
  /** Where the camera is heading now. */
  destination(): Camera;
}

const LOCATION_CAMERA = scoped("locationCamera", () => ({
  current: null as LocationCamera | null,
}));

/** The canvas app's tween, for returns; returns the unbind. */
export function bindLocationCamera(
  scope: EditorScope,
  camera: LocationCamera,
): () => void {
  const slot = scope.get(LOCATION_CAMERA);
  slot.current = camera;
  return () => {
    if (slot.current === camera) slot.current = null;
  };
}

// ── a reveal ─────────────────────────────────────────────────────────────

/** A document's: a reveal that is still running when another document comes
 *  on screen says nothing about that one's trail (editor ADR 1250). */
const REVEAL = documentScoped("locationReveal", () => ({
  /** The selection now, read from the mounted controller. */
  read: null as (() => LocationSelection) | null,
  /** What was selected as the running reveal began. */
  left: null as LocationSelection | null,
}));

/** Run a reveal: `run` selects its target and then navigates to it. The
 *  place it leaves keeps the selection from before `run`, however long the
 *  engine takes between the two. */
export async function revealing<T>(
  scope: EditorScope,
  run: () => Promise<T>,
): Promise<T> {
  const slot = scope.get(REVEAL);
  const left = slot.read?.() ?? null;
  slot.left = left;
  try {
    return await run();
  } finally {
    // A later reveal's note is its own.
    if (slot.left === left) slot.left = null;
  }
}

// ── the controller ────────────────────────────────────────────────────

const sameId = (a: ElementId, b: ElementId) => keyOf(a) === keyOf(b);

function cellOf(
  cell: {
    storyId: string;
    tableId: string;
    row: number;
    col: number;
    pageId: unknown;
  } | null,
): LocationCell | null {
  if (!cell) return null;
  return {
    storyId: cell.storyId,
    tableId: cell.tableId,
    row: cell.row,
    col: cell.col,
    pageId: String(cell.pageId),
  };
}

function textOf(
  sel: {
    storyId: string;
    start: number;
    end: number;
    affinity?: boolean;
  } | null,
): LocationText | null {
  if (!sel) return null;
  return {
    storyId: sel.storyId,
    start: sel.start,
    end: sel.end,
    affinity: sel.affinity ?? false,
  };
}

/** Attaches the editor's location door to its navigation history. Renders
 *  nothing. */
export function LocationTrailController() {
  const scope = useEditorScope();
  const {
    navigation,
    peekCamera,
    peekViewportSize,
    cameraRevision,
    setCamera,
  } = useCamera();
  const client = useOptionalCanvasClient();
  const handle = useOptionalDocument()?.handle ?? null;
  const selection = useSelection();
  const table = useOptionalTableSelection();
  const content = useOptionalContentSelection();

  // The selection as the place has it, with the one before it.
  const elements = selection.elementSelection;
  const cell = table?.cell ?? null;
  const text = content?.contentSelection ?? null;
  const trackRef = useRef<SelectionTrack>({
    current: EMPTY_SELECTION,
    previous: EMPTY_SELECTION,
    changedAt: -Infinity,
    revision: -1,
  });
  useLayoutEffect(() => {
    const next: LocationSelection = {
      elements,
      cell: cellOf(cell),
      text: textOf(text),
    };
    trackRef.current = {
      current: next,
      previous: trackRef.current.current,
      changedAt: performance.now(),
      revision: cameraRevision(),
    };
  }, [elements, cell, text, cameraRevision]);

  useLayoutEffect(() => {
    const slot = scope.get(REVEAL);
    const read = () => trackRef.current.current;
    slot.read = read;
    return () => {
      if (slot.read === read) slot.read = null;
    };
  }, [scope]);

  // The selected objects' names, learned as they are selected.
  const namesRef = useRef(new Map<string, string>());
  useEffect(() => {
    const names = namesRef.current;
    if (!client) return;
    let live = true;
    for (const id of elements) {
      const key = keyOf(id);
      if (names.has(key)) continue;
      void client
        .elementProperties(id)
        .then((props) => {
          const name = props?.name?.trim();
          if (live && name) names.set(key, name);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [client, elements]);

  // What the door reads, as of the latest render.
  const live = {
    handle,
    client,
    selection,
    table,
    content,
    activeGroup: selection.activeGroup,
  };
  const latestRef = useRef(live);
  useLayoutEffect(() => {
    latestRef.current = live;
  });

  useEffect(() => {
    let restoring = 0;
    const lent = () => scope.get(LOCATION_CAMERA).current;
    const now = () => lent()?.destination() ?? peekCamera();
    const go = (target: Camera) => {
      const tween = lent();
      if (tween) tween.animate(target);
      else setCamera(target);
    };
    const notify = (title: string, what: "page" | "objects") =>
      operationFeedbackOf(scope).report({
        action: t(LOCATIONS.returnAction),
        outcome: "success",
        title,
        document: "unchanged",
        channel: "toast",
        source: "paged.navigation",
        key: `paged.navigation|${what}`,
      });

    const capture = (at: Camera, arrival: Arrival | null): Location | null => {
      const { handle: h, activeGroup } = latestRef.current;
      if (!h) return null;
      const size = peekViewportSize();
      const rects = layoutPageRects(h.pageSizesPt, h.pageOriginsPt);
      const index = currentPageIndex(rects, at, size);
      const pageId = index >= 0 ? String(h.pageIds[index]) : null;
      const shown =
        arrival?.pageIds && arrival.pageIds.length > 0
          ? [...arrival.pageIds]
          : pageId !== null
            ? [pageId]
            : [];
      const centre = viewportCentreInDocument(at, size);
      const left =
        scope.get(REVEAL).left ??
        selectionLeft(trackRef.current, performance.now(), cameraRevision());
      // A table cell belongs to the place it is on: one left selected on
      // another page (a reveal selects a frame, not a cell) is no part of
      // this place, and a return here does not select it again.
      const selected =
        left.cell && !shown.includes(left.cell.pageId)
          ? { ...left, cell: null }
          : left;
      return {
        docId: h.docId,
        pageId,
        pageIndex: index,
        pageIds: shown,
        zoomStrategy: arrival?.strategy ?? "manual",
        zoom: at.scale,
        anchor: centre ? { x: centre[0], y: centre[1] } : null,
        scope: activeGroup,
        selection: selected,
        query: arrival?.query ?? null,
        label: selectionLabel(selected, namesRef.current),
      };
    };

    const restore = (entry: NavigationEntry) => {
      const turn = (restoring += 1);
      const location = entry.location;
      const { handle: h } = latestRef.current;
      if (!location || !h || location.docId !== h.docId) {
        go(entry.camera);
        return;
      }
      const pageIds = h.pageIds.map(String);
      let target = entry.camera;
      if (location.pageId !== null && !pageIds.includes(location.pageId)) {
        const near = nearestSurvivingPage(location, pageIds);
        const rects = layoutPageRects(h.pageSizesPt, h.pageOriginsPt);
        const rect = near ? rects[near.index] : undefined;
        const fitted = rect ? fitRectCamera(rect, peekViewportSize()) : null;
        if (near && fitted) {
          target = fitted;
          notify(
            t(LOCATIONS.pageRemoved, {
              page: location.pageIndex + 1,
              nearest: near.index + 1,
            }),
            "page",
          );
        }
      }
      go(target);
      void reselect(location, turn);
    };

    /** The recorded selection, what of it survives; a notice for what
     *  does not. Superseded by a later return or another document. */
    const reselect = async (location: Location, turn: number) => {
      const {
        client: c,
        selection: s,
        table: tbl,
        content: words,
      } = latestRef.current;
      if (!c) return;
      const wanted = location.selection.elements;
      const geometry =
        wanted.length > 0
          ? await c.elementGeometry([...wanted]).catch(() => [])
          : [];
      const alive = wanted.filter((id) =>
        geometry.some((g) => sameId(g.id, id)),
      );
      const wantedCell = location.selection.cell;
      let cellAlive = false;
      if (wantedCell) {
        const id = tableCellElementId({
          ...wantedCell,
          frameBounds: null,
        });
        cellAlive = (await c.elementGeometry([id]).catch(() => [])).length > 0;
      }
      if (
        turn !== restoring ||
        latestRef.current.handle?.docId !== location.docId
      )
        return;
      const applied = await c
        .setElementSelection(alive, "replace")
        .catch(() => alive);
      if (turn !== restoring) return;
      s.setElementSelection(applied);
      s.setElementGeometry(
        geometry.filter((g) => applied.some((id) => sameId(id, g.id))),
      );
      if (wantedCell && cellAlive)
        tbl?.selectCell({ ...wantedCell, frameBounds: null });
      else tbl?.clearCell();
      // The text range the place had, given back after the page items
      // (whose replacement the engine reads as leaving the text).
      const wantedText = location.selection.text ?? null;
      if (words && wantedText) words.setContentSelection({ ...wantedText });
      if (alive.length < wanted.length || (wantedCell && !cellAlive))
        notify(t(LOCATIONS.objectsRemoved), "objects");
    };

    return navigation.attach({ camera: now, capture, restore });
  }, [
    navigation,
    scope,
    peekCamera,
    peekViewportSize,
    cameraRevision,
    setCamera,
  ]);

  return null;
}

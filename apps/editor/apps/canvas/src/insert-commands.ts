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

// `paged.insert.*` — the object-authoring command layer (U7).
//
// WHY THIS LIVES IN THE EDITOR AND NOT IN A PLUGIN. Creating a text
// frame, a rectangle, a table or a page is what everything else BUILDS
// ON, so — like the `paged.object.*` structural verbs — it belongs to
// the host. Until this layer landed, every insert op the engine has
// carried since protocol v24 (`insertTextFrame`, `insertFrame`,
// `insertOval`, `insertLine`, `insertTable`, `insertPage`) was
// reachable only through a DRAG on the tool rail; a user asking the
// command palette to "insert a text frame" got nothing, and File had a
// permanently-disabled "Place…" seam. These seven verbs close that gap
// with click-free, keyboard-first inserts.
//
// Facts that shape the code:
//
//  1. PLACEMENT IS THE VIEWPORT'S BUSINESS. A command has no drag, so
//     WHERE to insert comes from what the user is looking at: the
//     viewport centre, mapped through the camera into document space
//     (`viewportToDoc`) and onto the page under it — the exact
//     page-layout convention `ViewportCanvas` resolves pointer events
//     with (`layoutPages` + containing-page walk). Off every page (a
//     pasteboard view) the NEAREST page wins; an uninitialised camera
//     falls back to page 0. The insert then centres on that page — or,
//     when the page's centre is out of view (zoomed in on a corner), on the
//     viewport's centre inside that page, so a keyboard insert always lands
//     where the user is looking (`boundsInView`, UXI-A11Y-006).
//
//  2. THE POST-INSERT FLOW IS THE TOOLS'. `mutateAndSelect`
//     (@paged-media/tools) is the same mutate → select-created →
//     geometry-refresh chain every drawing tool commits through, so a
//     palette insert lands indistinguishably from a drawn one — the
//     rectangle, ellipse and line through `mutateGraphicAndSelect`, so
//     they wear the drawing tools' graphic default (no fill, 1 pt black
//     stroke) rather than appearing invisible in a new document.
//
//  3. COMPOUND INSERTS. "Insert table" with no caret mints a text frame
//     AND its table in ONE batch: `bindCreated` names the frame and the
//     table's `storyId` is `$h:frame`, which the engine's batch handles
//     (C-15) resolve to the story the frame minted — one undo step, and
//     a refused table half rolls the batch back whole (SH-202). "Place
//     image" mints a frame AND fills it; on wire v61 the batch executor
//     did not dispatch `PlaceImage`/`ReplaceImageBytes` children
//     (`Mutation::Batch child 1 (ReplaceImageBytes): NotImplemented`)
//     although both apply fine standalone, so Place still runs as TWO
//     mutations, and a failing second step ROLLS BACK the first via
//     `undo()`, so a refusal never strands an empty frame.
//
//  4. PLACE IS THE INLINE-BYTES LANE. `placeImage(uri)` has no
//     resolver door in the editor (nothing serves a picked file back
//     by URI), so Place routes the picked bytes through
//     `replaceImageBytes` — the lane the engine already treats as a
//     placed image (`hasImage` flips on the frame, and the bytes
//     decode + RENDER engine-side; measured, red-swatch probe).
//
//  5. `client.mutate` NEVER REJECTS — a refusal resolves as
//     `mutationFailed`. Every runner inspects the reply (via
//     `mutateAndSelect`'s `onRefused` tap) and reports through the
//     Problems panel, the `paged.object.*` discipline.

import type {
  CommandContribution,
  ImporterContribution,
  KeybindingContribution,
  MenuItemContribution,
  PagedEditor,
} from "@paged-media/shell";
import { commandNeeds } from "@paged-media/shell";
import {
  awaitPlacementPoint,
  currentPageIndex,
  editorRootOf,
  queryEditor,
  scopeOf,
} from "@paged-media/shell";
import type { ElementId, Mutation, PageId } from "@paged-media/client";
import { docToViewport, viewportToDoc } from "@paged-media/client";
import {
  mutateAndSelect,
  mutateGraphicAndSelect,
  type MutateReply,
} from "@paged-media/tools";

import { layoutPages, type PageRect } from "./ui/layout";
import { pickFiles } from "./shell-file-picker";
import type { PlaceDropPayload } from "@paged-media/shell";
import { refusalOf } from "./object-commands";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.insertCommands", {
  insertTextFrame: "Insert text frame",
  insertRectangle: "Insert rectangle",
  insertEllipse: "Insert ellipse",
  insertLine: "Insert line",
  insertTable: "Insert table",
  insertStar: "Insert star",
  insertBarcode: "Insert barcode",
  deletePage: "Delete page",
  placeImage: "Place image…",
  generateImage: "Generate image",
  addPage: "Add page",
  facingPages: "Facing pages",
  placeImageVerb: "Place image",
  needsDocument: "{verb} needs an open document. Open or create one first.",
  editContextBlocked:
    "{verb} inserts page items, and you are editing inside a {type}. Leave the frame (Esc) to insert into the document.",
  refused: "{verb} refused: {reason}",
  deletePageNoPage: "Delete page needs a page in view.",
  onlyPage:
    "this is the document's only page. Add another page first, or close the document.",
  psdNoPlugin: `Place image: "{name}" is a Photoshop file, and no loaded plugin reads one.`,
  cannotDecode: `Place image: could not decode "{name}" as an image.`,
  importerFailed: `Place image: {importer} could not read "{name}" — {error}`,
});

// The words of this file's menu rows; the shell's menu bar shows each
// path segment through them (`menu.<segment>`).
defineMessages("menu", {
  "Data sources…": "Data sources…",
  "Bindings…": "Bindings…",
  "Dataset preview…": "Dataset preview…",
  "Keyboard shortcuts": "Keyboard shortcuts",
  "Insert text frame": "Insert text frame",
  "Insert rectangle": "Insert rectangle",
  "Insert ellipse": "Insert ellipse",
  "Insert line": "Insert line",
  "Insert table": "Insert table",
  "Insert star…": "Insert star…",
  "Insert barcode…": "Insert barcode…",
  "Place…": "Place…",
  "Add page": "Add page",
  "Delete page": "Delete page",
  Ellipse: "Ellipse",
  Line: "Line",
  Rectangle: "Rectangle",
  Table: "Table",
  "Text frame": "Text frame",
});

// The palette categories of this file's commands (`commandCategory.<name>`).
defineMessages("commandCategory", {
  Insert: "Insert",
});

export const PAGED_INSERT_TEXT_FRAME = "paged.insert.textFrame";
export const PAGED_INSERT_RECTANGLE = "paged.insert.rectangle";
export const PAGED_INSERT_ELLIPSE = "paged.insert.ellipse";
export const PAGED_INSERT_LINE = "paged.insert.line";
export const PAGED_INSERT_TABLE = "paged.insert.table";
export const PAGED_INSERT_PLACE_IMAGE = "paged.insert.placeImage";
export const PAGED_INSERT_GENERATE_IMAGE = "paged.insert.generateImage";
export const PAGED_INSERT_NEW_PAGE = "paged.insert.newPage";
export const PAGED_INSERT_DELETE_PAGE = "paged.insert.deletePage";
/** Engine ADR 1312 — Document Setup's Facing pages, as a command:
 *  `{ facing }` sets it, no payload toggles it. */
export const PAGED_INSERT_FACING_PAGES = "paged.insert.facingPages";

/** Attribution the insert layer publishes diagnostics under. */
export const INSERT_DIAGNOSTIC_SOURCE = "paged.insert";

// ------------------------------------------------------- named sizes
//
// Default insert sizes in pt. A command insert has no drag to size
// from, so these are the deliberate defaults: the text frame is a
// 2:1 reading block, shapes are a square the eye reads as "an
// object, resize me", the line spans a comfortable grab length, and
// the table frame is wide enough that four rows × three columns
// render legible cells.

export const TEXT_FRAME_SIZE_PT: readonly [number, number] = [240, 120];
export const SHAPE_SIZE_PT: readonly [number, number] = [160, 160];
export const LINE_LENGTH_PT = 200;
export const TABLE_FRAME_SIZE_PT: readonly [number, number] = [320, 180];
export const TABLE_ROWS = 4;
/** Each new row's height (pt) — the engine's own height for a row it
 *  mints. A row the insert leaves unsized lays out 0 pt tall while its
 *  cells are empty, so a new table drew as one black bar of stacked
 *  strokes (ED-7). The renderer sizes a row as max(this, content), so a
 *  row still grows with what is typed into it. */
export const TABLE_ROW_HEIGHT_PT = 20;
export const TABLE_COLS = 3;
/** Place… fits the image within this fraction of the page (never
 *  upscaling past natural size — InDesign places at 100%). */
export const PLACE_IMAGE_MAX_PAGE_FRACTION = 0.8;

/** How a command reports back to the user (the Problems panel).
 *  `info` = the command was reachable but does not apply here;
 *  `error` = the engine's own sentence for a refused mutation. */
export type InsertReport = (
  severity: "error" | "info",
  message: string,
) => void;

/** What a runner resolves with — surfaced through `invoke` so tests
 *  (and a future scripting caller) can see the outcome without
 *  scraping the Problems panel. */
export interface InsertOutcome {
  applied: boolean;
  createdId: ElementId | null;
}

export const REFUSED: InsertOutcome = { applied: false, createdId: null };

/** B3 — deleting a page had NO menu route at all. `deletePage` was
 *  reachable only from `paged.pages-list`, a panel in no mode's slots,
 *  so a designer using the default layout could add pages and never
 *  remove one.
 *
 *  Targets the page the camera is on, which is the same page `Add page`
 *  inserts after — the two verbs then read as a pair rather than one
 *  acting on the view and the other on a hidden selection. Refuses on
 *  the last page: a document with no pages is not a state the editor
 *  recovers from gracefully, and the engine's own refusal message would
 *  reach the user as jargon. */
export async function deleteCurrentPage(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Delete page")) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) {
    report("error", t(M.deletePageNoPage));
    return REFUSED;
  }
  if ((paged.document.handle?.pageCount ?? 0) <= 1) {
    report("error", refused("Delete page", t(M.onlyPage)));
    return REFUSED;
  }
  const reply = await paged.client.mutate({
    op: "deletePage",
    args: { pageId: target.pageId },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Delete page", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

// ---------------------------------------------------------------- pure

/** The page a command insert targets, in the `layoutPages` document-
 *  space convention. */
export interface PageTarget {
  pageId: PageId;
  /** Document-space page rect; inserts use PAGE-LOCAL coordinates,
   *  so only `w`/`h` participate in bounds math. */
  rect: PageRect;
}

/**
 * Resolve the CURRENT page — the placement anchor for every verb: the
 * shell's one current page (`currentPageIndex`, editor ADR "Navigation
 * history and one current page"), so an insert lands on the page the
 * control bar names. `null` only with no document.
 */
export function currentPageTarget(paged: PagedEditor): PageTarget | null {
  return pageTargetFor({
    handle: paged.document.handle,
    camera: paged.camera.camera,
    viewportSize: paged.camera.viewportSize,
  });
}

/** A client-space pointer position in `layoutPages` DOCUMENT space, or
 *  null when there is no measurable viewport to invert through.
 *
 *  `viewportToDoc` expects VIEWPORT coordinates, so the wrapper's rect
 *  comes off first — `[data-paged-viewport]` tags it, the same hook the
 *  guide and threading controllers invert through. */
function clientPointToDoc(
  paged: PagedEditor,
  clientX: number,
  clientY: number,
): [number, number] | null {
  const wrap = queryEditor(
    editorRootOf(scopeOf(paged)),
    "[data-paged-viewport]",
  );
  if (!wrap) return null;
  const cam = paged.camera.camera;
  if (!cam || cam.scale <= 0) return null;
  const r = wrap.getBoundingClientRect();
  return viewportToDoc(cam, clientX - r.left, clientY - r.top);
}

/** The page whose rect contains a document-space point, or null for the
 *  pasteboard between and around the pages. */
function pageContaining(
  paged: PagedEditor,
  x: number,
  y: number,
): PageTarget | null {
  const handle = paged.document.handle;
  if (!handle || handle.pageIds.length === 0) return null;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      return { pageId: handle.pageIds[i], rect: r };
    }
  }
  return null;
}

/** The inputs {@link currentPageTarget} actually reads. Split out so a
 *  caller that holds the camera and handle directly — the canvas app's
 *  active-page effect does — can ask without assembling a fake
 *  `PagedEditor` around three fields. */
export interface PageTargetInputs {
  handle: PagedEditor["document"]["handle"];
  camera: PagedEditor["camera"]["camera"];
  viewportSize: PagedEditor["camera"]["viewportSize"];
}

export function pageTargetFor({
  handle,
  camera: cam,
  viewportSize,
}: PageTargetInputs): PageTarget | null {
  if (!handle || handle.pageIds.length === 0) return null;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  // The one current page (the shell's `currentPageIndex`: the page
  // containing the viewport's centre, else the nearest, rotation
  // included; page 0 before the camera is measured).
  const i = Math.max(0, currentPageIndex(rects, cam, viewportSize));
  return { pageId: handle.pageIds[i], rect: rects[i] };
}

/** Page-local `[top, left, bottom, right]` for a `w × h` insert
 *  centred on the page, clamped so it never leaves it (a page smaller
 *  than the default size shrinks the insert to fit). */
export function centeredBoundsOn(
  rect: PageRect,
  widthPt: number,
  heightPt: number,
): [number, number, number, number] {
  const w = Math.min(widthPt, rect.w);
  const h = Math.min(heightPt, rect.h);
  const left = Math.max(0, (rect.w - w) / 2);
  const top = Math.max(0, (rect.h - h) / 2);
  return [top, left, top + h, left + w];
}

/** Where a `w × h` insert lands on `target`: centred on the page while the
 *  page's centre is in view (the default the menus have always had), else
 *  centred on the viewport's centre mapped into the page, clamped so it
 *  never leaves the page. Page-local `[top, left, bottom, right]`. */
export function boundsInView(
  target: PageTarget,
  camera: PagedEditor["camera"]["camera"],
  viewportSize: PagedEditor["camera"]["viewportSize"],
  widthPt: number,
  heightPt: number,
): [number, number, number, number] {
  const page = centeredBoundsOn(target.rect, widthPt, heightPt);
  const [vw, vh] = viewportSize ?? [0, 0];
  if (!camera || !(vw > 0 && vh > 0)) return page;
  const r = target.rect;
  const [sx, sy] = docToViewport(camera, r.x + r.w / 2, r.y + r.h / 2);
  if (sx >= 0 && sx <= vw && sy >= 0 && sy <= vh) return page;
  const [dx, dy] = viewportToDoc(camera, vw / 2, vh / 2);
  const w = Math.min(widthPt, r.w);
  const h = Math.min(heightPt, r.h);
  const left = Math.min(Math.max(0, dx - r.x - w / 2), r.w - w);
  const top = Math.min(Math.max(0, dy - r.y - h / 2), r.h - h);
  return [top, left, top + h, left + w];
}

/** `cols` equal column widths over `totalPt` — the "even column
 *  widths" the insert-table default promises. */
export function evenColumnWidths(totalPt: number, cols: number): number[] {
  return Array.from({ length: cols }, () => totalPt / cols);
}

// -------------------------------------------------------------- guards

/**
 * ADR 024 — the single declarative gate for all seven verbs: a
 * document is open AND the user is at the DOCUMENT ROOT (not inside a
 * plugin content type, where "insert a rectangle" would land a page
 * item behind the raster stack / grid / DOM being edited). Shared by
 * the `when` on every contribution (menu greys, palette hides) and
 * re-checked by the runner guard below, because a shortcut reaches
 * the handler with no menu in between.
 */
export const insertApplies = (state: unknown): boolean => {
  const s = state as {
    document?: { handle?: { pageCount?: number } | null } | null;
    editContext?: unknown;
  } | null;
  if (!s?.document?.handle || (s.document.handle.pageCount ?? 0) === 0) {
    return false;
  }
  return !s.editContext;
};

/** A verb's words for a report. */
function verbText(verb: string): string {
  const key = VERB_KEYS[verb];
  return key ? t(key) : verb;
}

const VERB_KEYS: Readonly<Record<string, string>> = {
  "Insert text frame": M.insertTextFrame,
  "Insert rectangle": M.insertRectangle,
  "Insert ellipse": M.insertEllipse,
  "Insert line": M.insertLine,
  "Insert table": M.insertTable,
  "Insert star": M.insertStar,
  "Insert barcode": M.insertBarcode,
  "Delete page": M.deletePage,
  "Place image": M.placeImageVerb,
  "Generate image": M.generateImage,
  "Add page": M.addPage,
  "Facing pages": M.facingPages,
};

/** "<verb> refused: <reason>", in the editor's words. */
export function refused(verb: string, reason: string): string {
  return t(M.refused, { verb: verbText(verb), reason });
}

/** The runner-side guard. Returns true when the command must NOT run,
 *  having already told the user why — a report, not a silent return
 *  (the `paged.object.*` rule: the user pressed something and is owed
 *  an answer). */
export function blockedFor(
  paged: PagedEditor,
  report: InsertReport,
  verb: string,
): boolean {
  const handle = paged.document.handle;
  if (!handle || handle.pageCount === 0) {
    report("info", t(M.needsDocument, { verb: verbText(verb) }));
    return true;
  }
  const ctx = paged.editContext;
  if (ctx) {
    report(
      "info",
      t(M.editContextBlocked, { verb: verbText(verb), type: ctx.type }),
    );
    return true;
  }
  return false;
}

/** Route a `mutationFailed` reply's engine sentence to the report
 *  channel under the verb's name. */
export function refusedTap(report: InsertReport, verb: string) {
  return (reply: MutateReply) => {
    const refusal = refusalOf(reply);
    if (refusal) report("error", refused(verb, refusal));
  };
}

export function outcomeOf(reply: MutateReply | null): InsertOutcome {
  if (!reply || reply.kind !== "mutationApplied") return REFUSED;
  return { applied: true, createdId: reply.payload.createdId ?? null };
}

// ------------------------------------------------------------- runners

async function insertCenteredShape(
  paged: PagedEditor,
  report: InsertReport,
  verb: string,
  size: readonly [number, number],
  build: (pageId: PageId, bounds: [number, number, number, number]) => Mutation,
  label: string,
  commit: typeof mutateAndSelect = mutateAndSelect,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, verb)) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const bounds = boundsInView(
    target,
    paged.camera.camera,
    paged.camera.viewportSize,
    size[0],
    size[1],
  );
  const reply = await commit(
    paged,
    build(target.pageId, bounds),
    label,
    refusedTap(report, verb),
  );
  return outcomeOf(reply);
}

export function insertTextFrame(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return insertCenteredShape(
    paged,
    report,
    "Insert text frame",
    TEXT_FRAME_SIZE_PT,
    (pageId, bounds) => ({ op: "insertTextFrame", args: { pageId, bounds } }),
    "insertTextFrame",
  );
}

export function insertRectangle(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return insertCenteredShape(
    paged,
    report,
    "Insert rectangle",
    SHAPE_SIZE_PT,
    (pageId, bounds) => ({ op: "insertFrame", args: { pageId, bounds } }),
    "insertFrame",
    mutateGraphicAndSelect,
  );
}

export function insertEllipse(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return insertCenteredShape(
    paged,
    report,
    "Insert ellipse",
    SHAPE_SIZE_PT,
    (pageId, bounds) => ({ op: "insertOval", args: { pageId, bounds } }),
    "insertOval",
    mutateGraphicAndSelect,
  );
}

/** A horizontal `LINE_LENGTH_PT` line centred on the current page
 *  (clamped to the page width). */
export async function insertLine(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Insert line")) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const len = Math.min(LINE_LENGTH_PT, target.rect.w);
  const [top, left, bottom, right] = boundsInView(
    target,
    paged.camera.camera,
    paged.camera.viewportSize,
    len,
    0,
  );
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const reply = await mutateGraphicAndSelect(
    paged,
    {
      op: "insertLine",
      args: {
        pageId: target.pageId,
        start: [cx - len / 2, cy],
        end: [cx + len / 2, cy],
      },
    },
    "insertLine",
    refusedTap(report, "Insert line"),
  );
  return outcomeOf(reply);
}

/** The width of the frame hosting `storyId` (its chain's FIRST frame)
 *  — the honest total for the caret-case even column widths. `null`
 *  when unreadable; the engine's own default widths then apply. */
async function storyFrameWidth(
  paged: PagedEditor,
  storyId: string,
): Promise<number | null> {
  try {
    const links = await paged.client.frameChain(storyId);
    const first = links[0];
    if (!first) return null;
    const items = await paged.client.elementGeometry([
      { kind: "textFrame", id: first.frameId },
    ]);
    const b = items[0]?.bounds;
    if (!b) return null;
    const w = b[3] - b[1];
    return w > 0 ? w : null;
  } catch {
    // No readable frame for the story: the table takes the engine's
    // default column widths.
    return null;
  }
}

/** Undo the FIRST half of a compound insert after its second half
 *  refused, so a refusal never strands an empty frame (fact 3). */
async function rollBackFirstStep(paged: PagedEditor): Promise<void> {
  try {
    await paged.client.undo();
  } catch {
    /* the report already carries the refusal; a failed rollback
       leaves the frame, which the user can undo by hand. */
  }
}

function newRowHeights(): number[] {
  return Array.from({ length: TABLE_ROWS }, () => TABLE_ROW_HEIGHT_PT);
}

/** Put the caret in the new table's first cell, as InDesign does: the
 *  next keys fill the table. Without it the caret stayed where it was —
 *  in the empty paragraph the engine leaves ABOVE a table it appends — so
 *  the text typed next landed above the table (ED-7). */
function enterFirstCell(paged: PagedEditor, outcome: InsertOutcome): void {
  const id = outcome.createdId;
  if (!outcome.applied || id?.kind !== "table") return;
  const table = id.id as unknown as { story_id?: string; table_id?: string };
  if (!table.story_id || !table.table_id) return;
  paged.contentSelection.setContentSelection({
    storyId: table.story_id,
    start: 0,
    end: 0,
    affinity: false,
    cell: { tableId: table.table_id, row: 0, col: 0 },
  });
}

/**
 * Insert a `TABLE_ROWS × TABLE_COLS` table with even column widths.
 *
 * Caret in a story → the table lands AT THE STORY the caret is in
 * (columns split the hosting frame's width evenly). No caret → one batch
 * that mints a text frame and inserts the table in the story it minted
 * (fact 3): one undo step, nothing stranded if the table half refuses.
 */
export async function insertTable(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Insert table")) return REFUSED;
  const caret = paged.contentSelection.contentSelectionRef.current;
  if (caret) {
    const width = await storyFrameWidth(paged, caret.storyId);
    const reply = await mutateAndSelect(
      paged,
      {
        op: "insertTable",
        args: {
          storyId: caret.storyId,
          rows: TABLE_ROWS,
          cols: TABLE_COLS,
          rowHeights: newRowHeights(),
          ...(width != null
            ? { columnWidths: evenColumnWidths(width, TABLE_COLS) }
            : {}),
        },
      },
      "insertTable",
      refusedTap(report, "Insert table"),
    );
    const outcome = outcomeOf(reply);
    enterFirstCell(paged, outcome);
    return outcome;
  }

  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const bounds = boundsInView(
    target,
    paged.camera.camera,
    paged.camera.viewportSize,
    TABLE_FRAME_SIZE_PT[0],
    TABLE_FRAME_SIZE_PT[1],
  );
  const frameWidth = bounds[3] - bounds[1];

  // One batch, one undo step (SH-202): the frame's minted story is
  // addressed through a batch handle (`$h:frame` in the `storyId`
  // position takes the story the insert minted), and a refused table
  // half rolls the whole batch back, so nothing is stranded.
  const reply = await mutateAndSelect(
    paged,
    {
      op: "batch",
      args: {
        ops: [
          { op: "insertTextFrame", args: { pageId: target.pageId, bounds } },
          { op: "bindCreated", args: { handle: "frame" } },
          {
            op: "insertTable",
            args: {
              storyId: "$h:frame",
              rows: TABLE_ROWS,
              cols: TABLE_COLS,
              columnWidths: evenColumnWidths(frameWidth, TABLE_COLS),
              rowHeights: newRowHeights(),
            },
          },
        ],
      },
    },
    "insertTable",
    refusedTap(report, "Insert table"),
  );
  const table = outcomeOf(reply);
  if (!table.applied) return REFUSED;
  enterFirstCell(paged, table);
  return table;
}

/** Natural pixel size of picked image bytes, via `createImageBitmap`
 *  (the browser's decoder — no format sniffing of our own). */
async function naturalImageSize(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(
      new Blob([bytes.slice().buffer as ArrayBuffer], {
        type: mimeType || "application/octet-stream",
      }),
    );
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size.width > 0 && size.height > 0 ? size : null;
  } catch {
    // A picture the browser cannot decode has no size here: the caller
    // tries a PSD header, then reports that it cannot decode the file.
    return null;
  }
}

/** A Photoshop file's pixel size, read from its header — browsers decode
 *  neither PSD nor PSB, so `createImageBitmap` cannot size one. The
 *  header is `8BPS`, version, six reserved bytes, the channel count, then
 *  height and width as big-endian u32 at bytes 14 and 18. */
export function psdHeaderSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 26) return null;
  if (
    bytes[0] !== 0x38 ||
    bytes[1] !== 0x42 ||
    bytes[2] !== 0x50 ||
    bytes[3] !== 0x53
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Is `payload` a file to place without a picker (F-03): dropped at a
 *  point (ADR 258) or filling a page minted for it (ADR 262)? Anything
 *  else (a palette run passes none) is an ordinary Place. */
export function isPlaceDropPayload(
  payload: unknown,
): payload is PlaceDropPayload {
  const p = payload as Partial<PlaceDropPayload> | null | undefined;
  if (
    !p ||
    !p.file ||
    typeof p.file.name !== "string" ||
    !(p.file.bytes instanceof Uint8Array)
  ) {
    return false;
  }
  const at =
    !!p.at && Number.isFinite(p.at.clientX) && Number.isFinite(p.at.clientY);
  const fill =
    !!p.fillPage &&
    typeof p.fillPage.pageId === "string" &&
    p.fillPage.widthPt > 0 &&
    p.fillPage.heightPt > 0;
  // A frame to fill names itself fully, or the payload is not one.
  const into =
    p.into === undefined ||
    (typeof p.into?.kind === "string" && typeof p.into?.id === "string");
  return (at || fill) && into;
}

/** Smallest frame (pt) a place drag draws; a smaller box is a click. */
const PLACE_MIN_DRAG_PT = 4;

/** The box a place DRAG draws for an image of `size`: the largest box of
 *  the image's proportions inside the dragged one, anchored at the press
 *  (it grows the way the drag went). Document space; `null` when too
 *  small to be meant. */
export function placeDragBox(
  from: [number, number],
  to: [number, number],
  size: { width: number; height: number },
): { left: number; top: number; w: number; h: number } | null {
  const scale = Math.min(
    Math.abs(to[0] - from[0]) / size.width,
    Math.abs(to[1] - from[1]) / size.height,
  );
  const w = size.width * scale;
  const h = size.height * scale;
  if (!(w >= PLACE_MIN_DRAG_PT && h >= PLACE_MIN_DRAG_PT)) return null;
  return {
    left: to[0] >= from[0] ? from[0] : from[0] - w,
    top: to[1] >= from[1] ? from[1] : from[1] - h,
    w,
    h,
  };
}

/** The selection when it is exactly one EMPTY graphic frame — where a
 *  Place puts the picture instead of asking for a point (ED-6). */
async function selectedEmptyFrame(
  paged: PagedEditor,
): Promise<ElementId | null> {
  const selected = paged.selection.elementSelection;
  if (selected.length !== 1) return null;
  const [id] = selected;
  if (id.kind !== "rectangle" && id.kind !== "oval" && id.kind !== "polygon") {
    return null;
  }
  try {
    const [geometry] = await paged.client.elementGeometry([id]);
    return geometry && !geometry.hasImage ? id : null;
  } catch {
    // An item whose geometry cannot be read is not taken as an empty frame:
    // the image is placed on its own.
    return null;
  }
}

/**
 * File ▸ Place… — pick an image, ask WHERE with the pointer, then mint
 * an aspect-fit frame with its top-left at the clicked point
 * (≤ `PLACE_IMAGE_MAX_PAGE_FRACTION` of the page, never upscaled past
 * natural size at 1 px = 1 pt) and fill it with the picked bytes
 * through `replaceImageBytes` (the inline-bytes lane — `placeImage(uri)`
 * has no resolver door here). Two mutations, frame rolled back if the
 * bytes half refuses — see fact 3 for why the engine's batch executor
 * cannot carry the pair.
 *
 * CLICK-TO-PLACE. Every place used to land CENTRED on the current page,
 * so placing four images built a pile of four and the user dragged
 * three of them off it. After the picker returns, the pointer arms
 * (copy cursor) and the next click decides the position; Escape
 * cancels and places NOTHING, because a place that landed anyway after
 * a cancel is worse than one that always centred.
 *
 * DRAG-TO-SIZE and PLACE-INTO (ED-6). A drag with the armed cursor draws
 * the frame — the image's proportions inside the dragged box, previewed
 * while dragging — instead of the press alone deciding a natural-size
 * frame. And with exactly one empty graphic frame selected there is
 * nothing to ask: the picture goes into that frame.
 *
 * FORMATS THE BROWSER CANNOT DECODE (IMG-2). A PSD sized through the
 * browser's decoder failed, so Place stopped with a message in a panel
 * nobody had open. Now a file an importer claims (paged.image claims
 * .psd / .psb) is sized from its header, the frame is minted and selected
 * as for any image, and the bytes go to that importer, which reads the
 * frame selection to know where the layers belong. Errors reach the user:
 * the host's report opens the Problems panel.
 *
 * A click that misses every page still places — page-local bounds may
 * sit outside the page rect, which is the pasteboard, and putting an
 * image on the pasteboard while you decide is ordinary DTP practice.
 */
export async function placeImage(
  paged: PagedEditor,
  report: InsertReport,
  dropped?: PlaceDropPayload,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Place image")) return REFUSED;
  // A file dropped on the canvas (UX audit F-03, ADR 258) is placed where
  // it was dropped: no picker, no second click.
  const [file] = dropped
    ? [dropped.file]
    : await pickFiles({ accept: ["image/*", ".psd", ".psb"] });
  if (!file) return REFUSED; // cancelled — an ordinary answer, no report.

  // The browser decodes PNG, JPEG and the like itself. What it cannot
  // decode, an importer may: its size then comes from the file's header.
  let size = await naturalImageSize(file.bytes, file.mimeType);
  let importer: ImporterContribution | null = null;
  if (!size) {
    const psd = psdHeaderSize(file.bytes);
    if (psd) {
      importer = paged.registries.importers.resolve(file.name, file.mimeType);
      if (!importer) {
        report("error", t(M.psdNoPlugin, { name: file.name }));
        return REFUSED;
      }
      size = psd;
    }
  }
  if (!size) {
    report("error", t(M.cannotDecode, { name: file.name }));
    return REFUSED;
  }

  /** Put the file into `frame` (selected). False when that refused. */
  const fill = async (frame: ElementId): Promise<boolean> => {
    if (importer) {
      try {
        await importer.import({
          name: file.name,
          bytes: file.bytes,
          mimeType: file.mimeType,
        });
        return true;
      } catch (err) {
        report(
          "error",
          t(M.importerFailed, {
            importer: importer.title,
            name: file.name,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        return false;
      }
    }
    const reply = await mutateAndSelect(
      paged,
      {
        op: "replaceImageBytes",
        args: {
          elementId: frame.id as string,
          bytes: Array.from(file.bytes),
        },
      },
      "placeImage",
      refusedTap(report, "Place image"),
    );
    return outcomeOf(reply).applied;
  };

  // A picture opened with nothing open (F-03, ADR 262) fills the page
  // minted for it, edge to edge.
  if (dropped?.fillPage) {
    const { pageId, widthPt, heightPt } = dropped.fillPage;
    const reply = await mutateAndSelect(
      paged,
      {
        op: "insertFrame",
        args: { pageId, bounds: [0, 0, heightPt, widthPt] },
      },
      "placeImage(frame)",
      refusedTap(report, "Place image"),
    );
    const frame = outcomeOf(reply);
    if (!frame.applied || !frame.createdId) return REFUSED;
    if (!(await fill(frame.createdId))) {
      await rollBackFirstStep(paged);
      return REFUSED;
    }
    return frame;
  }

  // Where the picture goes when no new frame is minted. A DROP decides by
  // the frame UNDER THE POINTER (editor ADR 1205): the drop zone resolved
  // it and said so before the drop ("Place photo.png in this frame"); a
  // drop that names no frame mints one where it landed, whatever is
  // selected. File ▸ Place, with no pointer to go by, fills the selected
  // empty frame (ED-6).
  const into: ElementId | null = dropped
    ? ((dropped.into as ElementId | undefined) ?? null)
    : await selectedEmptyFrame(paged);
  if (into) {
    if (dropped) {
      // The frame that takes the picture is the selection afterwards, as
      // a minted one is; an importer reads it to know where to go.
      const ids = await paged.client.setElementSelection([into], "replace");
      paged.selection.setElementSelection(ids);
      paged.selection.setElementGeometry(
        await paged.client.elementGeometry(ids),
      );
    }
    return (await fill(into)) ? { applied: true, createdId: into } : REFUSED;
  }

  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const maxW = target.rect.w * PLACE_IMAGE_MAX_PAGE_FRACTION;
  const maxH = target.rect.h * PLACE_IMAGE_MAX_PAGE_FRACTION;
  const scale = Math.min(1, maxW / size.width, maxH / size.height);
  const w = size.width * scale;
  const h = size.height * scale;
  const natural = size;

  // Ask where — unless the drop already said. Cancelling is an ordinary
  // answer — no report, exactly like cancelling the picker above. A drag
  // previews the frame it draws.
  const point = dropped?.at
    ? { clientX: dropped.at.clientX, clientY: dropped.at.clientY }
    : await awaitPlacementPoint(scopeOf(paged), {
        onDrag: (from, to) => {
          const a = to
            ? clientPointToDoc(paged, from.clientX, from.clientY)
            : null;
          const b = to ? clientPointToDoc(paged, to.clientX, to.clientY) : null;
          const box = a && b ? placeDragBox(a, b, natural) : null;
          const page = a
            ? (pageContaining(paged, a[0], a[1]) ?? target)
            : target;
          paged.overlaySignals.setToolPreview(
            box
              ? {
                  pageId: page.pageId,
                  rect: [
                    box.top - page.rect.y,
                    box.left - page.rect.x,
                    box.top - page.rect.y + box.h,
                    box.left - page.rect.x + box.w,
                  ],
                }
              : null,
          );
        },
      });
  if (!point) return REFUSED;

  const doc = clientPointToDoc(paged, point.clientX, point.clientY);
  const dragEnd = point.to
    ? clientPointToDoc(paged, point.to.clientX, point.to.clientY)
    : null;
  let landing = target;
  let bounds: [number, number, number, number];
  if (doc) {
    // Land on whichever page contains the click, so placing onto page 3
    // while page 1 is "current" does what it looks like it does.
    const hit = pageContaining(paged, doc[0], doc[1]);
    if (hit) landing = hit;
    const box = dragEnd ? placeDragBox(doc, dragEnd, natural) : null;
    if (box) {
      const left = box.left - landing.rect.x;
      const top = box.top - landing.rect.y;
      bounds = [top, left, top + box.h, left + box.w];
    } else {
      const left = doc[0] - landing.rect.x;
      const top = doc[1] - landing.rect.y;
      bounds = [top, left, top + h, left + w];
    }
  } else {
    // No viewport to measure against (the canvas is unmounted, or the
    // camera has no scale). Falling back to centring is right here: the
    // user asked to place and a refusal would discard the file they
    // already chose.
    bounds = centeredBoundsOn(landing.rect, w, h);
  }
  const frameReply = await mutateAndSelect(
    paged,
    { op: "insertFrame", args: { pageId: landing.pageId, bounds } },
    "placeImage(frame)",
    refusedTap(report, "Place image"),
  );
  const frame = outcomeOf(frameReply);
  if (!frame.applied || !frame.createdId) return REFUSED;
  if (!(await fill(frame.createdId))) {
    await rollBackFirstStep(paged);
    return REFUSED;
  }
  return frame;
}

/** Layout ▸ Add page — a fresh page AFTER the current one (the
 *  pages-list panel's `insertPage` shape; no master). */
export async function addPage(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Add page")) return REFUSED;
  const target = currentPageTarget(paged);
  const reply = await paged.client.mutate({
    op: "insertPage",
    args: { afterPageId: target?.pageId ?? null, masterId: null },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Add page", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

/** Engine ADR 1312 — lay the pages out as facing spreads (page 1 on the
 *  right, then left/right pairs) or as single pages: one undo step that
 *  keeps every item on its page. `facing` absent toggles what the document
 *  says now. */
export async function setFacingPages(
  paged: PagedEditor,
  report: InsertReport,
  facing?: boolean,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Facing pages")) return REFUSED;
  const next =
    facing ?? !((await paged.client.documentMeta()).facingPages ?? false);
  const reply = await paged.client.mutate({
    op: "setFacingPages",
    args: { facing: next },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Facing pages", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

/** The `{ facing }` payload of `paged.insert.facingPages`, or undefined. */
export function facingOf(payload: unknown): boolean | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const v = (payload as { facing?: unknown }).facing;
  return typeof v === "boolean" ? v : undefined;
}

// ------------------------------------------------------------ commands

/** The seven closures a host binds to the seven commands. Each
 *  receives the LIVE `PagedEditor` the registry materialises at
 *  invoke time — never captured state. */
export interface InsertCommandHandlers {
  textFrame: (paged: PagedEditor) => unknown | Promise<unknown>;
  rectangle: (paged: PagedEditor) => unknown | Promise<unknown>;
  ellipse: (paged: PagedEditor) => unknown | Promise<unknown>;
  line: (paged: PagedEditor) => unknown | Promise<unknown>;
  table: (paged: PagedEditor) => unknown | Promise<unknown>;
  /** `dropped`: a file dropped on the canvas and where (F-03). */
  placeImage: (
    paged: PagedEditor,
    dropped?: PlaceDropPayload,
  ) => unknown | Promise<unknown>;
  /** `{ prompt, aspect?, seed?, steps? }`: Generate Image into the
   *  selected frame or a new one (editor ADR 313). */
  generateImage: (
    paged: PagedEditor,
    payload?: unknown,
  ) => unknown | Promise<unknown>;
  newPage: (paged: PagedEditor) => unknown | Promise<unknown>;
  deletePage: (paged: PagedEditor) => unknown | Promise<unknown>;
  /** `facing` absent: toggle (engine ADR 1312). */
  facingPages: (
    paged: PagedEditor,
    facing?: boolean,
  ) => unknown | Promise<unknown>;
}

/** Build the insert command set. Same shape as `buildObjectCommands`
 *  so both register through one path in `CanvasAppIntegration`. */
export function buildInsertCommands(
  handlers: InsertCommandHandlers,
): CommandContribution[] {
  const cmd = (
    id: string,
    title: string,
    run: (paged: PagedEditor) => unknown | Promise<unknown>,
  ): CommandContribution => ({
    id,
    title,
    category: "Insert",
    when: insertApplies,
    applicability: commandNeeds("document", "outsideContext"),
    handler: (paged) => run(paged as PagedEditor),
  });
  return [
    cmd(PAGED_INSERT_TEXT_FRAME, t(M.insertTextFrame), handlers.textFrame),
    cmd(PAGED_INSERT_RECTANGLE, t(M.insertRectangle), handlers.rectangle),
    cmd(PAGED_INSERT_ELLIPSE, t(M.insertEllipse), handlers.ellipse),
    cmd(PAGED_INSERT_LINE, t(M.insertLine), handlers.line),
    cmd(PAGED_INSERT_TABLE, t(M.insertTable), handlers.table),
    cmd(PAGED_INSERT_DELETE_PAGE, t(M.deletePage), handlers.deletePage),
    {
      ...cmd(PAGED_INSERT_PLACE_IMAGE, t(M.placeImage), handlers.placeImage),
      handler: (paged, payload) =>
        handlers.placeImage(
          paged as PagedEditor,
          isPlaceDropPayload(payload) ? payload : undefined,
        ),
    },
    {
      ...cmd(
        PAGED_INSERT_GENERATE_IMAGE,
        t(M.generateImage),
        handlers.generateImage,
      ),
      handler: (paged, payload) =>
        handlers.generateImage(paged as PagedEditor, payload),
    },
    cmd(PAGED_INSERT_NEW_PAGE, t(M.addPage), handlers.newPage),
    {
      ...cmd(PAGED_INSERT_FACING_PAGES, t(M.facingPages), handlers.facingPages),
      category: "Layout",
      handler: (paged, payload) =>
        handlers.facingPages(paged as PagedEditor, facingOf(payload)),
    },
  ];
}

/** Menu projection. The five object inserts head the Object menu
 *  (group "insert", above the arrange/group blocks); "Place…" takes
 *  the File slot its `soon` seam held (order 40, group "place" —
 *  the seam in `cockpit-menus.ts` is retired by this layer, the
 *  honest-stub convention doing its job); "Add page" heads Layout.
 *  Each item carries the same `when` as its command so the menu greys
 *  where the palette hides. */
/** A host menu entry for a PLUGIN's command (today: the Data panels).
 *
 *  Gated on the command being REGISTERED, not on a hardcoded list of
 *  bundles: a build without paged.data shows no Data entry rather than a
 *  dead one, which is the tool-rail rule ("worse than an empty slot")
 *  applied to the menu.
 */
function pluginInsert(command: string) {
  return (state: unknown): boolean => {
    if (!insertApplies(state)) return false;
    const s = state as {
      registries?: { commands?: { list?: () => { id: string }[] } };
    } | null;
    const list = s?.registries?.commands?.list?.();
    return Array.isArray(list) && list.some((c) => c.id === command);
  };
}

/** The host's own entries that raise a PLUGIN's panels. Every in-tree
 *  bundle files its creation verbs through `contribute.menu()` itself (the
 *  host's courtesy `Object ▸ Insert …` entries for four of them, kept for a
 *  bundle on a host without the door, went in B3b), so what remains are
 *  the three `Data/…` rows: they raise PANELS through the registry-derived
 *  panel-show commands, which no plugin command supersedes. */
const PLUGIN_INSERT_ENTRIES: {
  path: string;
  command: string;
  order: number;
  icon?: string;
}[] = [
  // The three Data-menu entries raise the same panels the Data-mode
  // pills do, named as the panels are named. They were "Connect
  // source…", "Field mapping…" and "Generate pages…" — three names for
  // panels titled Data sources, Bindings and Dataset preview, the last
  // of which generates no pages.
  {
    path: "Data/Data sources…",
    command: "paged.panel.show.media.paged.data.panel.sources",
    order: 10,
  },
  {
    path: "Data/Bindings…",
    command: "paged.panel.show.media.paged.data.panel.bindings",
    order: 20,
  },

  {
    path: "Data/Dataset preview…",
    command: "paged.panel.show.media.paged.data.panel.dataset",
    order: 30,
  },
];

export const INSERT_MENU_ITEMS: MenuItemContribution[] = [
  // Not an insert — it rode in the plugin-courtesy table (group
  // "insert-plugin") for want of a home. Help's learning group is it.
  {
    path: "Help/Keyboard shortcuts",
    command: "paged.panel.show.paged.keyboard-shortcuts",
    order: 20,
    group: "learn",
  },
  {
    path: "Object/Insert text frame",
    command: PAGED_INSERT_TEXT_FRAME,
    icon: "tool-type",
    order: 1,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert rectangle",
    command: PAGED_INSERT_RECTANGLE,
    icon: "tool-rectangle",
    order: 2,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert ellipse",
    command: PAGED_INSERT_ELLIPSE,
    icon: "tool-ellipse",
    order: 3,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert line",
    command: PAGED_INSERT_LINE,
    icon: "tool-line",
    order: 4,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert table",
    command: PAGED_INSERT_TABLE,
    icon: "ui-grid-cols",
    order: 5,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "File/Place…",
    command: PAGED_INSERT_PLACE_IMAGE,
    icon: "tool-rectangleFrame",
    order: 40,
    group: "place",
    when: insertApplies,
  },
  {
    path: "Layout/Add page",
    command: PAGED_INSERT_NEW_PAGE,
    icon: "ui-plus",
    order: 5,
    group: "pages",
    when: insertApplies,
  },
  {
    path: "Layout/Delete page",
    command: PAGED_INSERT_DELETE_PAGE,
    icon: "ui-minus",
    order: 6,
    group: "pages",
    when: insertApplies,
  },
  ...PLUGIN_INSERT_ENTRIES.map((e) => ({
    path: e.path,
    command: e.command,
    order: e.order,
    group: "insert-plugin",
    when: pluginInsert(e.command),
    icon: e.icon,
  })),
];

/** Cmd+D — InDesign's Place. Both platform variants register, each a
 *  distinct key→command signature (INV-REG-3). Unguarded on purpose: a
 *  bundle binding the same chord under a `when` (paged.sheet's Fill down
 *  while a sheet frame is entered) wins while its guard holds — see
 *  `resolveBinding` — so Place is the chord's meaning everywhere else. */
export const INSERT_KEYBINDINGS: KeybindingContribution[] = [
  { key: "cmd+d", command: PAGED_INSERT_PLACE_IMAGE },
  { key: "ctrl+d", command: PAGED_INSERT_PLACE_IMAGE },
];

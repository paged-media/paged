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

// The canvas context menu's doors (ADR 232, UX audit F-27; the target-typed
// menus of the Direct Layout brief's 08.13–08.18, ./context-menus.ts).
//
// A right-click on the canvas opens the menu at the pointer instead of the
// browser's page menu. As in InDesign, the click selects what it lands on
// first when that is not already selected, so the menu acts on the item
// under the pointer. A click on an empty spot of a page opens that page's
// menu and leaves the selection alone; outside the pages, the view's.
// Shift+F10 and the context-menu key open it from the keyboard (the
// command `paged.edit.contextMenu`): at the text range for text, else at
// the selection's centre or the view's. Every opening, by either route,
// builds the menu for its own target: the rows and the objects under the
// point never carry over from the last one, and an opening overtaken by a
// newer one shows nothing.
//
// While a menu is open the document can change under it (another view, a
// script, a collaborator's edit): the chooser's objects are read again, an
// answer the document has moved past since is dropped (the brief's 07.09),
// and a menu whose selected objects are not all there any more closes
// before any of its actions runs (08.15).

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  CANVAS_POINTER,
  CONTEXT_MENU_ROOT,
  reservedContextTarget,
  CanvasContextMenu,
  FRAME_SURFACE_ATTR,
  closeCanvasContextMenu,
  editorRootOf,
  isCanvasContextMenuOpen,
  isEnabled,
  openCanvasContextMenu,
  ownsEvent,
  queryEditor,
  interactionCoordinatorOf,
  scoped,
  scopeOf,
  nearestPage,
  useEditorScope,
  useInteractionCoordinator,
  usePaged,
  type CommandContribution,
  type ContextMenuEntry,
  type KeybindingContribution,
  type PagedEditor,
  type PickableObject,
  PICK_PREVIEW,
  nextAbove,
  nextBelow,
  objectsOver,
  objectsUnder,
} from "@paged-media/shell";
import { transformBounds, type Affine } from "@paged-media/helpers";
import {
  docToViewport,
  onDocumentChange,
  viewportToDoc,
  type CanvasClient,
  type ElementId,
} from "@paged-media/client";

import { layoutPages } from "../ui/layout";
import {
  contextMenuFor,
  contextRows,
  rowsAfterBundle,
  type MenuChoices,
  type MenuTarget,
} from "./context-menus";
import { cellStyleChoices, styleChoices } from "./target-commands";
import { currentPageTarget } from "./insert/geometry";
import { pageFolioOf } from "../panels/pages/module/page-folios";
// The A1 letters alone: the package's index would bring the whole sheet
// host model into the first load.
import { columnLetters } from "@paged-media/sheet-host-model/a1";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.canvasContextMenu", {
  showContextMenu: "Show context menu",
  selectBelow: "Select next object below",
  selectAbove: "Select next object above",
  rectangle: "Rectangle",
  oval: "Ellipse",
  polygon: "Polygon",
  line: "Line",
  textFrame: "Text frame",
  group: "Group",
  item: "Item",
  locked: "Locked",
});

export const PAGED_EDIT_SELECT_BELOW = "paged.edit.selectBelow";
export const PAGED_EDIT_SELECT_ABOVE = "paged.edit.selectAbove";

export const PAGED_EDIT_CONTEXT_MENU = "paged.edit.contextMenu";

/** One selected object's rows (tests read it); an opening builds its own
 *  (`contextMenuFor`). */
export const CANVAS_CONTEXT_MENU: readonly ContextMenuEntry[] = contextRows({
  kind: "objects",
  count: 1,
});

const VIEWPORT = "[data-paged-viewport]";

/** The page under a client point, or the nearest one from the pasteboard
 *  (`onPage` false: objects lie there too), and the point in its space. */
function pagePointAt(
  paged: PagedEditor,
  viewport: Element,
  clientX: number,
  clientY: number,
): { pageId: string; point: [number, number]; onPage: boolean } | null {
  const handle = paged.document.handle;
  const cam = paged.camera.camera;
  if (!handle || handle.pageIds.length === 0 || !(cam.scale > 0)) return null;
  const r = viewport.getBoundingClientRect();
  const [x, y] = viewportToDoc(cam, clientX - r.left, clientY - r.top);
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  const near = nearestPage(rects, handle.pageIds, x, y);
  if (!near) return null;
  const [pageId, page] = near;
  const point: [number, number] = [x - page.x, y - page.y];
  const onPage =
    point[0] >= 0 && point[0] <= page.w && point[1] >= 0 && point[1] <= page.h;
  return { pageId, point, onPage };
}

/** What a click selects for a hit (canvas-panel's rule, ADR 235): the
 *  outermost group at the top level, the hit inside the entered group,
 *  the leaf with Direct Selection. */
function clickTarget(
  paged: PagedEditor,
  element: ElementId,
  chain: readonly string[],
): ElementId {
  const activeGroup = paged.selection.activeGroup ?? null;
  const direct = paged.tool.effectiveTool === "paged.tool.directSelect";
  if (direct || (activeGroup !== null && chain.includes(activeGroup)))
    return element;
  return chain.length > 0
    ? ({ kind: "group", id: chain[0] } as ElementId)
    : element;
}

/** Select `ids` and mirror them, as a click does. */
async function selectIds(paged: PagedEditor, ids: ElementId[]): Promise<void> {
  const applied = await paged.client.setElementSelection(ids, "replace");
  paged.selection.setElementSelection(applied);
  paged.selection.setElementGeometry(
    await paged.client.elementGeometry(applied),
  );
}

/** What a right-click on a page lands on. */
type Landing =
  | { kind: "stale" }
  | { kind: "empty" }
  | { kind: "text" }
  | { kind: "item"; selected: Selected | null };

/** The selection a right-click made, before the editor's mirror of it
 *  renders: its ids and their geometry. */
interface Selected {
  ids: readonly unknown[];
  geometry: readonly unknown[];
}

/** Select the page item under a page point unless it is selected —
 *  promoted to its group as a click would be (IC6) — and say what the
 *  click landed on: nothing (an empty spot), the text being edited, an
 *  item, or an answer a newer press overtook. */
async function selectUnder(
  paged: PagedEditor,
  at: { pageId: string; point: [number, number] },
): Promise<Landing> {
  // IC3 — the menu's answer applies only while no newer press, document or
  // context came first (the interaction specification's UXI-OWN-008).
  const interactions = interactionCoordinatorOf(scopeOf(paged));
  const token = interactions.token("context-menu");
  const reply = await paged.client.send({
    kind: "hitTest",
    payload: { pageId: at.pageId, docPoint: at.point, filter: "any" },
  });
  if (!interactions.confirm(token)) return { kind: "stale" };
  if (reply.kind !== "hitResult") return { kind: "empty" };
  const hit = reply.payload.element;
  if (!hit) return { kind: "empty" };
  // A right-click in the text being edited is about that text.
  if (
    paged.contentSelection.contentSelectionRef.current &&
    hit.kind === "textFrame"
  )
    return { kind: "text" };
  const element = clickTarget(paged, hit, reply.payload.groupChain ?? []);
  const key = JSON.stringify(element);
  if (paged.selection.elementSelection.some((s) => JSON.stringify(s) === key))
    return { kind: "item", selected: null };
  const ids = await paged.client.setElementSelection([element], "replace");
  if (!interactions.confirm(token)) return { kind: "stale" };
  const geometry = await paged.client.elementGeometry(ids);
  paged.selection.setElementSelection(ids);
  paged.selection.setElementGeometry(geometry);
  return { kind: "item", selected: { ids, geometry } };
}

/** The target the selection gives: the text or cell being edited, a
 *  single picture frame, the selected objects; with nothing selected, the
 *  page in view (null off every page). */
export function selectionTarget(
  paged: PagedEditor,
  selected: Selected | null = null,
): MenuTarget | null {
  const text = paged.contentSelection.contentSelectionRef.current as {
    cell?: { row: number; col: number } | null;
  } | null;
  if (text?.cell)
    return {
      kind: "cell",
      row: text.cell.row + 1,
      column: columnLetters(text.cell.col),
    };
  if (text) return { kind: "text" };
  const ids = selected?.ids ?? paged.selection.elementSelection;
  const geometry = selected?.geometry ?? paged.selection.elementGeometry;
  if (ids.length === 1) {
    const first = geometry[0] as { hasImage?: boolean } | undefined;
    if (first?.hasImage === true) return { kind: "picture" };
  }
  if (ids.length > 0) return { kind: "objects", count: ids.length };
  const page = currentPageTarget(paged);
  if (!page || !paged.document.handle) return null;
  return pageTarget(paged, page.pageId);
}

/** The menu for a page spot: the page's own (the selection is ignored),
 *  named by its folio as the document labels it (08.17). */
function pageTarget(paged: PagedEditor, pageId: string): MenuTarget {
  return { kind: "page", pageId, page: pageFolioOf(paged, pageId) };
}

/** Where Shift+F10 opens a text menu: below the start of the range (or
 *  at the caret), so the menu leaves the text it is about in view. Answers
 *  the line's foot and its top: the menu opens under the line, and above
 *  it only without room below, never over it. */
function textAnchor(paged: PagedEditor): [number, number, number] | null {
  const viewport = queryEditor(editorRootOf(scopeOf(paged)), VIEWPORT);
  const r = viewport?.getBoundingClientRect();
  const handle = paged.document.handle;
  const { selectionRects, caret } = paged.contentSelection;
  const first = selectionRects[0];
  const at = first
    ? {
        pageId: first.pageId,
        x: first.leftPt,
        top: first.topPt,
        y: first.topPt + first.heightPt,
      }
    : caret
      ? {
          pageId: caret.pageId,
          x: caret.xPt,
          top: caret.topPt,
          y: caret.topPt + caret.heightPt,
        }
      : null;
  if (!r || !handle || !at) return null;
  const i = handle.pageIds.map(String).indexOf(String(at.pageId));
  if (i < 0) return null;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  const [vx, vy] = docToViewport(
    paged.camera.camera,
    rects[i]!.x + at.x,
    rects[i]!.y + at.y,
  );
  const [, vTop] = docToViewport(
    paged.camera.camera,
    rects[i]!.x + at.x,
    rects[i]!.y + at.top,
  );
  return [r.left + vx, r.top + vy, r.top + vTop];
}

/** Where the keyboard opens the menu: the selection's centre on screen,
 *  else the view's. */
function keyboardPoint(paged: PagedEditor): [number, number] {
  const viewport = queryEditor(editorRootOf(scopeOf(paged)), VIEWPORT);
  const r = viewport?.getBoundingClientRect();
  if (!r) return [window.innerWidth / 2, window.innerHeight / 2];
  const geo = paged.selection.elementGeometry;
  const handle = paged.document.handle;
  if (geo.length > 0 && handle) {
    const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
    const g = geo[0] as unknown as {
      pageId: string;
      bounds: [number, number, number, number];
    };
    const i = handle.pageIds.indexOf(g.pageId);
    if (i >= 0) {
      const [vx, vy] = docToViewport(
        paged.camera.camera,
        rects[i].x + (g.bounds[1] + g.bounds[3]) / 2,
        rects[i].y + (g.bounds[0] + g.bounds[2]) / 2,
      );
      return [r.left + vx, r.top + vy];
    }
  }
  return [r.left + r.width / 2, r.top + r.height / 2];
}

/** The keyboard's way in, per editor: the host mounted in it, which builds
 *  the menu for the keyboard's target before it opens. */
const KEYBOARD_OPENER = scoped("canvasContextMenuKeyboard", () => ({
  open: null as (() => void) | null,
}));

export const CANVAS_CONTEXT_MENU_COMMAND: CommandContribution = {
  id: PAGED_EDIT_CONTEXT_MENU,
  get title() {
    return t(M.showContextMenu);
  },
  category: "Edit",
  handler: (paged) => {
    const scope = scopeOf(paged);
    const open = scope.get(KEYBOARD_OPENER).open;
    if (open) {
      open();
      return;
    }
    const [x, y] = keyboardPoint(paged as PagedEditor);
    openCanvasContextMenu(scope, x, y);
  },
};

type Box = [number, number, number, number];

/** The page-local box around `items` on the first one's page. Pure. */
export function unionBox(
  items: ReadonlyArray<{
    pageId?: string | null;
    bounds: readonly number[];
    itemTransform?: readonly number[] | null;
  }>,
): { pageId: string; box: Box } | null {
  const first = items.find((g) => g.pageId != null);
  if (!first) return null;
  let box: Box | null = null;
  for (const g of items) {
    if (g.pageId !== first.pageId) continue;
    const b = transformBounds(
      [...g.bounds] as Box,
      (g.itemTransform as Affine | null | undefined) ?? null,
    ) as Box;
    box = box
      ? [
          Math.min(box[0], b[0]),
          Math.min(box[1], b[1]),
          Math.max(box[2], b[2]),
          Math.max(box[3], b[3]),
        ]
      : b;
  }
  return box ? { pageId: String(first.pageId), box } : null;
}

/** The stack the cycle steps through, topmost first: the objects under
 *  the pointer when it is over a page (IC6); from the keyboard, with no
 *  pointer on the canvas, the objects that overlap the selection's box
 *  (editor ADR "An accessible object tree", `UXI-A11Y-008`). A pointer off
 *  the pages, or nothing selected and no pointer: nothing to step through. */
async function cycleStack(editor: PagedEditor): Promise<ElementId[]> {
  const group = editor.selection.activeGroup ?? null;
  const pointer = scopeOf(editor).get(CANVAS_POINTER).get();
  if (pointer) {
    if (!pointer.pageId || !pointer.pagePoint) return [];
    return objectsUnder(
      editor.client,
      pointer.pageId,
      pointer.pagePoint,
      group,
    );
  }
  const selection = editor.selection.elementSelection;
  if (selection.length === 0) return [];
  const area = unionBox(await editor.client.elementGeometry([...selection]));
  return area ? objectsOver(editor.client, area.pageId, area.box, group) : [];
}

/** IC6 (`UXI-HIT-006`) — the next object below the selection at the
 *  pointer, wrapping to the topmost: what lies under the topmost item is
 *  reached by the user's explicit choice, never by the default click.
 *  From the keyboard (⌥⌘[) it steps through the objects stacked where the
 *  selection is. */
export const SELECT_BELOW_COMMAND: CommandContribution = {
  id: PAGED_EDIT_SELECT_BELOW,
  get title() {
    return t(M.selectBelow);
  },
  category: "Edit",
  handler: async (paged) => {
    const editor = paged as PagedEditor;
    const next = nextBelow(
      await cycleStack(editor),
      editor.selection.elementSelection,
    );
    if (next) await selectIds(editor, [next]);
  },
};

/** The next object above, wrapping to the bottommost (⌥⌘]). */
export const SELECT_ABOVE_COMMAND: CommandContribution = {
  id: PAGED_EDIT_SELECT_ABOVE,
  get title() {
    return t(M.selectAbove);
  },
  category: "Edit",
  handler: async (paged) => {
    const editor = paged as PagedEditor;
    const next = nextAbove(
      await cycleStack(editor),
      editor.selection.elementSelection,
    );
    if (next) await selectIds(editor, [next]);
  },
};

/** The type of an item, in words (the object picker's rows). */
function kindLabel(kind: string): string {
  switch (kind) {
    case "rectangle":
      return t(M.rectangle);
    case "oval":
      return t(M.oval);
    case "polygon":
      return t(M.polygon);
    case "graphicLine":
      return t(M.line);
    case "textFrame":
      return t(M.textFrame);
    case "group":
      return t(M.group);
    default:
      return t(M.item);
  }
}

/** The objects under a page point, front to back, for the chooser (the
 *  brief's 07.09): each by its name, its layer and its type, or "Locked"
 *  ("Headline · Type · Text frame"). An answer a newer press or document
 *  change overtook is null (UXI-OWN-008). */
async function pickablesAt(
  paged: PagedEditor,
  at: { pageId: string; point: [number, number] },
): Promise<PickableObject[] | null> {
  const interactions = interactionCoordinatorOf(scopeOf(paged));
  const token = interactions.token("context-menu");
  const stack = await objectsUnder(
    paged.client,
    at.pageId,
    at.point,
    paged.selection.activeGroup ?? null,
  );
  const layers = new Map<string, string>();
  try {
    for (const l of await paged.client.layers())
      if (l.name) layers.set(String(l.selfId), l.name);
  } catch {
    // No layers to name: the rows say name and type.
  }
  const rows = await Promise.all(
    stack.map(async (id, i) => {
      const props = await paged.client.elementProperties(id).catch(() => null);
      const item = describeItem(props?.entries ?? []);
      return {
        id,
        label: pickLabel({
          name: item.name ?? `${kindLabel(id.kind)} ${i + 1}`,
          layer: item.layerId ? (layers.get(item.layerId) ?? null) : null,
          kind: kindLabel(id.kind),
          locked: item.locked,
        }),
      };
    }),
  );
  return interactions.confirm(token) ? rows : null;
}

/** An item's name, layer and lock, from its property snapshot. */
export function describeItem(
  entries: ReadonlyArray<{ path: string; value?: unknown }>,
): { name: string | null; layerId: string | null; locked: boolean } {
  const text = (path: string) => {
    const v = entries.find((e) => e.path === path)?.value as
      { type?: string; value?: unknown } | undefined;
    return v?.type === "text" && typeof v.value === "string" && v.value
      ? v.value
      : null;
  };
  const locked = entries.find((e) => e.path === "elementLocked")?.value as
    { value?: unknown } | undefined;
  return {
    name: text("itemName"),
    layerId: text("itemLayer"),
    locked: locked?.value === true,
  };
}

/** "Headline · Type · Text frame", "Page number · Folio · Locked". */
export function pickLabel(item: {
  name: string;
  layer: string | null;
  kind: string;
  locked: boolean;
}): string {
  return [item.name, item.layer, item.locked ? t(M.locked) : item.kind]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

/** Select a chosen object if it is still under the point: the chooser's
 *  id is resolved again as the user commits, so a change since the menu
 *  opened (a delete, an undo) never selects something else. */
async function pickAgain(
  paged: PagedEditor,
  at: { pageId: string; point: [number, number] } | null,
  id: ElementId,
): Promise<void> {
  if (!at) return;
  const stack = await objectsUnder(
    paged.client,
    at.pageId,
    at.point,
    paged.selection.activeGroup ?? null,
  );
  const key = JSON.stringify(id);
  const live = stack.find((s) => JSON.stringify(s) === key);
  if (live) await selectIds(paged, [live]);
}

export const CANVAS_CONTEXT_MENU_KEYBINDINGS: KeybindingContribution[] = [
  { key: "shift+f10", command: PAGED_EDIT_CONTEXT_MENU },
  { key: "contextmenu", command: PAGED_EDIT_CONTEXT_MENU },
];

/** The right-click rows inside a frame surface: the bundle's for the active
 *  edit context, menu items under `Context/…` whose `when` holds
 *  (extensions ADR 334), then the host's that apply in there and the bundle
 *  has not, in the order of an object's menu (ADR 1242 §3 as amended). The label is the path's last segment. A row under
 *  a reserved `Context/<target>/…` (editor ADR 1248) is not the frame's: it
 *  waits for the target-typed menus. */
export function frameSurfaceRows(paged: PagedEditor): ContextMenuEntry[] {
  const registries = (
    paged as unknown as {
      registries?: {
        menus?: {
          list(): Array<{
            path: string;
            command: string;
            group?: string;
            order?: number;
            when?: unknown;
          }>;
        };
        commands?: { applicability?(id: string): { state: string } };
      };
    }
  ).registries;
  const menus = registries?.menus;
  if (!menus) return [];
  const all = menus.list();
  const lastOf = (path: string) => path.split("/").filter(Boolean).at(-1)!;
  const own = all
    .filter(
      (m) =>
        m.path.startsWith(`${CONTEXT_MENU_ROOT}/`) &&
        reservedContextTarget(m.path) === null &&
        isEnabled(m.when as never, () => paged),
    )
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
    .map((m): ContextMenuEntry => ({
      command: m.command,
      group: m.group ?? "default",
      label: lastOf(m.path),
    }));
  // A command is called what its row in the menu bar is.
  const bar = all.filter((m) => !m.path.startsWith(`${CONTEXT_MENU_ROOT}/`));
  const nameOf = (command: string) => {
    const item = bar.find((m) => m.command === command);
    return item ? lastOf(item.path) : undefined;
  };
  return own.concat(
    rowsAfterBundle(
      new Set(own.map((r) => r.label!)),
      nameOf,
      (command) =>
        (registries.commands?.applicability?.(command).state ?? "here") ===
        "here",
    ),
  );
}

/** What one opening of the menu shows. */
interface Opening {
  entries: readonly ContextMenuEntry[];
  objects: readonly PickableObject[];
  /** The page point the objects are under (re-resolved on a pick). */
  at: { pageId: string; point: [number, number] } | null;
  /** The selected objects the rows act on, for an objects' or a
   *  picture's menu (null for text, a cell, a page, the pasteboard): the
   *  menu's target identity (08.15). */
  target?: readonly ElementId[] | null;
}

const idKey = (id: ElementId) => JSON.stringify(id);

/** Whether `now` is the selection `target` names, in any order. */
export function sameObjects(
  target: readonly ElementId[],
  now: readonly ElementId[],
): boolean {
  if (target.length !== now.length) return false;
  const keys = new Set(now.map(idKey));
  return target.every((id) => keys.has(idKey(id)));
}

/** Whether every object of `target` is still in the document. */
async function allThere(
  client: Pick<CanvasClient, "elementGeometry">,
  target: readonly ElementId[],
): Promise<boolean> {
  try {
    const found = new Set(
      (await client.elementGeometry([...target])).map((g) => idKey(g.id)),
    );
    return target.every((id) => found.has(idKey(id)));
  } catch {
    // An unreadable object is not one an action may run on.
    return false;
  }
}

/** The selected objects a target's rows act on: the objects' and the
 *  picture's menus; null for the others. */
function objectsOf(
  target: MenuTarget,
  selection: readonly ElementId[],
): readonly ElementId[] | null {
  return target.kind === "objects" || target.kind === "picture"
    ? [...selection]
    : null;
}

/** The document's styles a target's menu offers (Apply style ›, Apply
 *  cell style ›), read as it opens; none for the other targets. */
async function choicesFor(
  paged: PagedEditor,
  target: MenuTarget,
): Promise<MenuChoices> {
  if (target.kind === "text") {
    const [paragraph, character] = await Promise.all([
      styleChoices(paged.client, "paragraph"),
      styleChoices(paged.client, "character"),
    ]);
    return { styles: [...paragraph, ...character] };
  }
  if (target.kind === "cell")
    return { cellStyles: await cellStyleChoices(paged.client) };
  return {};
}

/** The right-click door, the keyboard's, and the menu itself. Render
 *  inside PagedShell. */
export function CanvasContextMenuHost() {
  const paged = usePaged();
  const scope = useEditorScope();
  const interactions = useInteractionCoordinator();
  const [shown, setShown] = useState<Opening>({
    entries: CANVAS_CONTEXT_MENU,
    objects: [],
    at: null,
  });
  // The live editor for the document listener (ADR 229: written in a
  // layout effect, read in the event), and what the open menu shows.
  const pagedRef = useRef(paged);
  const shownRef = useRef(shown);
  useLayoutEffect(() => {
    pagedRef.current = paged;
    shownRef.current = shown;
  });
  // The open menu's objects went while it was open (08.15).
  const gone = useRef(false);
  // The openings begun so far: one still resolving its target (a hit test,
  // the objects under the pointer) shows nothing once a newer one began.
  const openings = useRef(0);
  useEffect(() => {
    // Every opening replaces the rows, the chooser and its point, so
    // nothing of the last one stays: a frame surface's rows, or the objects
    // under an earlier pointer, offered again over another target.
    const show = (
      opening: number,
      next: Opening,
      x: number,
      y: number,
      lineTop?: number,
    ) => {
      if (opening !== openings.current) return;
      gone.current = false;
      setShown(next);
      openCanvasContextMenu(scope, x, y, lineTop);
    };
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const viewport = target?.closest?.(VIEWPORT);
      // This editor's viewport only: a page may hold two.
      if (!viewport || !ownsEvent(editorRootOf(scope), e)) return;
      e.preventDefault();
      // The right button during a drag opens nothing: its rows would act on
      // what the drag is changing. (A long press opens one while its touch
      // is still down, which is no drag.)
      if (interactions.current()?.phase === "previewing") return;
      const opening = ++openings.current;
      const { clientX, clientY } = e;
      const editor = pagedRef.current;
      // Inside a frame surface: its bundle's rows, and no page-item hit
      // test (the surface already chose what the right-click is about).
      if (target?.closest?.(`[${FRAME_SURFACE_ATTR}]`)) {
        const rows = frameSurfaceRows(editor);
        if (rows.length === 0) return;
        show(
          opening,
          { entries: rows, objects: [], at: null },
          clientX,
          clientY,
        );
        return;
      }
      const at = pagePointAt(editor, viewport, clientX, clientY);
      // No page: the pasteboard's menu, the view only (08.18).
      if (!at) {
        show(
          opening,
          {
            entries: contextMenuFor(editor, { kind: "pasteboard" }),
            objects: [],
            at: null,
          },
          clientX,
          clientY,
        );
        return;
      }
      void (async () => {
        const landing = await selectUnder(editor, at).catch((): Landing => ({
          kind: "empty",
        }));
        if (landing.kind === "stale") return;
        // An empty spot of a page: that page's menu, whatever is selected
        // (08.17); of the pasteboard, the pasteboard's (08.18).
        if (landing.kind === "empty") {
          show(
            opening,
            {
              entries: contextMenuFor(
                editor,
                at.onPage
                  ? pageTarget(editor, at.pageId)
                  : { kind: "pasteboard" },
              ),
              objects: [],
              at: null,
            },
            clientX,
            clientY,
          );
          return;
        }
        const menuTarget = selectionTarget(
          editor,
          landing.kind === "item" ? landing.selected : null,
        ) ?? { kind: "pasteboard" };
        const objects =
          menuTarget.kind === "objects" || menuTarget.kind === "picture"
            ? await pickablesAt(editor, at).catch(() => [])
            : [];
        // Overtaken while the objects were read: nothing of it shows.
        if (objects === null) return;
        const choices = await choicesFor(editor, menuTarget);
        show(
          opening,
          {
            entries: contextMenuFor(editor, menuTarget, choices),
            objects,
            at,
            target: objectsOf(
              menuTarget,
              landing.kind === "item" && landing.selected
                ? (landing.selected.ids as ElementId[])
                : editor.selection.elementSelection,
            ),
          },
          clientX,
          clientY,
        );
      })();
    };
    // Shift+F10 and the context-menu key: the keyboard's target is the
    // frame surface that holds the focus, else the text range (the menu
    // opens below it), else the selection, else the page in view. It has
    // no point on the canvas, so no objects under one (the stacking
    // commands step through overlaps from the keyboard).
    const fromKeyboard = () => {
      const opening = ++openings.current;
      const editor = pagedRef.current;
      const focused = document.activeElement;
      const viewport = queryEditor(editorRootOf(scope), VIEWPORT);
      const inSurface =
        !!focused &&
        !!viewport?.contains(focused) &&
        !!focused.closest(`[${FRAME_SURFACE_ATTR}]`);
      if (inSurface) {
        const rows = frameSurfaceRows(editor);
        if (rows.length === 0) return;
        const [x, y] = keyboardPoint(editor);
        show(opening, { entries: rows, objects: [], at: null }, x, y);
        return;
      }
      const menuTarget = selectionTarget(editor) ?? { kind: "pasteboard" };
      const line =
        menuTarget.kind === "text" || menuTarget.kind === "cell"
          ? textAnchor(editor)
          : null;
      const [x, y] = line ?? keyboardPoint(editor);
      const open = (choices: MenuChoices) =>
        show(
          opening,
          {
            entries: contextMenuFor(editor, menuTarget, choices),
            objects: [],
            at: null,
            target: objectsOf(menuTarget, editor.selection.elementSelection),
          },
          x,
          y,
          line?.[2],
        );
      // Text and cells read the document's styles first; the rest open now.
      if (menuTarget.kind === "text" || menuTarget.kind === "cell")
        void choicesFor(editor, menuTarget).then(open, () => open({}));
      else open({});
    };
    // The document changed while a menu is open: read the chooser's
    // objects again (07.09), and close a menu whose objects went (08.15).
    // An answer is dropped when a newer opening began or the document moved
    // on again before it came (that change reads again itself).
    const onChange = () => {
      if (!isCanvasContextMenuOpen(scope)) return;
      const opening = openings.current;
      const editor = pagedRef.current;
      const now = shownRef.current;
      const at = editor.client.documentRevision;
      const current = () =>
        opening === openings.current &&
        isCanvasContextMenuOpen(scope) &&
        editor.client.isCurrent(at);
      if (now.target && now.target.length > 0) {
        const target = now.target;
        void allThere(editor.client, target).then((there) => {
          if (there || opening !== openings.current) return;
          gone.current = true;
          closeCanvasContextMenu(scope);
        });
      }
      if (now.at && now.objects.length > 0) {
        const point = now.at;
        void pickablesAt(editor, point)
          .catch(() => null)
          .then((objects) => {
            if (objects === null || !current()) return;
            setShown((s) => (s === now ? { ...s, objects } : s));
          });
      }
    };
    const offChange = onDocumentChange(pagedRef.current.client, onChange);
    const keyboard = scope.get(KEYBOARD_OPENER);
    keyboard.open = fromKeyboard;
    document.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      offChange();
      document.removeEventListener("contextmenu", onContextMenu, true);
      if (keyboard.open === fromKeyboard) keyboard.open = null;
    };
  }, [scope, interactions]);
  const preview = scope.get(PICK_PREVIEW);
  return (
    <CanvasContextMenu
      entries={shown.entries}
      objects={shown.objects}
      isStale={() => {
        const target = shownRef.current.target;
        if (!target) return false;
        return (
          gone.current ||
          !sameObjects(target, pagedRef.current.selection.elementSelection)
        );
      }}
      onPreview={(id) => preview.set(id)}
      onPick={(id) =>
        void pickAgain(pagedRef.current, shown.at, id).catch(() => {})
      }
    />
  );
}

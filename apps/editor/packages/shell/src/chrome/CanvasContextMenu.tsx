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

// The canvas context menu (ADR 232, UX audit F-27): the frequent commands
// at the pointer, fed by the command registry. Each row is a COMMAND: its
// title, its `when` (the same predicate the Edit and Object menus grey on,
// evaluated against the live editor) and its chord from the keybinding
// registry. A row whose command is not registered is left out, so a solo
// profile or a missing bundle never shows a dead entry.
//
// Opened with `openCanvasContextMenu(scope, x, y)` (the app's right-click and
// Shift+F10 / the context-menu key); Radix's menu gives it the roles,
// focus and keys (arrows, Enter, Escape, typeahead).

import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type { ElementId } from "@paged-media/client";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  createValueStore,
  documentScoped,
  useEditorScope,
  type EditorScope,
} from "../state/editor-scope";
import { useOptionalPaged } from "../state/paged-editor";
import { focusReturnOf, useFocusReturn } from "../focus/focus-return";
import { useRegistries } from "../state/registries-context";
import { useRegistryView } from "../state/live";
import { entryApplicability } from "../registries/types";
import { nativeKey, prettyKey } from "./menu/accelerators";
import { WhyNote, whyIdOf } from "./menu/why";
import {
  contextMenuPlacement,
  type ContextMenuAt,
} from "./context-menu-placement";
import { CONTEXT_MENU } from "./messages";
import { useStrings } from "@paged-media/strings";

/** One row: a command, in a group (a separator between groups). */
export interface ContextMenuEntry {
  command: string;
  group: string;
  /** The row's label; the command's title when absent. */
  label?: string;
  /** What the command runs on, when the menu's target names it (the page
   *  under the pointer for an empty page's rows: "Add page after 7…"). */
  payload?: unknown;
  /** The submenu the row sits in (Arrange ›, Insert ›), by its label;
   *  consecutive rows with one submenu make one. */
  submenu?: string;
  /** Checked state, a check box row: the menu bar's own state for the
   *  command (View's toggles), or "mixed". */
  checked?: boolean | "mixed";
}

/** The context menu's name with the focus-return service. */
const CONTEXT_MENU_SURFACE = "canvasContextMenu";

/** Where the menu is open (client space), per editor; null: closed. */
const MENU_AT = documentScoped("canvasContextMenu", () =>
  createValueStore<ContextMenuAt | null>(null),
);

/** Open `scope`'s context menu at a client-space point. `lineTop`: it is
 *  opened under a line of text whose foot is `y` (Shift+F10 in text), so
 *  it opens below the line and never over it (`context-menu-placement.ts`). */
export function openCanvasContextMenu(
  scope: EditorScope,
  x: number,
  y: number,
  lineTop?: number,
): void {
  // Where focus is now is where it goes back to (ADR 1206); a menu moved to
  // a new point keeps the opener it was opened from.
  if (scope.get(MENU_AT).get() === null)
    focusReturnOf(scope).open(CONTEXT_MENU_SURFACE);
  scope.get(MENU_AT).set(lineTop === undefined ? { x, y } : { x, y, lineTop });
}

/** Close it (no-op when closed). */
export function closeCanvasContextMenu(scope: EditorScope): void {
  scope.get(MENU_AT).set(null);
}

/** Whether `scope`'s context menu is open. */
export function isCanvasContextMenuOpen(scope: EditorScope): boolean {
  return scope.get(MENU_AT).get() !== null;
}

/** One object of the picker (IC6; the brief's 07.09): what is under the
 *  point, front to back, by its name, its layer and its type or lock
 *  ("Headline · Type · Text frame"). */
export interface PickableObject {
  id: ElementId;
  label: string;
}

const pickKey = (id: ElementId) =>
  `${id.kind}:${String((id as { id?: unknown }).id)}`;

/** Rows grouped into their submenus, in order: a run of rows with one
 *  `submenu` is one item (a change of group inside it draws a line). */
type Item<R> = { row: R } | { submenu: string; group: string; rows: R[] };

export function itemsOf<R extends { submenu?: string; group: string }>(
  rows: readonly R[],
): Item<R>[] {
  const items: Item<R>[] = [];
  for (const row of rows) {
    const last = items.at(-1);
    if (
      row.submenu &&
      last &&
      "submenu" in last &&
      last.submenu === row.submenu
    )
      last.rows.push(row);
    else if (row.submenu)
      items.push({ submenu: row.submenu, group: row.group, rows: [row] });
    else items.push({ row });
  }
  return items;
}

/** The height `menu` takes with every row in view, whatever it is held to;
 *  0 before it is drawn. Followed while its rows change. */
function useRowsHeight(menu: HTMLElement | null): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!menu || typeof ResizeObserver === "undefined") return;
    const read = () =>
      setHeight(menu.scrollHeight + menu.offsetHeight - menu.clientHeight);
    const size = new ResizeObserver(read);
    const rows = new MutationObserver(read);
    size.observe(menu);
    rows.observe(menu, { childList: true });
    return () => {
      size.disconnect();
      rows.disconnect();
    };
  }, [menu]);
  return menu ? height : 0;
}

export function CanvasContextMenu({
  entries,
  objects = [],
  onPick,
  onPreview,
  isStale,
}: {
  entries: readonly ContextMenuEntry[];
  /** The objects under the point the menu was opened at (`UXI-HIT-006`):
   *  Select object here ▸ one of them. Two or more offer the chooser. The
   *  host hands in a new list when the document changes while it is open
   *  (the brief's 07.09): a row whose object went leaves, and the focus it
   *  held goes back to the chooser, never to the row that took its place. */
  objects?: readonly PickableObject[];
  onPick?: (id: ElementId) => void;
  /** The object the chooser's focus is on (outlined on the page), or
   *  null as the focus leaves the chooser. */
  onPreview?: (id: ElementId | null) => void;
  /** Whether what the menu was opened for changed since (an object of the
   *  selection gone, the selection replaced): a row chosen then closes the
   *  menu and runs nothing (the brief's 08.15). */
  isStale?: () => boolean;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const focusReturn = useFocusReturn();
  const store = scope.get(MENU_AT);
  const point = useSyncExternalStore(store.subscribe, store.get, store.get);
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const keybindings = useRegistryView(registries.keybindings);
  const paged = useOptionalPaged();
  const features = useRegistryView(registries.features);
  // The chooser's list, and the object its focus is on (07.09).
  const chooser = useRef<HTMLDivElement | null>(null);
  const focusedPick = useRef<string | null>(null);
  useLayoutEffect(() => {
    const key = focusedPick.current;
    if (key === null || objects.some((o) => pickKey(o.id) === key)) return;
    // The focused object left the results: the focus goes back to the
    // list itself, so Enter picks nothing until the user moves again, and
    // the outline of what went is taken off the page.
    focusedPick.current = null;
    onPreview?.(null);
    chooser.current?.focus();
  }, [objects, onPreview]);
  // The menu is placed by the height of all its rows, once they are drawn
  // (`context-menu-placement.ts`).
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const menuHeight = useRowsHeight(menu);
  if (!point || !features.allows("chrome", "context-menu")) return null;
  const keys = new Map<string, string[]>();
  for (const b of keybindings.list()) {
    const list = keys.get(b.command);
    if (list) list.push(b.key);
    else keys.set(b.command, [b.key]);
  }
  const rows = entries.flatMap((e) => {
    const cmd = commands.get(e.command);
    // Not offered (a feature): not in the menu at all.
    if (!cmd || commands.offered?.(e.command) === false) return [];
    const chord = keys.get(e.command);
    // ADR 1218 — a row applies as the menu bar's does (the command's
    // `when` and its applicability), and one that does not apply here
    // says why (its tooltip, and focusable so the keyboard can read it).
    const verdict = entryApplicability(
      undefined,
      e.command,
      commands,
      () => paged,
    );
    const enabled = verdict.state === "here";
    const why = enabled ? null : (verdict.reason ?? null);
    return [
      {
        ...e,
        title: e.label ?? cmd.title,
        enabled,
        why,
        chord: chord ? prettyKey(nativeKey(chord)) : null,
      },
    ];
  });
  type Row = (typeof rows)[number];
  const items = itemsOf(rows);
  const run = (r: Row) => {
    closeCanvasContextMenu(scope);
    onPreview?.(null);
    // 08.15 — the target changed while the menu was open: the action it
    // offered is stale, so the menu closes without it.
    if (isStale?.()) return;
    void (r.payload === undefined
      ? registries.commands.invoke(r.command)
      : registries.commands.invoke(r.command, r.payload));
  };
  // A greyed row with a reason stays focusable (aria-disabled), is
  // described by the reason (a DOM note, §32) and runs nothing; one
  // without is the menu's disabled.
  const whyId = (r: Row) => whyIdOf("context", `${r.command}:${r.title}`);
  const greyed = (r: Row) =>
    r.enabled
      ? { disabled: false }
      : r.why
        ? {
            "aria-describedby": whyId(r),
            "aria-disabled": true as const,
            "data-disabled": "",
            "data-why": r.why,
            title: r.why,
            className: "data-[disabled]:pointer-events-auto",
          }
        : { disabled: true };
  const choose = (r: Row) => (e: Event) => {
    if (r.enabled) run(r);
    else e.preventDefault();
  };
  const renderRow = (r: Row) => (
    <Fragment key={`${r.command}:${r.title}`}>
      {r.checked === undefined ? (
        <DropdownMenuItem
          {...greyed(r)}
          data-command={r.command}
          onSelect={choose(r)}
        >
          {r.title}
          {r.chord && <DropdownMenuShortcut>{r.chord}</DropdownMenuShortcut>}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuCheckboxItem
          {...greyed(r)}
          data-command={r.command}
          checked={r.checked === "mixed" ? "indeterminate" : r.checked}
          onSelect={choose(r)}
        >
          {r.title}
          {r.chord && <DropdownMenuShortcut>{r.chord}</DropdownMenuShortcut>}
        </DropdownMenuCheckboxItem>
      )}
      {!r.enabled && r.why && <WhyNote id={whyId(r)} text={r.why} />}
    </Fragment>
  );
  const groupOf = (item: Item<Row>) =>
    "submenu" in item ? item.group : item.row.group;
  const place = contextMenuPlacement(point, window.innerHeight, menuHeight);
  return (
    <DropdownMenu
      open
      modal
      onOpenChange={(open) => {
        if (!open) closeCanvasContextMenu(scope);
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{
            position: "fixed",
            left: point.x,
            top: place.top,
            width: 0,
            height: place.height,
          }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={setMenu}
        align="start"
        side={place.side ?? "bottom"}
        sideOffset={place.offset ?? 0}
        aria-label={strings.t(CONTEXT_MENU.label)}
        data-testid="canvas-context-menu"
        className="min-w-[13rem]"
        // Held below its line, or taller than the window, the menu scrolls.
        style={
          place.maxHeight === undefined
            ? undefined
            : { maxHeight: place.maxHeight }
        }
        // ADR 1206 — focus goes back to where it was as the menu opened
        // (the canvas, the caret), not to the hidden anchor Radix picks.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onPreview?.(null);
          focusReturn.close(CONTEXT_MENU_SURFACE);
        }}
      >
        {objects.length > 1 && onPick ? (
          <>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger data-object-picker="">
                {strings.t(CONTEXT_MENU.selectHere)}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                ref={chooser}
                aria-label={strings.t(CONTEXT_MENU.selectHere)}
                data-object-chooser=""
                onPointerLeave={() => onPreview?.(null)}
              >
                <DropdownMenuLabel data-object-picker-heading="">
                  {strings.t(CONTEXT_MENU.frontToBack)}
                </DropdownMenuLabel>
                {objects.map((o) => (
                  <DropdownMenuItem
                    key={pickKey(o.id)}
                    data-object-pick={pickKey(o.id)}
                    onFocus={() => {
                      focusedPick.current = pickKey(o.id);
                      onPreview?.(o.id);
                    }}
                    onPointerEnter={() => onPreview?.(o.id)}
                    onSelect={() => {
                      focusedPick.current = null;
                      closeCanvasContextMenu(scope);
                      onPreview?.(null);
                      if (isStale?.()) return;
                      onPick(o.id);
                    }}
                  >
                    {o.label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  data-object-picker-layers=""
                  onFocus={() => {
                    focusedPick.current = null;
                    onPreview?.(null);
                  }}
                  onSelect={() => {
                    closeCanvasContextMenu(scope);
                    onPreview?.(null);
                    void registries.commands.invoke(
                      "paged.panel.show.paged.layers",
                    );
                  }}
                >
                  {strings.t(CONTEXT_MENU.openLayers, {
                    count: objects.length,
                  })}
                </DropdownMenuItem>
                <p
                  data-object-picker-hint=""
                  className="pg-mono-meta"
                  style={{ margin: 0, padding: "4px 8px", maxWidth: 260 }}
                >
                  {strings.t(CONTEXT_MENU.pickHint)}
                </p>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {items.map((item, i) => (
          <Fragment
            key={"submenu" in item ? `sub:${item.submenu}` : `row:${i}`}
          >
            {i > 0 && groupOf(items[i - 1]!) !== groupOf(item) && (
              <DropdownMenuSeparator />
            )}
            {"submenu" in item ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-context-submenu={item.submenu}>
                  {item.submenu}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {item.rows.map((r, j) => (
                    <Fragment key={`${r.command}:${j}`}>
                      {j > 0 && item.rows[j - 1]!.group !== r.group && (
                        <DropdownMenuSeparator />
                      )}
                      {renderRow(r)}
                    </Fragment>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              renderRow(item.row)
            )}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

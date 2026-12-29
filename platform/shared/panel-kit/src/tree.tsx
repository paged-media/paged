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

// A large list or tree, windowed (Direct Layout 11.30): only the rows in
// view (and a few around them) are in the DOM, so 600 rows cost what 30
// do, and nothing is paged ("Load next 132").
//
//   · The nodes are PARENT-ID rows, the shape the engine and the panels'
//     bindings hand over (as `schema-tree.ts` in the shell). A node whose
//     parent is not in the set, or that sits in a cycle, is ORPHANED: it
//     is listed in an explicit "Unattached items" group at the end, where
//     it can be found, selected and acted on, rather than passing as a
//     root (or vanishing).
//   · `role="tree"` with `treeitem` rows: `aria-level`, `aria-expanded`,
//     `aria-setsize` / `aria-posinset` among the siblings, `aria-selected`,
//     and the parentage in the row's name ("Paper fold, in Features ›
//     The shape of paper"). The focus stays on the tree and names the
//     active row (`aria-activedescendant`), so a row scrolled out of the
//     window never takes the focus with it.
//   · Keys: Up and Down move, Right expands or enters the first child,
//     Left collapses or goes to the parent, Home and End reach the ends,
//     Enter and Space select. Focus (the active row) and selection are
//     apart: the arrows move the one, Enter changes the other.
//   · Collapsing an ancestor of the active row makes the ancestor active;
//     expanding it again shows the same rows once (rows are keyed by id).
//   · A filter shows the matching rows and their ancestors; the selection
//     is kept while the filter hides it, and shows again when it clears.
//   · When the active row goes away (its node was deleted), the row that
//     takes its place becomes active, not the first one: a reader goes on
//     where the deleted row was.
//   · A host adds its own keys (a row menu, Delete, an edit) through
//     `onRowKeyDown`, and moves the active row (`activate`): the tree keeps
//     the focus and the arrows.

import * as React from "react";
import { defineMessages, useStrings } from "@paged-media/strings";

import { color, font } from "./tokens";

const M = defineMessages("panelTree", {
  unattached: "Unattached items",
  within: "{name}, in {path}",
});

/** The id of the group that holds the orphaned nodes. */
export const ORPHAN_GROUP_ID = "\u0000orphans";

/** One node: its id, its parent's id (null for a root) and its name. */
export interface TreeNode {
  id: string;
  parentId: string | null;
  label: string;
}

/** One row of the flattened tree. */
export interface TreeRow<N extends TreeNode = TreeNode> {
  id: string;
  /** The node; null for the orphan group. */
  node: N | null;
  label: string;
  /** 0 = root. */
  depth: number;
  /** The parent row's id; null for a root. */
  parentId: string | null;
  hasChildren: boolean;
  /** 1-based position among the siblings, and their count. */
  posInSet: number;
  setSize: number;
}

/**
 * Flatten parent-id nodes depth-first, in source order. Orphans (an
 * unknown parent) and nodes in a cycle go under one group at the end,
 * `ORPHAN_GROUP_ID`, named `orphanLabel`; it is absent when there are
 * none. An orphan keeps its own members under it (a group of objects on no
 * layer is still a group); the nodes of a cycle sit in it flat.
 */
export function buildTreeRows<N extends TreeNode>(
  nodes: readonly N[],
  orphanLabel: string,
): TreeRow<N>[] {
  const known = new Set(nodes.map((n) => n.id));
  const children = new Map<string | null, N[]>();
  const orphans: N[] = [];
  for (const n of nodes) {
    if (n.parentId !== null && !known.has(n.parentId)) {
      orphans.push(n);
      continue;
    }
    const bucket = children.get(n.parentId);
    if (bucket) bucket.push(n);
    else children.set(n.parentId, [n]);
  }
  const placed = new Set<string>();
  const walk = (
    into: TreeRow<N>[],
    siblings: readonly N[],
    depth: number,
    parentId: string | null,
  ) => {
    siblings.forEach((n, i) => {
      if (placed.has(n.id)) return;
      placed.add(n.id);
      const kids = (children.get(n.id) ?? []).filter((k) => !placed.has(k.id));
      into.push({
        id: n.id,
        node: n,
        label: n.label,
        depth,
        parentId,
        hasChildren: kids.length > 0,
        posInSet: i + 1,
        setSize: siblings.length,
      });
      if (kids.length > 0) walk(into, kids, depth + 1, n.id);
    });
  };
  const out: TreeRow<N>[] = [];
  const roots = children.get(null) ?? [];
  walk(out, roots, 0, null);
  // The orphans, each with what hangs under it.
  const group: TreeRow<N>[] = [];
  walk(group, orphans, 1, ORPHAN_GROUP_ID);
  // What no walk could reach sits in a cycle: unattached as well, flat.
  const cyclic = nodes.filter((n) => !placed.has(n.id));
  for (const n of cyclic) {
    placed.add(n.id);
    group.push({
      id: n.id,
      node: n,
      label: n.label,
      depth: 1,
      parentId: ORPHAN_GROUP_ID,
      hasChildren: false,
      posInSet: 0,
      setSize: 0,
    });
  }
  if (group.length > 0) {
    // The group is one more root.
    for (const r of out) if (r.depth === 0) r.setSize = roots.length + 1;
    out.push({
      id: ORPHAN_GROUP_ID,
      node: null,
      label: orphanLabel,
      depth: 0,
      parentId: null,
      hasChildren: true,
      posInSet: roots.length + 1,
      setSize: roots.length + 1,
    });
    const top = group.filter((r) => r.parentId === ORPHAN_GROUP_ID);
    top.forEach((r, i) => {
      r.posInSet = i + 1;
      r.setSize = top.length;
    });
    out.push(...group);
  }
  return out;
}

/** The rows on show: every ancestor expanded, and, under a filter, the
 *  rows that match and their ancestors (expanded or not). */
export function visibleTreeRows<N extends TreeNode>(
  rows: readonly TreeRow<N>[],
  isExpanded: (id: string) => boolean,
  matches?: (row: TreeRow<N>) => boolean,
): TreeRow<N>[] {
  if (matches) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const keep = new Set<string>();
    for (const r of rows) {
      if (!matches(r)) continue;
      for (
        let p: TreeRow<N> | undefined = r;
        p;
        p = byId.get(p.parentId ?? "")
      ) {
        if (keep.has(p.id)) break;
        keep.add(p.id);
      }
    }
    return rows.filter((r) => keep.has(r.id));
  }
  const out: TreeRow<N>[] = [];
  let hiddenBelow = -1;
  for (const r of rows) {
    if (hiddenBelow >= 0) {
      if (r.depth > hiddenBelow) continue;
      hiddenBelow = -1;
    }
    out.push(r);
    if (r.hasChildren && !isExpanded(r.id)) hiddenBelow = r.depth;
  }
  return out;
}

/** How a selection gesture changes the selection: `replace` it, or
 *  `toggle` the row in and out of it (Shift, Cmd or Ctrl held). */
export type TreeSelectMode = "replace" | "toggle";

/** The scroll offset that shows row `index` in a `viewportPx` window of
 *  rows `rowPx` high: unchanged when the row is in view already. */
export function scrollToShowRow(
  index: number,
  scrollTop: number,
  viewportPx: number,
  rowPx: number,
): number {
  const top = index * rowPx;
  const bottom = top + rowPx;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportPx) return Math.max(0, bottom - viewportPx);
  return scrollTop;
}

/** `expanded` with every ancestor of `id` open (by `parentOf`); the same
 *  map when each already is (`isOpen`, by default an explicit `true`). */
export function revealPath(
  expanded: ReadonlyMap<string, boolean>,
  parentOf: (id: string) => string | null | undefined,
  id: string,
  isOpen: (id: string) => boolean = (p) => expanded.get(p) === true,
): ReadonlyMap<string, boolean> {
  let next: Map<string, boolean> | null = null;
  for (let p = parentOf(id); p; p = parentOf(p)) {
    if (isOpen(p)) continue;
    next ??= new Map(expanded);
    next.set(p, true);
  }
  return next ?? expanded;
}

export interface VirtualTreeProps<N extends TreeNode> {
  /** The tree's name, in words ("Structure"). */
  label: string;
  nodes: readonly N[];
  /** The selected node (controlled); kept while a filter hides it. */
  selectedId?: string | null;
  /** Several selected nodes (controlled), in selection order; the tree
   *  is then `aria-multiselectable`, and Shift, Cmd or Ctrl with a click,
   *  Enter or Space toggles a row (`mode` "toggle"). Wins over
   *  `selectedId`. */
  selectedIds?: readonly string[];
  /** Enter, Space or a click on a selectable row. */
  onSelect?: (id: string, node: N | null, mode: TreeSelectMode) => void;
  /** Whether a node can be selected (default: every one). A row that
   *  cannot carries no `aria-selected`; Enter or Space opens or closes it. */
  selectable?: (node: N) => boolean;
  /** Show only the rows whose name contains this (and their ancestors). */
  filter?: string;
  /** Whether rows start expanded: one answer for all (default true) or
   *  one per node. */
  defaultExpanded?: boolean | ((node: N) => boolean);
  /** Reveal the selection: when its first node changes (a selection made
   *  elsewhere, on a canvas), open its ancestors, make it the active row
   *  and scroll it into view. Default true. */
  revealSelection?: boolean;
  /** Row height, px (default 24; 36 for dock rows). */
  rowHeight?: number;
  /** How the rows look: `compact` (12 px type in 24 px rows), or `dock`,
   *  the rows of a docked panel: the panel's own type, a tint inset from
   *  the dock's edges, the host's classes (`pg-tree`, `pg-panel-row`). */
  look?: "compact" | "dock";
  /** What stands before the indentation, in a column of its own (a row's
   *  eye). It takes the pointer; the tree keeps the focus. */
  renderLead?: (row: TreeRow<N>) => React.ReactNode;
  /** How far a row's content is indented, px (default 14 a level). */
  indent?: (row: TreeRow<N>) => number;
  /** Viewport height, px (default 320), or `fill`: as high as the tree's
   *  box, measured (its container sets that height). */
  height?: number | "fill";
  /** Rows rendered beyond the viewport on each side (default 6). */
  overscan?: number;
  /** A row's content (default its label). */
  renderRow?: (row: TreeRow<N>) => React.ReactNode;
  /** A row's accessible name (default its label with its parentage);
   *  null names it by its content (WCAG 2.5.3, the label in the name). */
  rowName?: (row: TreeRow<N>) => string | null;
  /** More attributes for a row (`data-*`, for styling and tests). */
  rowAttrs?: (row: TreeRow<N>) => Record<string, string | undefined>;
  /** The expand toggle's glyph (default a triangle). */
  renderToggle?: (expanded: boolean) => React.ReactNode;
  /** Escape in the tree: the host takes the focus back (to its canvas).
   *  Unset, Escape is not the tree's. In the editor the Escape arbiter
   *  decides first; the tree's handler there defers to this. */
  onEscape?: () => void;
  /** The ids of the rows the window draws, each time they change: what a
   *  host reads per row (lock, page) is read for these only. */
  onWindow?: (ids: readonly string[]) => void;
  /** A `data-*` attribute for tests on the tree. */
  attr?: string;
  /** Classes on the tree (its place in a `fill` layout). */
  className?: string;
  /** The orphan group's name (default "Unattached items"). */
  orphanLabel?: string;
  /** A key the tree does not handle itself, on the active row: the host's
   *  own keys (a row menu, Delete, an edit). The host calls
   *  `preventDefault` on what it takes. */
  onRowKeyDown?: (e: React.KeyboardEvent<HTMLElement>, row: TreeRow<N>) => void;
  /** Make this row active (its ancestors opened, scrolled into view): a
   *  new object each time, so the same row can be asked for again. */
  activate?: { readonly id: string } | null;
}

const domId = (base: string, id: string) =>
  `${base}-${Array.from(id, (c) => c.charCodeAt(0).toString(36)).join("_")}`;

/** Rows drawn where nothing has a height (a DOM without layout). */
const FALLBACK_ROWS = 40;

/** A compact row and its toggle; a dock row's are the host's classes. */
const compactRow: React.CSSProperties = {
  left: 0,
  right: 0,
  display: "flex",
  alignItems: "center",
  gap: 4,
  paddingRight: 4,
  boxSizing: "border-box",
  cursor: "default",
  outlineOffset: -1,
};
const compactToggle: React.CSSProperties = {
  width: 12,
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  color: color.mutedFg,
};

/** A windowed tree of parent-id nodes (see the module header). */
export function VirtualTree<N extends TreeNode>(
  props: VirtualTreeProps<N>,
): React.ReactElement {
  const strings = useStrings();
  const dock = props.look === "dock";
  const rowHeight = props.rowHeight ?? (dock ? 36 : 24);
  const fill = props.height === "fill";
  const overscan = props.overscan ?? 6;
  const base = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = React.useState(0);
  const [measured, setMeasured] = React.useState(0);
  // Expansion the user (or a reveal) set; the rest is the default.
  const [expanded, setExpandedMap] = React.useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const [activeId, setActiveIdState] = React.useState<string | null>(null);
  // Where the active row was last seen: the row that takes its place when
  // it goes away.
  const [activeAt, setActiveAt] = React.useState(0);
  const height =
    typeof props.height === "number"
      ? props.height
      : fill && measured > 0
        ? measured
        : fill
          ? FALLBACK_ROWS * rowHeight
          : 320;

  const rows = buildTreeRows(
    props.nodes,
    props.orphanLabel ?? strings.t(M.unattached),
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const opensByDefault = (id: string): boolean => {
    const node = byId.get(id)?.node;
    const d = props.defaultExpanded ?? true;
    if (typeof d === "boolean") return d;
    // The orphan group (no node) is open to start with.
    return node == null ? true : d(node);
  };
  const isExpanded = (id: string, map = expanded) =>
    map.get(id) ?? opensByDefault(id);
  const query = (props.filter ?? "").trim().toLocaleLowerCase();
  const matches =
    query === ""
      ? undefined
      : (r: TreeRow<N>) => r.label.toLocaleLowerCase().includes(query);
  const visible = visibleTreeRows(rows, (id) => isExpanded(id), matches);
  const indexOf = new Map(visible.map((r, i) => [r.id, i]));
  const multi = props.selectedIds !== undefined;
  const selectedList: readonly string[] =
    props.selectedIds ?? (props.selectedId != null ? [props.selectedId] : []);
  const selected = new Set(selectedList);
  const canSelect = (row: TreeRow<N>) =>
    row.node === null || (props.selectable?.(row.node) ?? true);
  const parentOf = (id: string) => byId.get(id)?.parentId ?? null;

  // A selection made elsewhere opens the way to its row, makes it the
  // active row and scrolls it into view: adjusted during render, the way
  // React adjusts state to a changed input. A selection the tree does not
  // hold yet (its nodes still loading) waits for them.
  const firstSelected = selectedList[0] ?? null;
  const [seenSelection, setSeenSelection] = React.useState<string | null>(null);
  if (
    props.revealSelection !== false &&
    firstSelected !== null &&
    seenSelection !== firstSelected &&
    byId.has(firstSelected)
  ) {
    setSeenSelection(firstSelected);
    const open = revealPath(expanded, parentOf, firstSelected, (id) =>
      isExpanded(id),
    );
    if (open !== expanded) setExpandedMap(open);
    setActiveIdState(firstSelected);
    const index = visibleTreeRows(
      rows,
      (id) => isExpanded(id, open),
      matches,
    ).findIndex((r) => r.id === firstSelected);
    if (index >= 0) {
      setActiveAt(index);
      setScrollTop(scrollToShowRow(index, scrollTop, height, rowHeight));
    }
  }

  // A row the host asks for: the same reveal.
  const [seenActivate, setSeenActivate] = React.useState<{
    readonly id: string;
  } | null>(null);
  if (
    props.activate != null &&
    props.activate !== seenActivate &&
    byId.has(props.activate.id)
  ) {
    const id = props.activate.id;
    setSeenActivate(props.activate);
    const open = revealPath(expanded, parentOf, id, (p) => isExpanded(p));
    if (open !== expanded) setExpandedMap(open);
    setActiveIdState(id);
    const index = visibleTreeRows(
      rows,
      (r) => isExpanded(r, open),
      matches,
    ).findIndex((r) => r.id === id);
    if (index >= 0) {
      setActiveAt(index);
      setScrollTop(scrollToShowRow(index, scrollTop, height, rowHeight));
    }
  }

  // A box that got lower (its dock gave up room) keeps the active row in
  // view when it was.
  const [seenHeight, setSeenHeight] = React.useState(height);
  if (seenHeight !== height && (activeId === null || indexOf.has(activeId))) {
    setSeenHeight(height);
    const at = activeId === null ? -1 : (indexOf.get(activeId) ?? -1);
    if (
      at >= 0 &&
      at * rowHeight < scrollTop + seenHeight &&
      (at + 1) * rowHeight > scrollTop
    )
      setScrollTop(scrollToShowRow(at, scrollTop, height, rowHeight));
  }

  // The active row: the one set; when that one went away, the row that
  // took its place; else the selection, else the first.
  const active =
    (activeId !== null && indexOf.has(activeId) ? activeId : null) ??
    (activeId !== null && !byId.has(activeId) && visible.length > 0
      ? visible[Math.min(activeAt, visible.length - 1)]!.id
      : null) ??
    (firstSelected !== null && indexOf.has(firstSelected)
      ? firstSelected
      : null) ??
    visible[0]?.id ??
    null;

  const ancestorsOf = (id: string): TreeRow<N>[] => {
    const out: TreeRow<N>[] = [];
    let p = byId.get(byId.get(id)?.parentId ?? "");
    while (p) {
      out.push(p);
      p = byId.get(p.parentId ?? "");
    }
    return out;
  };
  const nameOf = (row: TreeRow<N>) => {
    if (props.rowName) return props.rowName(row);
    const path = ancestorsOf(row.id)
      .reverse()
      .map((a) => a.label)
      .join(" › ");
    return path === ""
      ? row.label
      : strings.t(M.within, { name: row.label, path });
  };

  // The DOM scroll follows the state (a key moved the active row, a
  // selection was revealed).
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el && Math.abs(el.scrollTop - scrollTop) > 1) el.scrollTop = scrollTop;
  }, [scrollTop]);

  // A `fill` tree's height, from layout.
  React.useEffect(() => {
    const el = ref.current;
    if (!fill || !el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setMeasured(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [fill]);

  /** Make `id` the active row and scroll it into the viewport. */
  const activate = (id: string) => {
    setActiveIdState(id);
    const i = indexOf.get(id);
    if (i === undefined) return;
    setActiveAt(i);
    setScrollTop((top) => scrollToShowRow(i, top, height, rowHeight));
  };
  const setExpanded = (id: string, open: boolean) => {
    if (isExpanded(id) === open) return;
    const next = new Map(expanded);
    next.set(id, open);
    setExpandedMap(next);
    // Collapsing an ancestor of the active row makes it the active row.
    if (
      !open &&
      active !== null &&
      ancestorsOf(active).some((a) => a.id === id)
    )
      activate(id);
  };
  const modeOf = (e: {
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
  }) =>
    multi && (e.shiftKey || e.metaKey || e.ctrlKey) ? "toggle" : "replace";
  const select = (row: TreeRow<N>, mode: TreeSelectMode) =>
    props.onSelect?.(row.id, row.node, mode);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (!props.onEscape) return;
      props.onEscape();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (active === null) return;
    const i = indexOf.get(active)!;
    const row = visible[i]!;
    const expanded = row.hasChildren && (query !== "" || isExpanded(row.id));
    let handled = true;
    switch (e.key) {
      case "ArrowDown":
        if (visible[i + 1]) activate(visible[i + 1]!.id);
        break;
      case "ArrowUp":
        if (visible[i - 1]) activate(visible[i - 1]!.id);
        break;
      case "Home":
        if (visible[0]) activate(visible[0].id);
        break;
      case "End":
        if (visible.length > 0) activate(visible[visible.length - 1]!.id);
        break;
      case "ArrowRight":
        if (row.hasChildren && !expanded) setExpanded(row.id, true);
        else if (row.hasChildren && visible[i + 1])
          activate(visible[i + 1]!.id);
        break;
      case "ArrowLeft":
        if (row.hasChildren && expanded && query === "")
          setExpanded(row.id, false);
        else if (row.parentId !== null && indexOf.has(row.parentId))
          activate(row.parentId);
        break;
      case "Enter":
      case " ":
        if (canSelect(row)) select(row, modeOf(e));
        else if (row.hasChildren && query === "")
          setExpanded(row.id, !expanded);
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    props.onRowKeyDown?.(e, row);
  };

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(
    visible.length,
    Math.ceil((scrollTop + height) / rowHeight) + overscan,
  );
  // The active row stays in the DOM (`aria-activedescendant` names it)
  // even when the wheel scrolled it out of the window.
  const activeIndex = active === null ? -1 : (indexOf.get(active) ?? -1);
  const indices: number[] = [];
  if (activeIndex >= 0 && activeIndex < first) indices.push(activeIndex);
  for (let i = first; i < last; i++) indices.push(i);
  if (activeIndex >= last) indices.push(activeIndex);
  const windowed = indices.map((i) => ({ row: visible[i]!, index: i }));

  // The host hears which rows are drawn, when that changes.
  const windowKey = JSON.stringify(windowed.map((w) => w.row.id));
  const notifyWindow = React.useEffectEvent((ids: readonly string[]) =>
    props.onWindow?.(ids),
  );
  React.useEffect(() => {
    notifyWindow(JSON.parse(windowKey) as string[]);
  }, [windowKey]);

  const indentOf = (row: TreeRow<N>) => props.indent?.(row) ?? row.depth * 14;
  const attr = props.attr ? { [props.attr]: "" } : {};
  return (
    <div
      {...attr}
      ref={ref}
      role="tree"
      aria-label={props.label}
      aria-multiselectable={multi ? true : undefined}
      tabIndex={0}
      aria-activedescendant={active === null ? undefined : domId(base, active)}
      data-tree-rows={visible.length}
      className={
        dock ? `pg-tree ${props.className ?? ""}`.trim() : props.className
      }
      onKeyDown={onKeyDown}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{
        position: "relative",
        ...(fill ? { minHeight: 0, maxHeight: "100%" } : { height }),
        overflowY: "auto",
        ...(dock
          ? null
          : {
              font: `var(--dock-text, 14px)/1.4 ${font.sans}`,
              color: color.fg,
            }),
      }}
    >
      <div
        role="presentation"
        style={{ position: "relative", height: visible.length * rowHeight }}
      >
        {windowed.map(({ row, index }) => {
          const expanded =
            row.hasChildren && (query !== "" || isExpanded(row.id));
          const selectable = canSelect(row);
          const isSelected = selectable && selected.has(row.id);
          const name = nameOf(row);
          return (
            <div
              key={row.id}
              {...props.rowAttrs?.(row)}
              id={domId(base, row.id)}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={row.hasChildren ? expanded : undefined}
              aria-selected={selectable ? isSelected : undefined}
              aria-setsize={row.setSize}
              aria-posinset={row.posInSet}
              aria-label={name ?? undefined}
              data-tree-row={row.id}
              data-tree-orphans={row.id === ORPHAN_GROUP_ID ? "" : undefined}
              data-active={row.id === active ? "true" : undefined}
              className={dock ? "pg-tree-row pg-panel-row" : undefined}
              onClick={(e) => {
                ref.current?.focus();
                setActiveIdState(row.id);
                setActiveAt(index);
                if (selectable) select(row, modeOf(e));
              }}
              style={{
                position: "absolute",
                top: index * rowHeight,
                height: rowHeight,
                fontStyle: row.id === ORPHAN_GROUP_ID ? "italic" : undefined,
                ...(dock
                  ? null
                  : {
                      ...compactRow,
                      paddingLeft: 4 + indentOf(row),
                      background: isSelected ? color.primarySoft : undefined,
                      outline:
                        row.id === active
                          ? `1px solid ${color.primary}`
                          : undefined,
                    }),
              }}
            >
              {props.renderLead ? props.renderLead(row) : null}
              <span
                aria-hidden="true"
                data-tree-toggle={row.hasChildren ? "" : undefined}
                onClick={(e) => {
                  if (!row.hasChildren) return;
                  e.stopPropagation();
                  ref.current?.focus();
                  setExpanded(row.id, !expanded);
                }}
                className={dock ? "pg-tree-toggle" : undefined}
                style={
                  dock
                    ? { marginInlineStart: indentOf(row) }
                    : {
                        ...compactToggle,
                        cursor: row.hasChildren ? "pointer" : "default",
                      }
                }
              >
                {row.hasChildren
                  ? props.renderToggle
                    ? props.renderToggle(expanded)
                    : expanded
                      ? "▾"
                      : "▸"
                  : ""}
              </span>
              <span
                style={{
                  flex: "1 1 auto",
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {props.renderRow ? props.renderRow(row) : row.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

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
 * none.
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
  const out: TreeRow<N>[] = [];
  const placed = new Set<string>();
  const walk = (
    siblings: readonly N[],
    depth: number,
    parentId: string | null,
  ) => {
    siblings.forEach((n, i) => {
      if (placed.has(n.id)) return;
      placed.add(n.id);
      const kids = (children.get(n.id) ?? []).filter((k) => !placed.has(k.id));
      out.push({
        id: n.id,
        node: n,
        label: n.label,
        depth,
        parentId,
        hasChildren: kids.length > 0,
        posInSet: i + 1,
        setSize: siblings.length,
      });
      if (kids.length > 0) walk(kids, depth + 1, n.id);
    });
  };
  const roots = children.get(null) ?? [];
  walk(roots, 0, null);
  // What the walk could not reach sits in a cycle: unattached as well.
  for (const n of nodes)
    if (!placed.has(n.id) && !orphans.includes(n)) orphans.push(n);
  if (orphans.length > 0) {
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
    orphans.forEach((n, i) => {
      placed.add(n.id);
      out.push({
        id: n.id,
        node: n,
        label: n.label,
        depth: 1,
        parentId: ORPHAN_GROUP_ID,
        hasChildren: false,
        posInSet: i + 1,
        setSize: orphans.length,
      });
    });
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

export interface VirtualTreeProps<N extends TreeNode> {
  /** The tree's name, in words ("Structure"). */
  label: string;
  nodes: readonly N[];
  /** The selected node (controlled); kept while a filter hides it. */
  selectedId?: string | null;
  /** Enter, Space or a click on a row. */
  onSelect?: (id: string, node: N | null) => void;
  /** Show only the rows whose name contains this (and their ancestors). */
  filter?: string;
  /** Rows start expanded (default true). */
  defaultExpanded?: boolean;
  /** Row height and viewport height, px (defaults 24 and 320). */
  rowHeight?: number;
  height?: number;
  /** Rows rendered beyond the viewport on each side (default 6). */
  overscan?: number;
  /** A row's content (default its label). */
  renderRow?: (row: TreeRow<N>) => React.ReactNode;
  /** A `data-*` attribute for tests on the tree. */
  attr?: string;
}

const domId = (base: string, id: string) =>
  `${base}-${Array.from(id, (c) => c.charCodeAt(0).toString(36)).join("_")}`;

/** A windowed tree of parent-id nodes (see the module header). */
export function VirtualTree<N extends TreeNode>(
  props: VirtualTreeProps<N>,
): React.ReactElement {
  const strings = useStrings();
  const rowHeight = props.rowHeight ?? 24;
  const height = props.height ?? 320;
  const overscan = props.overscan ?? 6;
  const defaultExpanded = props.defaultExpanded ?? true;
  const base = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = React.useState(0);
  // Expansion as the ids that differ from the default.
  const [toggled, setToggled] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [activeId, setActiveId] = React.useState<string | null>(null);

  const rows = buildTreeRows(props.nodes, strings.t(M.unattached));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const isExpanded = (id: string) => defaultExpanded !== toggled.has(id);
  const query = (props.filter ?? "").trim().toLocaleLowerCase();
  const visible = visibleTreeRows(
    rows,
    isExpanded,
    query === ""
      ? undefined
      : (r) => r.label.toLocaleLowerCase().includes(query),
  );
  const indexOf = new Map(visible.map((r, i) => [r.id, i]));
  // The active row: the one set, else the selection, else the first.
  const active =
    (activeId !== null && indexOf.has(activeId) ? activeId : null) ??
    (props.selectedId != null && indexOf.has(props.selectedId)
      ? props.selectedId
      : null) ??
    visible[0]?.id ??
    null;

  const ancestorsOf = (id: string): TreeRow<N>[] => {
    const out: TreeRow<N>[] = [];
    for (
      let p = byId.get(byId.get(id)?.parentId ?? "");
      p;
      p = byId.get(p.parentId ?? "")
    )
      out.push(p);
    return out;
  };
  const nameOf = (row: TreeRow<N>) => {
    const path = ancestorsOf(row.id)
      .reverse()
      .map((a) => a.label)
      .join(" › ");
    return path === ""
      ? row.label
      : strings.t(M.within, { name: row.label, path });
  };

  /** Make `id` the active row and scroll it into the viewport. */
  const activate = (id: string) => {
    setActiveId(id);
    const i = indexOf.get(id);
    const el = ref.current;
    if (i === undefined || !el) return;
    const top = i * rowHeight;
    let next = el.scrollTop;
    if (top < next) next = top;
    else if (top + rowHeight > next + height) next = top + rowHeight - height;
    if (next !== el.scrollTop) {
      el.scrollTop = next;
      setScrollTop(next);
    }
  };
  const setExpanded = (id: string, open: boolean) => {
    if (isExpanded(id) === open) return;
    const next = new Set(toggled);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setToggled(next);
    // Collapsing an ancestor of the active row makes it the active row.
    if (
      !open &&
      active !== null &&
      ancestorsOf(active).some((a) => a.id === id)
    )
      setActiveId(id);
  };
  const select = (row: TreeRow<N>) => props.onSelect?.(row.id, row.node);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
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
        select(row);
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(
    visible.length,
    Math.ceil((scrollTop + height) / rowHeight) + overscan,
  );
  const windowed = visible.slice(first, last);

  const attr = props.attr ? { [props.attr]: "" } : {};
  return (
    <div
      {...attr}
      ref={ref}
      role="tree"
      aria-label={props.label}
      tabIndex={0}
      aria-activedescendant={active === null ? undefined : domId(base, active)}
      data-tree-rows={visible.length}
      onKeyDown={onKeyDown}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{
        position: "relative",
        height,
        overflowY: "auto",
        font: `12px/1.4 ${font.sans}`,
        color: color.fg,
      }}
    >
      <div
        role="presentation"
        style={{ position: "relative", height: visible.length * rowHeight }}
      >
        {windowed.map((row, k) => {
          const expanded =
            row.hasChildren && (query !== "" || isExpanded(row.id));
          const selected = props.selectedId === row.id;
          return (
            <div
              key={row.id}
              id={domId(base, row.id)}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={row.hasChildren ? expanded : undefined}
              aria-selected={selected}
              aria-setsize={row.setSize}
              aria-posinset={row.posInSet}
              aria-label={nameOf(row)}
              data-tree-row={row.id}
              data-tree-orphans={row.id === ORPHAN_GROUP_ID ? "" : undefined}
              data-active={row.id === active ? "true" : undefined}
              onClick={() => {
                ref.current?.focus();
                setActiveId(row.id);
                select(row);
              }}
              style={{
                position: "absolute",
                top: (first + k) * rowHeight,
                left: 0,
                right: 0,
                height: rowHeight,
                display: "flex",
                alignItems: "center",
                gap: 4,
                paddingLeft: 4 + row.depth * 14,
                boxSizing: "border-box",
                cursor: "default",
                background: selected ? color.primarySoft : undefined,
                outline:
                  row.id === active ? `1px solid ${color.primary}` : undefined,
                outlineOffset: -1,
                fontStyle: row.id === ORPHAN_GROUP_ID ? "italic" : undefined,
              }}
            >
              <span
                aria-hidden="true"
                data-tree-toggle={row.hasChildren ? "" : undefined}
                onClick={(e) => {
                  if (!row.hasChildren) return;
                  e.stopPropagation();
                  ref.current?.focus();
                  setExpanded(row.id, !expanded);
                }}
                style={{
                  width: 12,
                  flex: "none",
                  color: color.mutedFg,
                  cursor: row.hasChildren ? "pointer" : "default",
                }}
              >
                {row.hasChildren ? (expanded ? "▾" : "▸") : ""}
              </span>
              <span
                style={{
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

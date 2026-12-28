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

// THE SCHEMA LIST LEAF (`paged.list`), moved out of `leaves.tsx` when the
// renderer v2 (plugin-api schema v1.3) grew it a search, filter segments,
// keyboard movement and a keyboard move:
//
//   · Search and filter narrow the rows the leaf was handed (label,
//     secondary line, declared fields; one-of segments over a field). The
//     selection stays while they hide it.
//   · Arrow Up and Down move the highlight between rows (it is the focus:
//     the rows are one tab stop), Home and End reach the ends. Enter
//     selects the row and runs the list's primary action, when it has one
//     (the swatch applied to the named target); Space only selects.
//   · Alt+Arrow Up and Down propose a move among the row's siblings: an
//     insertion line shows where it would land and a line says so in words
//     ("Move Artwork from 2 to 1 of 3"). Enter makes the move, as a drop
//     on the row whose place it takes (one write, the renderer's), and
//     announces the new position once; Escape leaves the order as it was.
//   · The focused row keeps the focus when the rows re-render in a new
//     order (a move, its undo): rows are keyed by id, and a row the DOM
//     moved under the focus takes it back.
//   · A focus request (`openPanel(id, { focus })`, extensions ADR 348
//     amendment 4) shows its row — in the search it names, or the one the
//     list has unless that hides the row — highlights it, scrolls it into
//     view and focuses it, once.

import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import type { LeafProps } from "@paged-media/catalog";
import type { CollectionName } from "@paged-media/client";
import { Segment } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { Input } from "../components/ui/input";
import { Icon } from "../icons";
import { displayName, LeafRow, rowProps } from "./leaves";
import {
  proposeMove,
  rowMatches,
  siblingsOf,
  type MoveProposal,
} from "./list-keys";
import { isComposingKey } from "../focus/key-ownership";
import { LIST } from "./messages";
import { useCollection } from "./use-collection";

/**
 * Render WINDOW, not a cap (schema v1.2 revision of the B-01 rule).
 *
 * `packages/ui` still ships NO virtualized list primitive, and this
 * pass deliberately does not add one — see the note on `ListLeaf`. But
 * a hard cap and a paged window are not the same honesty: a cap makes
 * row 501 UNREACHABLE, which a tree makes worse rather than better,
 * while a window makes it one click away. The leaf renders this many
 * rows, then offers a "Show N more" button that adds another window's
 * worth, and keeps the `data-list-overflow` marker so the truncation
 * stays machine-visible.
 *
 * For a TREE the window applies to the VISIBLE (expanded) rows —
 * collapsing is the tree's own answer to size, and the two compose.
 */
const LIST_ROW_PAGE = 500;

/** A resolved per-row action the renderer (or an expert composition)
 *  hands the leaf via props — label + invoke callback; the SCHEMA
 *  side (`SchemaListAction` command/applyEntity dispatch) is resolved
 *  by the schema-panel renderer before it reaches the leaf. */
export interface ListLeafAction {
  /** Stable key; the row button's `data-list-action` hook. */
  key: string;
  label: string;
  disabled?: boolean;
  onInvoke: (rowId: string) => void;
  /** B2 — the row field whose truthiness picks the label. */
  state?: { field: string; labelWhenOff: string };
  /** An icon drawn instead of the label (which names the button). */
  icon?: string;
  iconWhenOff?: string;
}

/** Resolved TREE structure for the rows the leaf was handed. The
 *  schema renderer owns the flattening (`schema-tree.ts`) and hands
 *  down only what the leaf needs to draw: how far to indent, which
 *  rows own a disclosure control, and which are open. `items` arrives
 *  pre-flattened in visible order. */
export interface ListLeafTree {
  /** Indent level by row id (0 = root). */
  depth: Map<string, number>;
  /** Rows that own a disclosure twisty. */
  expandable: Set<string>;
  /** Rows currently open. */
  expanded: Set<string>;
  onToggle: (rowId: string) => void;
}

/** Resolved DRAG-REORDER. The leaf owns only the pointer mechanics
 *  and reports "row A was dropped on row B"; ALL index arithmetic —
 *  sibling resolution, the same-parent rule, which op to emit — stays
 *  in the schema renderer, which is the layer that knows the tree. */
export interface ListLeafReorder {
  onDrop: (draggedId: string, targetId: string) => void;
  disabled?: boolean;
}

/** Resolved INLINE RENAME. `field` seeds the draft (defaults to the
 *  label the leaf already computed); `onCommit` fires only for a
 *  non-empty, changed value. */
export interface ListLeafRename {
  field?: string;
  onCommit: (rowId: string, name: string) => void;
  disabled?: boolean;
}

/** Reads a dot-path ("name", "meta.kind") out of a row object. */
function fieldAt(row: unknown, path: string): unknown {
  let cur: unknown = row;
  for (const seg of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function fieldText(row: unknown, path: string | undefined): string | null {
  if (!path) return null;
  const v = fieldAt(row, path);
  if (v == null) return null;
  return displayName(String(v));
}

function parseListActions(props: Record<string, unknown>): ListLeafAction[] {
  const raw = Array.isArray(props.actions) ? props.actions : null;
  if (!raw) return [];
  return (raw as ListLeafAction[]).filter(
    (a): a is ListLeafAction =>
      !!a &&
      typeof a === "object" &&
      typeof a.key === "string" &&
      typeof a.label === "string" &&
      typeof a.onInvoke === "function",
  );
}

// The v1.2 props arrive as RESOLVED objects carrying callbacks (the
// `actions` convention) rather than schema data, because the tree
// arithmetic and the op choice belong to the schema renderer. Each
// parser is a structural guard so a malformed expert composition
// degrades to "no tree / no drag / no rename" instead of throwing
// mid-render.

function parseListTree(props: Record<string, unknown>): ListLeafTree | null {
  const t = props.tree as ListLeafTree | undefined;
  if (
    !t ||
    typeof t !== "object" ||
    !(t.depth instanceof Map) ||
    !(t.expandable instanceof Set) ||
    !(t.expanded instanceof Set) ||
    typeof t.onToggle !== "function"
  ) {
    return null;
  }
  return t;
}

function parseListReorder(
  props: Record<string, unknown>,
): ListLeafReorder | null {
  const r = props.reorder as ListLeafReorder | undefined;
  if (!r || typeof r !== "object" || typeof r.onDrop !== "function")
    return null;
  return r;
}

function parseListRename(
  props: Record<string, unknown>,
): ListLeafRename | null {
  const r = props.rename as ListLeafRename | undefined;
  if (!r || typeof r !== "object" || typeof r.onCommit !== "function")
    return null;
  return r;
}

/** v1.3 — the search field a list offers over its rows. */
export interface ListLeafSearch {
  placeholder: string;
  fields?: readonly string[];
}

/** v1.3 — one-of filter segments over one row field. */
export interface ListLeafFilter {
  field: string;
  label: string;
  all: string;
  options: readonly { value: string; label: string }[];
}

function parseListSearch(
  props: Record<string, unknown>,
): ListLeafSearch | null {
  const s = props.search as ListLeafSearch | undefined;
  return s && typeof s === "object" && typeof s.placeholder === "string"
    ? s
    : null;
}

function parseListFilter(
  props: Record<string, unknown>,
): ListLeafFilter | null {
  const f = props.filter as ListLeafFilter | undefined;
  return f &&
    typeof f === "object" &&
    typeof f.field === "string" &&
    Array.isArray(f.options)
    ? f
    : null;
}

/** Amendment 4 — the row a focus request names, as the leaf ids it. */
export interface ListLeafFocusRequest {
  id: string;
  seq: number;
  query?: string;
}

function parseFocusRequest(
  props: Record<string, unknown>,
): ListLeafFocusRequest | null {
  const r = props.focusRequest as ListLeafFocusRequest | undefined;
  return r &&
    typeof r === "object" &&
    typeof r.id === "string" &&
    typeof r.seq === "number"
    ? r
    : null;
}

/** The select button of row `id` inside `root`. */
function rowButton(root: HTMLElement | null, id: string): HTMLElement | null {
  if (!root) return null;
  for (const el of root.querySelectorAll<HTMLElement>("[data-list-row]")) {
    if (el.getAttribute("data-list-row") === id)
      return el.querySelector<HTMLElement>("[data-list-row-select]");
  }
  return null;
}

/**
 * B-01 — the `paged.list` collection-list leaf. Renders rows from a
 * COLLECTION (props.items pre-resolved by the schema renderer, or
 * self-resolved from `props.collectionName` through the same
 * `useCollection` lane the collection-select leaf uses), with the
 * kit list-row grammar (12.5px primary, 10.5px mono secondary,
 * `--selected-bg` selection) and optional per-row action buttons.
 *
 * NOT built on the `ListRows` archetype on purpose: its
 * interactive row IS a `<button>`, so per-row action buttons would
 * nest buttons (invalid HTML). The leaf renders a div row with a
 * select button + sibling action buttons instead, speaking the same
 * visual vocabulary.
 *
 * Selection is CONTROLLED when `props.onSelect` is supplied (the
 * schema renderer publishes the id back through the panel's
 * bindings); otherwise the leaf keeps private selection state.
 *
 * v1.2 adds the three things B-01/G3 left open — TREE indentation +
 * disclosure (`props.tree`), DRAG-REORDER (`props.reorder`) and
 * INLINE RENAME (`props.rename`) — all optional, all off by default,
 * so a v1.1 list renders byte-identically.
 *
 * NOT VIRTUALIZED, deliberately. `@paged-media/ui` has no windowing
 * primitive, and one that stays correct while a drag auto-scrolls,
 * while row heights vary with the secondary line, and while a rename
 * input must survive its row scrolling out is a bigger, separately
 * testable piece of work than these three capabilities. What this
 * pass DOES fix is the honesty of the limit: the old hard cap made
 * row 501 unreachable, which a tree would have made worse; the window
 * plus "Show N more" makes it one click away, and a collapsed subtree
 * costs no rows at all.
 */
export function ListLeaf({ props }: LeafProps) {
  const strings = useStrings();
  const collectionName =
    typeof props.collectionName === "string" && !Array.isArray(props.items)
      ? (props.collectionName as CollectionName)
      : null;
  // Hook must run unconditionally — same safe-fallback idiom as
  // CollectionSelectLeaf.
  const fetched = useCollection<Record<string, unknown>>(
    (collectionName ?? "swatches") as CollectionName,
  );
  const [privateSelected, setPrivateSelected] = useState<string | null>(null);
  const [shown, setShown] = useState(LIST_ROW_PAGE);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  // v1.3 — search, filter, the highlighted row, a keyboard move and its
  // announcement.
  const [query, setQuery] = useState("");
  const [filterValue, setFilterValue] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [proposal, setProposal] = useState<MoveProposal | null>(null);
  const [announced, setAnnounced] = useState<{ text: string; count: number }>({
    text: "",
    count: 0,
  });
  // Amendment 4 — the focus request taken last, and the row it named.
  const [focusSeq, setFocusSeq] = useState(0);
  const [focusTarget, setFocusTarget] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The row that holds the focus, kept across re-renders that move it.
  const focusedRef = useRef<string | null>(null);
  // The focus request whose row has had the focus (its effect runs once).
  const focusDoneRef = useRef(0);

  const items: unknown[] = Array.isArray(props.items)
    ? (props.items as unknown[])
    : collectionName
      ? (fetched ?? [])
      : [];
  const labelField =
    typeof props.labelField === "string" ? props.labelField : "name";
  const secondaryField =
    typeof props.secondaryField === "string" ? props.secondaryField : undefined;
  const idField = typeof props.idField === "string" ? props.idField : "selfId";
  const onSelect =
    typeof props.onSelect === "function"
      ? (props.onSelect as (id: string) => void)
      : null;
  const selectedId = onSelect
    ? typeof props.selectedId === "string"
      ? (props.selectedId as string)
      : null
    : privateSelected;
  const actions = parseListActions(props);
  const tree = parseListTree(props);
  const reorder = parseListReorder(props);
  const rename = parseListRename(props);
  const search = parseListSearch(props);
  const filter = parseListFilter(props);
  const primaryKey =
    typeof props.primaryAction === "string" ? props.primaryAction : null;
  const primary = primaryKey
    ? (actions.find((a) => a.key === primaryKey && !a.disabled) ?? null)
    : null;
  const draggable = reorder != null && !reorder.disabled;

  // ADR 023 phase C — WHO answered this collection. The schema renderer
  // resolves `documentCollection` lists through the binding-provider
  // seam and passes the answering plugin id down; absent = core. The
  // leaf renders provider rows and core rows with the SAME renderer (the
  // vocabulary rule is what makes that possible), so this is a DOM hook
  // and a diagnostic — it must never reach a conditional.
  const provider =
    typeof props.provider === "string" ? (props.provider as string) : null;

  const idOf = (row: unknown, i: number) =>
    fieldText(row, idField) ?? String(i);
  const labelOf = (row: unknown, i: number) =>
    fieldText(row, labelField) ?? idOf(row, i);
  // v1.3 — narrow by the filter segment and the search words. A narrowed
  // list is drawn flat at the depths it had; the keyboard move is a
  // whole-list affair, so it waits until nothing narrows.
  const narrowed =
    query.trim() !== "" || (filter != null && filterValue !== null);
  const inFilter = (row: unknown, value: string | null) => {
    if (!filter || value === null) return true;
    const v = fieldAt(row, filter.field);
    return v != null && String(v) === value;
  };
  const inSearch = (row: unknown, i: number, words: string) => {
    if (!search || words.trim() === "") return true;
    return rowMatches(words, [
      labelOf(row, i),
      fieldText(row, secondaryField) ?? "",
      ...(search.fields ?? []).map((f) => fieldText(row, f) ?? ""),
    ]);
  };
  const keptBy = (words: string, value: string | null) =>
    items
      .map((row, i) => ({ row, i }))
      .filter(({ row, i }) => inFilter(row, value) && inSearch(row, i, words));

  // Amendment 4 — a new focus request for a row of this list: show the
  // row (its search, or ours unless that hides it; no filter that hides
  // it; a window that reaches it), highlight it; the effect below focuses
  // it once it is drawn.
  const focusRequest = parseFocusRequest(props);
  const onFocusDone =
    typeof props.onFocusDone === "function"
      ? (props.onFocusDone as (seq: number) => void)
      : null;
  const requested =
    focusRequest && focusRequest.seq !== focusSeq
      ? items.findIndex((row, i) => idOf(row, i) === focusRequest.id)
      : -1;
  if (focusRequest && requested >= 0) {
    const row = items[requested];
    const words =
      focusRequest.query ?? (inSearch(row, requested, query) ? query : "");
    const value = inFilter(row, filterValue) ? filterValue : null;
    const at = keptBy(words, value).findIndex(({ i }) => i === requested);
    setFocusSeq(focusRequest.seq);
    if (words !== query) setQuery(words);
    if (value !== filterValue) setFilterValue(value);
    if (at >= shown)
      setShown(Math.ceil((at + 1) / LIST_ROW_PAGE) * LIST_ROW_PAGE);
    setActiveId(focusRequest.id);
    setFocusTarget({ id: focusRequest.id, seq: focusRequest.seq });
  }

  const kept = keptBy(query, filterValue);
  const visible = kept.slice(0, shown);
  const places = visible.map(({ row, i }) => {
    const id = idOf(row, i);
    return { id, depth: tree?.depth.get(id) ?? 0 };
  });
  const labelById = new Map(
    visible.map(({ row, i }) => [idOf(row, i), labelOf(row, i)]),
  );
  // The highlighted row: the one the arrows last reached, else the
  // selected one, else the first. It is the list's one tab stop.
  const ids = places.map((p) => p.id);
  const highlight =
    activeId !== null && ids.includes(activeId)
      ? activeId
      : selectedId !== null && ids.includes(selectedId)
        ? selectedId
        : (ids[0] ?? null);

  const select = (id: string) => {
    if (onSelect) onSelect(id);
    else setPrivateSelected(id);
  };
  const focusRow = (id: string) => {
    setActiveId(id);
    focusedRef.current = id;
    rowButton(rootRef.current, id)?.focus();
  };

  // Amendment 4 — the requested row, once drawn: in view and focused, then
  // the request is done.
  useLayoutEffect(() => {
    if (!focusTarget || focusDoneRef.current === focusTarget.seq) return;
    const button = rowButton(rootRef.current, focusTarget.id);
    if (!button) return;
    focusDoneRef.current = focusTarget.seq;
    focusedRef.current = focusTarget.id;
    button.scrollIntoView?.({ block: "nearest" });
    button.focus();
    onFocusDone?.(focusTarget.seq);
  });

  // A row the DOM moved (a reorder, its undo) loses the focus in a browser;
  // give it back to the row that had it.
  useLayoutEffect(() => {
    const id = focusedRef.current;
    if (!id || !rootRef.current) return;
    const active = rootRef.current.ownerDocument.activeElement;
    if (active && active !== rootRef.current.ownerDocument.body) return;
    rowButton(rootRef.current, id)?.focus();
  });

  const commitMove = (p: MoveProposal) => {
    setProposal(null);
    if (!reorder || p.targetId === null) return;
    reorder.onDrop(p.id, p.targetId);
    const label = labelById.get(p.id) ?? p.id;
    setAnnounced((a) => ({
      text: strings.t(LIST.moved, { label, to: p.to + 1, count: p.count }),
      count: a.count + 1,
    }));
  };

  const onRowKey = (
    e: ReactKeyboardEvent<HTMLElement>,
    id: string,
    index: number,
  ) => {
    if (editingId !== null) return;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (!draggable || narrowed) return;
      e.preventDefault();
      const next = proposeMove(
        siblingsOf(places, id),
        proposal,
        id,
        e.key === "ArrowUp" ? -1 : 1,
      );
      setProposal(next);
      return;
    }
    if (proposal) {
      if (e.key === "Enter") {
        e.preventDefault();
        commitMove(proposal);
        return;
      }
      if (e.key === "Escape") {
        // The move is the list's own state: Escape ends it here and goes no
        // further (the panel's Escape is for the panel).
        e.preventDefault();
        e.stopPropagation();
        setProposal(null);
        return;
      }
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const to = index + (e.key === "ArrowDown" ? 1 : -1);
      const target = ids[Math.max(0, Math.min(ids.length - 1, to))];
      if (target) focusRow(target);
      return;
    }
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const target = e.key === "Home" ? ids[0] : ids[ids.length - 1];
      if (target) focusRow(target);
      return;
    }
    if (e.key === "Enter" && primary) {
      // Enter selects the row and applies it to the list's target.
      e.preventDefault();
      select(id);
      primary.onInvoke(id);
    }
  };

  const proposalLabel = proposal
    ? (labelById.get(proposal.id) ?? proposal.id)
    : "";
  const proposalTarget =
    proposal?.targetId != null
      ? (labelById.get(proposal.targetId) ?? proposal.targetId)
      : null;
  const listName =
    typeof props.label === "string" && props.label !== ""
      ? props.label
      : (search?.placeholder ?? strings.t(LIST.entries));
  return (
    <LeafRow {...rowProps(props)}>
      <div
        ref={rootRef}
        className="flex flex-col"
        data-list={collectionName ?? "items"}
        data-list-provider={provider ?? "core"}
      >
        {search && (
          <Input
            type="search"
            value={query}
            placeholder={search.placeholder}
            aria-label={search.placeholder}
            data-list-search=""
            className="mb-[6px] h-[26px] text-[12px]"
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {filter && (
          <div
            role="group"
            aria-label={filter.label}
            className="mb-[6px] flex flex-wrap gap-[4px]"
            data-list-filter={filter.field}
          >
            {[{ value: null, label: filter.all }, ...filter.options].map(
              (o) => (
                <Segment
                  key={o.value ?? ""}
                  pressed={filterValue === o.value}
                  data-list-filter-option={o.value ?? ""}
                  className="cursor-pointer rounded-[6px] border px-[7px] text-[11px] leading-[20px]"
                  style={{
                    fontFamily: "var(--font-sans)",
                    borderColor: "var(--pg-border)",
                    background:
                      filterValue === o.value
                        ? "var(--selected-bg)"
                        : "var(--pg-bg)",
                    color: "var(--pg-fg)",
                  }}
                  onClick={() => setFilterValue(o.value)}
                >
                  {o.label}
                </Segment>
              ),
            )}
          </div>
        )}
        {visible.length === 0 && (
          <div
            className="pg-ui-xs px-[9px] py-[7px]"
            style={{ color: "var(--pg-muted-fg)", fontStyle: "italic" }}
            data-list-empty
          >
            {strings.t(narrowed ? LIST.noMatch : LIST.noEntries)}
          </div>
        )}
        {/* The rows are one composite with one tab stop: a tree, or a
            list box of options; the arrows move inside it. */}
        <div
          role={tree ? "tree" : "listbox"}
          aria-label={listName}
          className="flex flex-col"
          data-list-rows
        >
          {visible.map(({ row, i: source }, index) => {
            const id = idOf(row, source);
            const label = labelOf(row, source);
            const secondary = fieldText(row, secondaryField);
            const selected = selectedId === id;
            const depth = tree?.depth.get(id) ?? 0;
            const expandable = tree?.expandable.has(id) ?? false;
            const expanded = tree?.expanded.has(id) ?? false;
            const editing = editingId === id;
            // The keyboard move's insertion line: above the row whose place
            // the moved row takes when it moves up, below it moving down.
            const insertAt =
              proposal?.targetId === id
                ? proposal.before
                  ? "before"
                  : "after"
                : undefined;
            const commitRename = () => {
              const next = draft.trim();
              setEditingId(null);
              // No-ops are swallowed rather than spending an undo step.
              if (next === "" || next === label) return;
              rename?.onCommit(id, next);
            };
            return (
              <div
                key={id}
                className="mb-px flex items-center gap-[6px] rounded-[7px] pr-[6px]"
                data-list-row={id}
                data-list-depth={tree ? depth : undefined}
                data-selected={selected ? "true" : undefined}
                data-highlighted={highlight === id ? "true" : undefined}
                data-drop-target={dropId === id ? "true" : undefined}
                data-insert={insertAt}
                data-moving={proposal?.id === id ? "true" : undefined}
                draggable={draggable && !editing}
                onDragStart={
                  draggable
                    ? (e) => {
                        // Firefox refuses to start a drag without payload;
                        // the id itself rides in React state (the drop
                        // handler needs it synchronously anyway).
                        e.dataTransfer.setData("text/plain", id);
                        e.dataTransfer.effectAllowed = "move";
                        setDragId(id);
                      }
                    : undefined
                }
                onDragEnd={
                  draggable
                    ? () => {
                        setDragId(null);
                        setDropId(null);
                      }
                    : undefined
                }
                onDragOver={
                  draggable
                    ? (e) => {
                        // Without preventDefault the browser never fires
                        // `drop` — the classic HTML5 DnD footgun.
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dropId !== id) setDropId(id);
                      }
                    : undefined
                }
                onDragLeave={
                  draggable
                    ? () => setDropId((cur) => (cur === id ? null : cur))
                    : undefined
                }
                onDrop={
                  draggable
                    ? (e) => {
                        e.preventDefault();
                        const from =
                          dragId ??
                          e.dataTransfer.getData("text/plain") ??
                          null;
                        setDragId(null);
                        setDropId(null);
                        if (from && from !== id) reorder.onDrop(from, id);
                      }
                    : undefined
                }
                style={{
                  background: selected ? "var(--selected-bg)" : "transparent",
                  outline:
                    dropId === id && dragId !== id
                      ? "1px solid var(--pg-primary)"
                      : undefined,
                  boxShadow:
                    insertAt === "before"
                      ? "inset 0 2px 0 var(--pg-primary)"
                      : insertAt === "after"
                        ? "inset 0 -2px 0 var(--pg-primary)"
                        : undefined,
                  opacity: dragId === id ? 0.5 : undefined,
                }}
              >
                {tree && (
                  <button
                    type="button"
                    data-list-twisty={id}
                    data-expanded={expandable ? String(expanded) : undefined}
                    aria-label={
                      expandable
                        ? strings.t(expanded ? LIST.collapse : LIST.expand, {
                            label,
                          })
                        : undefined
                    }
                    // A leaf's twisty is an invisible spacer: out of the
                    // accessibility tree, like it is out of sight.
                    aria-hidden={expandable ? undefined : true}
                    tabIndex={-1}
                    disabled={!expandable}
                    className="shrink-0 cursor-pointer border-0 bg-transparent disabled:cursor-default"
                    style={{
                      // Indent lives on the twisty so the label column
                      // stays a single truncating flex child.
                      marginLeft: depth * 12,
                      width: 16,
                      height: 16,
                      opacity: expandable ? 1 : 0,
                      color: "var(--pg-muted-fg)",
                    }}
                    onClick={() => expandable && tree.onToggle(id)}
                  >
                    <Icon
                      name={expanded ? "ui-chevron-down" : "ui-chevron-right"}
                      size={13}
                    />
                  </button>
                )}
                {editing ? (
                  <input
                    autoFocus
                    data-list-rename={id}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      // An input method composing owns Enter and Escape.
                      if (isComposingKey(e.nativeEvent)) return;
                      if (e.key === "Enter") {
                        (e.target as HTMLInputElement).blur();
                      } else if (e.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                    className="min-w-0 flex-1 rounded-[6px] border px-[8px] py-[5px] text-[12.5px] outline-none"
                    style={{
                      fontFamily: "var(--font-sans)",
                      borderColor: "var(--pg-primary)",
                      background: "var(--pg-bg)",
                      color: "var(--pg-fg)",
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent px-[9px] py-[6px] text-left"
                    data-list-row-select
                    // One tab stop: the highlighted row; the arrows reach
                    // the others.
                    tabIndex={highlight === id ? 0 : -1}
                    role={tree ? "treeitem" : "option"}
                    aria-selected={selected}
                    aria-level={tree ? depth + 1 : undefined}
                    aria-expanded={tree && expandable ? expanded : undefined}
                    onFocus={() => {
                      focusedRef.current = id;
                      if (activeId !== id) setActiveId(id);
                    }}
                    onBlur={(e) => {
                      const next = e.relatedTarget as Node | null;
                      if (next) {
                        if (!rootRef.current?.contains(next))
                          focusedRef.current = null;
                        return;
                      }
                      // Focus went nowhere: the user left (it stays gone),
                      // or the DOM moved this row (a reorder, its undo) and
                      // the layout effect gives it back in this same task.
                      const was = focusedRef.current;
                      setTimeout(() => {
                        const root = rootRef.current;
                        const active =
                          root?.ownerDocument.activeElement ?? null;
                        if (
                          focusedRef.current === was &&
                          !(active && root?.contains(active))
                        )
                          focusedRef.current = null;
                      }, 0);
                    }}
                    onClick={() => select(id)}
                    onDoubleClick={
                      rename && !rename.disabled
                        ? () => {
                            setDraft(fieldText(row, rename.field) ?? label);
                            setEditingId(id);
                          }
                        : undefined
                    }
                    // PN-357 (R22, ADR 255): F2 starts the same inline
                    // rename from the keyboard (Enter stays "select").
                    aria-keyshortcuts={rowShortcuts(
                      Boolean(rename && !rename.disabled),
                      Boolean(draggable),
                    )}
                    onKeyDown={(e) => {
                      if (rename && !rename.disabled && e.key === "F2") {
                        e.preventDefault();
                        setDraft(fieldText(row, rename.field) ?? label);
                        setEditingId(id);
                        return;
                      }
                      onRowKey(e, id, index);
                    }}
                  >
                    <span
                      className="block truncate text-[12.5px]"
                      style={{
                        fontFamily: "var(--font-sans)",
                        color: selected ? "var(--pg-primary)" : "var(--pg-fg)",
                      }}
                    >
                      {label}
                    </span>
                    {secondary != null && (
                      <span
                        className="block truncate text-[10.5px]"
                        style={{
                          fontFamily: "var(--font-value)",
                          fontVariantNumeric: "tabular-nums",
                          // Muted is too faint on the selected tint.
                          color: selected
                            ? "var(--pg-selected-ref-fg)"
                            : "var(--pg-muted-fg)",
                        }}
                        data-list-secondary
                      >
                        {secondary}
                      </span>
                    )}
                  </button>
                )}
                {actions.map((a) => {
                  // B2 — the row's own state picks the label. Resolved
                  // HERE because the leaf is the only tier holding the
                  // row: the schema declares the field, the renderer
                  // carries it, and this reads it.
                  const on = a.state
                    ? Boolean(fieldAt(row, a.state.field))
                    : null;
                  const actionLabel =
                    on === false && a.state ? a.state.labelWhenOff : a.label;
                  const icon =
                    on === false && a.iconWhenOff ? a.iconWhenOff : a.icon;
                  return (
                    <button
                      key={a.key}
                      type="button"
                      disabled={a.disabled}
                      aria-label={`${actionLabel}: ${label}`}
                      title={icon ? actionLabel : undefined}
                      data-list-action={a.key}
                      data-row-state={
                        on === null ? undefined : on ? "on" : "off"
                      }
                      data-primary={a.key === primary?.key ? "true" : undefined}
                      className={
                        icon
                          ? "flex h-[24px] w-[24px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] border disabled:cursor-default"
                          : "shrink-0 cursor-pointer rounded-[6px] border px-[7px] text-[11px] leading-[22px] disabled:cursor-default"
                      }
                      style={{
                        fontFamily: "var(--font-sans)",
                        borderColor: "var(--pg-border)",
                        background: "var(--pg-bg)",
                        color: "var(--pg-muted-fg)",
                        opacity: a.disabled ? 0.45 : 1,
                      }}
                      onClick={() => a.onInvoke(id)}
                    >
                      {icon ? <Icon name={icon} size={14} /> : actionLabel}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        {kept.length > visible.length && (
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent px-[9px] py-[5px] text-left"
            data-list-overflow={kept.length}
            data-list-more
            onClick={() => setShown((n) => n + LIST_ROW_PAGE)}
          >
            <span className="pg-ui-xs" style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(LIST.showMore, {
                count: Math.min(LIST_ROW_PAGE, kept.length - visible.length),
                shown: visible.length,
                total: kept.length,
              })}
            </span>
          </button>
        )}
        {proposal && (
          <div
            className="mt-[6px] flex flex-col gap-[4px] rounded-[7px] border px-[9px] py-[7px] text-[11.5px]"
            style={{
              borderColor: "var(--pg-border)",
              fontFamily: "var(--font-sans)",
            }}
            data-list-proposal={proposal.id}
          >
            <span className="pg-label">{strings.t(LIST.proposedPosition)}</span>
            <span data-list-proposal-place="">
              {proposalTarget === null
                ? strings.t(LIST.moveWhereItIs)
                : strings.t(
                    proposal.before ? LIST.moveBefore : LIST.moveAfter,
                    {
                      target: proposalTarget,
                    },
                  )}
              {" · "}
              {strings.t(LIST.moveFromTo, {
                label: proposalLabel,
                from: proposal.from + 1,
                to: proposal.to + 1,
                count: proposal.count,
              })}
            </span>
            <span style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(LIST.moveHint)}
            </span>
            <div className="flex justify-end gap-[6px]">
              <button
                type="button"
                className="cursor-pointer rounded-[6px] border px-[7px] text-[11px] leading-[22px]"
                style={{ borderColor: "var(--pg-border)" }}
                data-list-proposal-cancel=""
                onClick={() => {
                  setProposal(null);
                  focusRow(proposal.id);
                }}
              >
                {strings.t(LIST.moveCancel)}
              </button>
              <button
                type="button"
                className="cursor-pointer rounded-[6px] border px-[7px] text-[11px] leading-[22px]"
                style={{ borderColor: "var(--pg-primary)" }}
                data-list-proposal-confirm=""
                disabled={proposal.targetId === null}
                onClick={() => {
                  commitMove(proposal);
                  focusRow(proposal.id);
                }}
              >
                {strings.t(LIST.moveConfirm)}
              </button>
            </div>
          </div>
        )}
        {/* The committed order, said once per move (never per arrow). */}
        <div
          role="status"
          aria-live="polite"
          className="sr-only"
          data-list-announce={announced.count}
        >
          {announced.text}
        </div>
      </div>
    </LeafRow>
  );
}

/** A row's keyboard shortcuts (`aria-keyshortcuts`): F2 renames, Alt+Arrow
 *  moves. */
function rowShortcuts(renames: boolean, moves: boolean): string | undefined {
  const keys: string[] = [];
  if (renames) keys.push("F2");
  if (moves) keys.push("Alt+ArrowUp Alt+ArrowDown");
  return keys.length > 0 ? keys.join(" ") : undefined;
}

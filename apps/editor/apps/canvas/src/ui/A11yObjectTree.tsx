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

// The document as a keyboard tree (editor ADR "An accessible object tree";
// decision D-13 of ADR 1201; UXI-A11Y-003, A11Y-004, A11Y-008).
//
// Pixels say nothing to assistive technology, so the canvas has a second,
// structural face: the spreads (pages) of the document, and under each the
// page items front first — frames, groups with their members, a container's
// pasted-in content — as a WAI-ARIA tree. Every item row names the item's
// type, what it holds (never its raw id: `object-tree-model.ts`), its page,
// and whether it is locked or hidden and by whom (itself, its layer); the
// selection is
// `aria-selected`. Selecting a row selects the item as a canvas click does
// (the engine's selection first, then the shell's mirror with the engine's
// geometry), so the canvas, the inspector and the tree show one accepted
// selection; a canvas selection reveals and marks its row.
//
// VIRTUALIZED, NEVER A GLYPH. The tree is panel-kit's `VirtualTree` (one
// windowed tree for the editor and the modules): only the rows in view are
// in the DOM, each with `aria-level`, `aria-setsize` and `aria-posinset`, so
// a document of thousands of items costs a screenful of rows; focus stays
// on the tree and `aria-activedescendant` names the active row. Text is not
// mirrored here: a text frame is one row (the caret's text input is the
// text surface). The facts a row needs beyond the scene tree (lock,
// visibility, page) are read for the rows in view only, once per document
// revision.
//
// KEYS (the APG tree pattern, the kit's): Up / Down move, Right opens or
// enters, Left closes or climbs, Home / End, Enter or Space select the item
// (Shift or Cmd/Ctrl with Space or Enter toggles it in the selection; on a
// spread they open or close it), Escape gives focus back to the canvas (the
// Escape arbiter, ADR 1207, gives the press to the tree, which hands the
// focus back). The canvas reaches the tree with Alt+Shift+O
// (`paged.view.objectTree`, A11Y_TREE_COMMAND). The row's own actions
// (`object-tree-actions.tsx`): Shift+F10 opens its menu, F2 edits a text
// frame's text and leaving the text comes back to the row, Delete removes
// the object and the row in its place becomes active. A filter finds rows
// by name or by what they hold (Direct Layout 22.13).

import { useRef, useState } from "react";

import {
  Icon,
  focusCanvasViewport,
  useCanvasClient,
  useCurrentPage,
  useDocument,
  useEditorRoot,
  useEscapeHandler,
  useFocusReturn,
  usePaged,
  useSelection,
} from "@paged-media/shell";
import type {
  ElementId,
  SceneTreeNode,
  SelectionMode,
} from "@paged-media/client";
import {
  VirtualTree,
  buildTreeRows,
  revealPath,
  scrollToShowRow,
  visibleTreeRows,
  type TreeNode,
  type TreeRow,
} from "@paged-media/panel-kit";
import { useStrings, type Strings } from "@paged-media/strings";

import {
  M,
  idOfKey,
  itemKey,
  itemSuffix,
  itemWords,
  kindWord,
  stateOwners,
  useRowContext,
  useRowFacts,
  useSceneTree,
  type RowContext,
  type RowFacts,
} from "./object-tree-model";
import {
  DELETE_SELECTION_COMMAND,
  ROW_ACTION_WORDS,
  RowMenu,
  deletesRow,
  opensRowMenu,
  useTextEditFromTree,
  type RowMenuItem,
} from "./object-tree-actions";
import { usePageCamera } from "../panels/pages/module/page-camera";

export {
  factsOf,
  idOfKey,
  itemKey,
  kindWord,
  type RowFacts,
} from "./object-tree-model";

/** One row's height, px. Fixed, so the window is arithmetic. */
export const OBJECT_TREE_ROW_PX = 24;
/** Rows drawn above and below the window. */
const OVERSCAN = 8;

/** The focus-return surface the tree registers as (ADR 1206). */
export const OBJECT_TREE_SURFACE = "object-tree";

/** One node of the tree: a spread (no id) or a page item. */
export interface ObjectTreeNode {
  key: string;
  id: ElementId | null;
  kind: string;
  /** The engine's label (`<Kind> <self id>`), or the spread's page. Never
   *  shown for an item: `itemWords` names it. */
  label: string;
  /** Front first. */
  children: ObjectTreeNode[];
}

/** A row in view order, with its place in the tree. */
export interface ObjectTreeRow {
  node: ObjectTreeNode;
  /** 1 for a spread. */
  level: number;
  posInSet: number;
  setSize: number;
  parentKey: string | null;
  expandable: boolean;
  expanded: boolean;
}

/** A node of the tree as the kit's parent-id tree takes it. */
interface ObjectTreeItem extends TreeNode {
  object: ObjectTreeNode;
}

const spreadKey = (i: number): string => `spread:${i}`;

/** The scene tree as the object tree shows it: one node per spread, its
 *  page items front first, a group's members (and a container's pasted-in
 *  content) under it, front first. `pageCount` tells single-page spreads
 *  (named after their page) from wider ones. */
export function buildObjectTree(
  roots: ReadonlyArray<SceneTreeNode>,
  pageCount: number,
  strings: Pick<Strings, "t">,
): ObjectTreeNode[] {
  const toNode = (n: SceneTreeNode): ObjectTreeNode | null => {
    if (!n.id) return null;
    return {
      key: itemKey(n.id),
      id: n.id,
      kind: n.kind,
      label: n.label,
      children: (n.children ?? [])
        .map(toNode)
        .filter((c): c is ObjectTreeNode => c !== null)
        .reverse(),
    };
  };
  const onePagePerSpread = roots.length === pageCount;
  return roots.map((spread, i) => {
    const pages =
      spread.kind === "Page"
        ? [spread]
        : (spread.children ?? []).filter((c) => c.kind === "Page");
    const items = pages
      .flatMap((p) => p.children ?? [])
      .map(toNode)
      .filter((c): c is ObjectTreeNode => c !== null)
      .reverse();
    const folio = pages[0]?.label;
    const name = folio && folio !== "Page" ? folio : String(i + 1);
    return {
      key: spreadKey(i),
      id: null,
      kind: "Spread",
      label: onePagePerSpread
        ? strings.t(M.page, { name })
        : strings.t(M.spread, { n: i + 1, name }),
      children: items,
    };
  });
}

/** The tree as parent-id nodes, depth first, siblings in their order. Each
 *  node's `label` is what the filter searches: a spread's name, an item's
 *  kind and its words. */
function objectTreeItems(
  nodes: ReadonlyArray<ObjectTreeNode>,
  labelOf: (n: ObjectTreeNode) => string = (n) => n.label,
): ObjectTreeItem[] {
  const out: ObjectTreeItem[] = [];
  const walk = (list: ReadonlyArray<ObjectTreeNode>, parent: string | null) => {
    for (const n of list) {
      out.push({ id: n.key, parentId: parent, label: labelOf(n), object: n });
      walk(n.children, n.key);
    }
  };
  walk(nodes, null);
  return out;
}

/** Spreads start open, groups closed; `expanded` overrides either. */
export function isExpanded(
  node: ObjectTreeNode,
  expanded: ReadonlyMap<string, boolean>,
): boolean {
  return expanded.get(node.key) ?? node.id === null;
}

/** The kit's row as the object tree's. */
function objectRow(
  row: TreeRow<ObjectTreeItem>,
  expanded: boolean,
): ObjectTreeRow {
  return {
    node: row.node!.object,
    level: row.depth + 1,
    posInSet: row.posInSet,
    setSize: row.setSize,
    parentKey: row.parentId,
    expandable: row.hasChildren,
    expanded,
  };
}

/** The rows a reader can reach, in order (the kit's flattening). */
export function visibleRows(
  nodes: ReadonlyArray<ObjectTreeNode>,
  expanded: ReadonlyMap<string, boolean>,
): ObjectTreeRow[] {
  const items = objectTreeItems(nodes);
  const byKey = new Map(items.map((n) => [n.id, n.object]));
  const open = (key: string) => {
    const node = byKey.get(key);
    return node ? isExpanded(node, expanded) : true;
  };
  return visibleTreeRows(buildTreeRows(items, ""), open).map((r) =>
    objectRow(r, r.hasChildren && open(r.id)),
  );
}

/** Each node's parent key (spreads: none). */
export function parentsOf(
  nodes: ReadonlyArray<ObjectTreeNode>,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const n of objectTreeItems(nodes))
    if (n.parentId !== null) out.set(n.id, n.parentId);
  return out;
}

/** `expanded` with every ancestor of `key` open. */
export function revealed(
  expanded: ReadonlyMap<string, boolean>,
  parents: ReadonlyMap<string, string>,
  key: string,
): ReadonlyMap<string, boolean> {
  return revealPath(expanded, (k) => parents.get(k), key);
}

/** The scroll offset that shows row `index` in a `viewportPx` window. */
export function scrollToShow(
  index: number,
  scrollTop: number,
  viewportPx: number,
): number {
  return scrollToShowRow(index, scrollTop, viewportPx, OBJECT_TREE_ROW_PX);
}

/** No document context: the rows' words without layers, files or folios. */
const NO_CONTEXT: RowContext = {
  layers: new Map(),
  files: new Map(),
  folios: new Map(),
  excerpts: new Map(),
};

/** What a row's name says after what shows: a spread's object count, an
 *  item's page and the states that hold, each with its owner (selection is
 *  `aria-selected`). */
export function rowSuffix(
  row: ObjectTreeRow,
  facts: RowFacts | undefined,
  strings: Pick<Strings, "t">,
  ctx: RowContext = NO_CONTEXT,
): string {
  const n = row.node;
  if (n.id === null)
    return `, ${strings.t(M.items, { count: n.children.length })}`;
  return itemSuffix(facts, ctx, strings);
}

/** A row's accessible name: type, its words, page and the states that
 *  hold. */
export function rowName(
  row: ObjectTreeRow,
  facts: RowFacts | undefined,
  strings: Pick<Strings, "t">,
  ctx: RowContext = NO_CONTEXT,
): string {
  const n = row.node;
  if (n.id === null) return n.label + rowSuffix(row, facts, strings, ctx);
  const words = itemWords(n, facts, ctx, strings);
  const shown = [kindWord(n.kind, strings), words.name, words.detail]
    .filter(Boolean)
    .join(" ");
  return shown + rowSuffix(row, facts, strings, ctx);
}

/** The badges of an item's lock and visibility, each saying its owner. */
export function StateBadges(props: {
  facts: RowFacts | undefined;
  ctx: Pick<RowContext, "layers">;
}) {
  const strings = useStrings();
  const owners = stateOwners(props.facts, props.ctx);
  const layer = owners.layer ?? "";
  return (
    <>
      {owners.locked && (
        <span
          aria-hidden="true"
          data-lock-owner={owners.locked}
          title={
            owners.locked === "layer"
              ? strings.t(M.lockedByTitle, { layer })
              : strings.t(M.lockedTitle)
          }
        >
          <Icon name="ui-lock" size={11} />
        </span>
      )}
      {owners.hidden && (
        <span
          aria-hidden="true"
          data-hidden-owner={owners.hidden}
          title={
            owners.hidden === "layer"
              ? strings.t(M.hiddenByTitle, { layer })
              : strings.t(M.hiddenTitle)
          }
        >
          <Icon name="ui-eye-off" size={11} />
        </span>
      )}
    </>
  );
}

/** What a row shows: a spread's name, or an item's type, its words and the
 *  badges of its facts. The row's accessible name is this text (WCAG
 *  2.5.3, label in name): the facts the badges show are said in words
 *  only a reader hears (`rowSuffix`). */
function ObjectRowContent(props: {
  row: ObjectTreeRow;
  facts: RowFacts | undefined;
  ctx: RowContext;
}) {
  const strings = useStrings();
  const { row, facts: f, ctx } = props;
  const n = row.node;
  if (n.id === null)
    return (
      <span className="flex min-w-0 items-center gap-1 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium" title={n.label}>
          {n.label}
        </span>
        <span className="sr-only">{rowSuffix(row, f, strings, ctx)}</span>
      </span>
    );
  const words = itemWords(n, f, ctx, strings);
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs">
      <span className="shrink-0">{kindWord(n.kind, strings)}</span>
      {words.name ? (
        <>
          {" "}
          <span
            className="min-w-0 flex-1 truncate text-muted-foreground"
            data-object-words=""
            title={words.name}
          >
            {words.name}
            {words.detail ? ` ${words.detail}` : ""}
          </span>
        </>
      ) : (
        <span className="flex-1" />
      )}
      <span className="sr-only">{rowSuffix(row, f, strings, ctx)}</span>
      <StateBadges facts={f} ctx={ctx} />
      {f?.page ? (
        <span
          aria-hidden="true"
          className="pg-value shrink-0 text-[10px] text-muted-foreground"
        >
          {ctx.folios.get(f.page) ?? f.page}
        </span>
      ) : null}
    </span>
  );
}

const NO_OVERRIDES: ReadonlyMap<string, boolean> = new Map();

export function A11yObjectTree() {
  const strings = useStrings();
  const paged = usePaged();
  const client = useCanvasClient();
  const { elementSelection, setElementSelection, setElementGeometry } =
    useSelection();
  const handle = useDocument().handle;
  const focusReturn = useFocusReturn();
  const root = useEditorRoot();
  const scene = useSceneTree();
  const current = useCurrentPage();
  const pageCamera = usePageCamera();
  const treeBox = useRef<HTMLDivElement | null>(null);

  // The rows the tree draws: their facts are read.
  const [drawn, setDrawn] = useState<readonly string[]>([]);
  const [filter, setFilter] = useState("");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [activate, setActivate] = useState<{ readonly id: string } | null>(
    null,
  );
  const { factsFor, excerpts } = useRowFacts(
    scene?.rev ?? null,
    drawn.filter((k) => !k.startsWith("spread:")),
  );
  const ctx = useRowContext(excerpts);

  const nodes = scene
    ? buildObjectTree(scene.roots, handle?.pageCount ?? 0, strings)
    : [];
  // The filter finds an item by its kind and its words (the drawn rows'
  // words: what is read).
  const items = objectTreeItems(nodes, (n) =>
    n.id === null
      ? n.label
      : rowName(
          {
            node: n,
            level: 0,
            posInSet: 0,
            setSize: 0,
            parentKey: null,
            expandable: false,
            expanded: false,
          },
          factsFor(n.key),
          strings,
          ctx,
        ),
  );
  const byKey = new Map(items.map((i) => [i.id, i]));
  const selected = elementSelection.map(itemKey);

  const select = (id: ElementId, mode: SelectionMode) =>
    client
      .setElementSelection([id], mode)
      .then(async (ids) => {
        setElementSelection(ids);
        setElementGeometry(await client.elementGeometry(ids));
      })
      .catch(() => {});

  // Selecting a row reveals its object: its page comes into view when it
  // is not the one shown.
  const reveal = (key: string) => {
    const page = factsFor(key)?.page;
    const pageId = page ? handle?.pageIds[page - 1] : null;
    if (pageId && page !== current.index + 1)
      pageCamera.fit([String(pageId)], "fitPage");
  };

  const edit = useTextEditFromTree(
    treeBox,
    (key) => setActivate({ id: key }),
    (id) => void select(id, "replace"),
  );

  const remove = (key: string) => {
    const id = idOfKey(key);
    void select(id, "replace").then(() =>
      paged.registries.commands.invoke(DELETE_SELECTION_COMMAND),
    );
  };

  const menuItems = (key: string): RowMenuItem[] => {
    const item = byKey.get(key)?.object;
    if (!item || item.id === null) return [];
    const storyId = factsFor(key)?.storyId ?? null;
    const parent = byKey.get(key)?.parentId ?? null;
    const W = ROW_ACTION_WORDS;
    return [
      ...(item.kind === "TextFrame"
        ? [
            {
              id: "edit",
              label: strings.t(W.editText),
              keys: "F2",
              disabled: !storyId,
              run: () => storyId && edit.start(key, item.id!, storyId),
            },
          ]
        : []),
      {
        id: "parent",
        label: strings.t(W.showParent),
        disabled: parent === null,
        run: () => parent && setActivate({ id: parent }),
      },
      {
        id: "locate",
        label: strings.t(W.locate),
        run: () => {
          void select(item.id!, "replace");
          reveal(key);
        },
      },
      {
        id: "delete",
        label: strings.t(W.delete),
        keys: "Delete",
        run: () => remove(key),
      },
    ];
  };

  // Escape in the tree is the tree's (ADR 1207, the `focused` tier), so
  // the press never reaches the tiers below, which would clear the
  // selection; the tree's own key handler (`onEscape`) gives the focus
  // back to the canvas.
  useEscapeHandler({
    id: "paged.objectTree",
    tier: "focused",
    isActive: (e) => {
      const el = treeBox.current?.querySelector('[role="tree"]');
      return Boolean(el && e.target instanceof Node && el.contains(e.target));
    },
    resolve: () => "defer",
  });

  if (!handle) {
    return (
      <div className="p-3 text-sm text-muted-foreground" data-tree="empty">
        {strings.t(M.noDocument)}
      </div>
    );
  }

  const menuRow = menuFor ? byKey.get(menuFor) : undefined;

  return (
    <div
      ref={treeBox}
      className="relative flex h-full min-h-0 flex-col"
      data-tree={scene ? "ready" : "loading"}
    >
      <p className="px-2 py-1 pg-ui-xs" data-object-tree-hint>
        {strings.t(M.hint)}
      </p>
      <input
        type="search"
        aria-label={strings.t(M.find)}
        placeholder={strings.t(M.find)}
        data-object-tree-filter=""
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className="mx-2 mb-1 h-6 rounded border border-input bg-background px-2 text-xs"
      />
      {!scene && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {strings.t(M.loading)}
        </p>
      )}
      {scene && items.length === 0 && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {strings.t(M.empty)}
        </p>
      )}
      <VirtualTree<ObjectTreeItem>
        label={strings.t(M.label)}
        nodes={items}
        selectedIds={selected}
        selectable={(n) => n.object.id !== null}
        onSelect={(key, node, mode) => {
          const id = node?.object.id;
          if (!id) return;
          void select(id, mode);
          if (mode === "replace") reveal(key);
        }}
        filter={filter}
        activate={activate}
        defaultExpanded={(n) => isExpanded(n.object, NO_OVERRIDES)}
        rowHeight={OBJECT_TREE_ROW_PX}
        height="fill"
        overscan={OVERSCAN}
        rowName={() => null}
        rowAttrs={(row) => {
          const f = row.node?.object.id ? factsFor(row.id) : undefined;
          const owners = stateOwners(f, ctx);
          return {
            "data-object-key": row.id,
            "data-selected": selected.includes(row.id) ? "" : undefined,
            "data-locked": owners.locked ? "" : undefined,
            "data-hidden": owners.hidden ? "" : undefined,
          };
        }}
        renderRow={(row) => (
          <ObjectRowContent
            row={objectRow(row, false)}
            facts={factsFor(row.id)}
            ctx={ctx}
          />
        )}
        renderToggle={(open) => (
          <Icon
            name={open ? "ui-chevron-down" : "ui-chevron-right"}
            size={11}
          />
        )}
        onRowKeyDown={(e, row) => {
          const item = row.node?.object;
          if (!item || item.id === null) return;
          if (opensRowMenu(e)) {
            e.preventDefault();
            setMenuFor(row.id);
          } else if (e.key === "F2" && item.kind === "TextFrame") {
            const storyId = factsFor(row.id)?.storyId;
            if (!storyId) return;
            e.preventDefault();
            edit.start(row.id, item.id, storyId);
          } else if (deletesRow(e)) {
            e.preventDefault();
            remove(row.id);
          }
        }}
        onEscape={() => {
          // The focus-return service hands back only focus that dropped;
          // the tree still holds it, so the canvas is focused here.
          focusReturn.close(OBJECT_TREE_SURFACE);
          focusCanvasViewport({ root });
        }}
        onWindow={setDrawn}
        attr="data-object-tree"
        className="min-h-0 flex-1"
      />
      {menuRow && menuFor && (
        <RowMenu
          name={menuRow.label}
          items={menuItems(menuFor)}
          row={() =>
            treeBox.current?.querySelector(
              `[data-tree-row="${CSS.escape(menuFor)}"]`,
            )
          }
          onLeave={() => setMenuFor(null)}
          onClose={() => {
            setMenuFor(null);
            treeBox.current
              ?.querySelector<HTMLElement>('[role="tree"]')
              ?.focus();
          }}
        />
      )}
    </div>
  );
}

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

// Layers as ONE tree (Direct Layout 15.06; the object tree's model, 22.13):
// the layers, front at top, and under each the page items on it, front
// first, with groups holding their members; the items on no layer (or on
// one the list does not have) in their own group at the end, where they
// can be found and moved. It is panel-kit's VirtualTree, as the Objects
// tree is, and its item rows read and name their objects the same way
// (`ui/object-tree-model.ts`): no raw ids, lock and visibility with their
// owner (the item's own, or its layer's).
//
//   · What every row shows: the eye in a column of its own, the glyph of
//     what it is and its name; the lock while it holds. The rest comes
//     with the pointer, the focus or the active row (and always without
//     hover): its menu, an open lock, a layer's colour and item count, an
//     item's folio and appearance target.
//   · A layer row: double-click or F2 renames; its menu (Shift+F10 or the
//     "…" button): Printable, Move selection here, Rename, Layer options,
//     Delete layer, New layer. Selecting it makes it the current layer
//     (Layer options follow it).
//   · An item row: its name, or what it holds, or else its kind (the kind
//     and all of it in the row's accessible name). Selecting it selects
//     the object on the canvas; its menu shows, hides or locks it, moves
//     it to another layer (one undo step), edits a text frame's text (F2),
//     targets it for Appearance, deletes it.
//   · A filter by what a row is (`show`) keeps the rows it names under
//     their layers.
//   · Drag: a layer onto a layer reorders the layers; an item onto an item
//     takes its stacking slot (and its layer), onto a layer moves it there.
//
// While an edit context answers the layer list (ADR 023) the tree shows
// that owner's rows only: its items are its own realm.

import { useRef, useState, type ReactNode } from "react";

import {
  Icon,
  focusCanvasViewport,
  isEscapeKey,
  useCanvasClient,
  useCollection,
  useCurrentPage,
  useDocument,
  useEditorRoot,
  useEscapeHandler,
  useRegistries,
  useRegistryView,
  useSelection,
  useTouchSized,
} from "@paged-media/shell";
import type {
  ElementId,
  LayerSummary,
  Mutation,
  PageSummary,
} from "@paged-media/client";
import {
  ORPHAN_GROUP_ID,
  VirtualTree,
  type TreeNode,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { PAGED_ELEMENTS_MIME } from "../../asset-export/model";
import {
  itemKey,
  itemSuffix,
  itemWords,
  kindGlyph,
  kindWord,
  stateOwners,
  useRowContext,
  useRowFacts,
} from "../../ui/object-tree-model";
import {
  DELETE_SELECTION_COMMAND,
  ROW_ACTION_WORDS,
  RowMenu,
  deletesRow,
  opensRowMenu,
  useTextEditFromTree,
  type RowMenuItem,
} from "../../ui/object-tree-actions";
import { usePageCamera } from "../pages/module/page-camera";
import {
  dropMutation,
  flagMutation,
  itemFlag,
  layerColour,
  pageItems,
  spreadContainers,
  useObjectTree,
  type ObjectNode,
} from "./layer-objects";
import {
  LAYERS_ADD_COMMAND,
  LAYERS_ASSIGN_SELECTION_COMMAND,
  LAYERS_RENAME_COMMAND,
  LAYERS_REORDER_COMMAND,
  LAYERS_TOGGLE_LOCKED_COMMAND,
  LAYERS_TOGGLE_PRINTABLE_COMMAND,
  LAYERS_TOGGLE_VISIBLE_COMMAND,
} from "./layer-ids";

const M = defineMessages("app.layerTree", {
  tree: "Layers and objects",
  noLayer: "Not on a layer",
  untitled: "Layer {n}",
  count: "{count, plural, one {# object} other {# objects}}",
  hidden: "hidden",
  locked: "locked",
  hide: "Hide",
  show: "Show",
  lock: "Lock",
  unlock: "Unlock",
  printable: "Printable",
  moveSelectionHere: "Move selection here",
  rename: "Rename",
  options: "Layer options…",
  deleteLayer: "Delete layer",
  newLayer: "New layer",
  actions: "Actions for {name}",
  target: "Target for appearance",
  hasAppearance: "Has an appearance",
  layerColour: "Layer color (InDesign's default sequence)",
  loading: "Reading objects…",
  hiddenByLayer: "Hidden by the layer {layer}",
  lockedByLayer: "Locked by the layer {layer}",
  nothingShown: "Nothing here matches “{filter}”.",
});

/** What the tree shows: everything, the objects of the spread in view, one
 *  kind of object, or what is locked or hidden. */
export type LayerFilter =
  "all" | "spread" | "text" | "pictures" | "locked" | "hidden";

/** The key of a layer's row. */
export const layerRowKey = (id: string): string => `layer:${id}`;
/** Where an item on no known layer points: no row, so the orphan group. */
const NO_LAYER_ROW = "layer:\u0000none";

/** One node of the tree: a layer, or a page item. */
interface LayerTreeNode extends TreeNode {
  layer: LayerSummary | null;
  item: ObjectNode | null;
}

/** The layers front first within each parent (`z` is the engine's
 *  stacking index, 0 the backmost), each layer's sibling index the
 *  engine's (what `layerMove` takes). */
export function layerOrder(layers: readonly LayerSummary[]): {
  ordered: LayerSummary[];
  siblingIndex: ReadonlyMap<string, number>;
} {
  const byParent = new Map<string | null, LayerSummary[]>();
  for (const l of layers) {
    const p = l.parentId ?? null;
    byParent.set(p, [...(byParent.get(p) ?? []), l]);
  }
  const siblingIndex = new Map<string, number>();
  for (const list of byParent.values())
    [...list]
      .sort((a, b) => a.z - b.z)
      .forEach((l, i) => siblingIndex.set(l.selfId, i));
  return { ordered: [...layers].sort((a, b) => b.z - a.z), siblingIndex };
}

/** The tree's nodes: the layers (front first) and, when `items` are
 *  given, each item under its layer, its members under it. An item whose
 *  layer is not a row goes to the orphan group. */
export function layerTreeNodes(
  layers: readonly LayerSummary[],
  items: readonly ObjectNode[] | null,
  labelOf: (n: ObjectNode) => string,
): LayerTreeNode[] {
  const { ordered } = layerOrder(layers);
  const known = new Set(layers.map((l) => l.selfId));
  const out: LayerTreeNode[] = ordered.map((l, i) => ({
    id: layerRowKey(l.selfId),
    parentId: l.parentId ? layerRowKey(l.parentId) : null,
    label: l.name || `${i + 1}`,
    layer: l,
    item: null,
  }));
  const walk = (n: ObjectNode, parentId: string) => {
    out.push({
      id: n.key,
      parentId,
      label: labelOf(n),
      layer: null,
      item: n,
    });
    for (const c of n.children) walk(c, n.key);
  };
  for (const n of items ?? [])
    walk(
      n,
      n.layerId && known.has(n.layerId) ? layerRowKey(n.layerId) : NO_LAYER_ROW,
    );
  return out;
}

/** `nodes` with the rows `keep` names, and what holds them. */
export function keptNodes(
  nodes: readonly LayerTreeNode[],
  keep: (n: LayerTreeNode) => boolean,
): LayerTreeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kept = new Set<string>();
  for (const n of nodes) {
    if (!keep(n)) continue;
    for (let at: LayerTreeNode | undefined = n; at && !kept.has(at.id);) {
      kept.add(at.id);
      at = at.parentId === null ? undefined : byId.get(at.parentId);
    }
  }
  return nodes.filter((n) => kept.has(n.id));
}

export interface LayerTreeProps {
  /** The layer rows on show (core's, or the active owner's). */
  rows: readonly LayerSummary[];
  /** The owner answering the rows; null for the document's own. */
  provider: string | null;
  /** The current layer (its row selected). */
  current: string | null;
  onCurrent: (id: string) => void;
  /** What the row owner offers (ADR 023 capability gates). */
  can: { rename: boolean; visible: boolean; locked: boolean };
  filter: string;
  /** Which rows show (with their layers), and its name in the menu. */
  show: LayerFilter;
  showName: string;
  /** Run a panel command (the panel registers them). */
  invoke: (command: string, payload?: unknown) => void;
  /** The panel's guarded removal (it counts the layer's objects first). */
  onRemoveLayer: (id: string) => void;
  /** Show the Layer options of `id`. */
  onOptions: (id: string) => void;
  /** Writes through the panel's provider-first mutate (one undo step). */
  run: (mutation: Mutation, what: string) => Promise<void>;
}

export function LayerTree(props: LayerTreeProps) {
  const strings = useStrings();
  const client = useCanvasClient();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const { elementSelection, setElementSelection, setElementGeometry } =
    useSelection();
  const handle = useDocument().handle;
  const currentPage = useCurrentPage();
  const pageCamera = usePageCamera();
  const root = useEditorRoot();
  const touch = useTouchSized();
  const box = useRef<HTMLDivElement | null>(null);
  const core = props.provider === null;
  const data = useObjectTree(core);
  // A revision per read of the objects: the rows' facts are read per one.
  const [seen, setSeen] = useState<{ data: unknown; rev: number }>({
    data: null,
    rev: 0,
  });
  if (data && seen.data !== data) setSeen({ data, rev: seen.rev + 1 });
  const [drawn, setDrawn] = useState<readonly string[]>([]);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{
    id: string;
    draft: string;
  } | null>(null);
  const [activate, setActivate] = useState<{ readonly id: string } | null>(
    null,
  );
  const [dragKey, setDragKey] = useState<string | null>(null);

  // The items' own flags come with the objects' read (`useObjectTree`):
  // the rows read only their page, story and words.
  const { factsFor, excerpts } = useRowFacts(
    data ? seen.rev : null,
    drawn.filter((k) => !k.startsWith("layer:") && k !== ORPHAN_GROUP_ID),
    (key) => {
      const f = data?.facts.get(key);
      return f
        ? {
            locked: f.locked ?? false,
            hidden: f.hidden ?? false,
            name: f.name ?? null,
            layerId: f.layerId,
          }
        : undefined;
    },
  );
  const ctx = useRowContext(excerpts);
  const items = core && data ? pageItems(data.roots, data.facts) : null;
  const itemName = (n: ObjectNode) => {
    const words = itemWords(n, factsFor(n.key), ctx, strings);
    return [kindWord(n.kind, strings), words.name, words.detail]
      .filter(Boolean)
      .join(" ");
  };
  const all = layerTreeNodes(props.rows, items, itemName);
  const lockedOf = (n: LayerTreeNode) =>
    n.layer?.locked ?? (n.item && itemFlag(n.item, "locked", data?.facts));
  const hiddenOf = (n: LayerTreeNode) =>
    n.layer
      ? !n.layer.visible
      : n.item && itemFlag(n.item, "hidden", data?.facts);
  // The spread in view, as the scene tree orders them, and what holds its
  // items (an item's outermost `parent`).
  const pages = useCollection<PageSummary>("pages") ?? [];
  const here = pages.find((p) => p.index === currentPage.index + 1);
  const spreadAt = [...new Set(pages.map((p) => p.spreadId))].indexOf(
    here?.spreadId,
  );
  const inView = data ? spreadContainers(data.roots)[spreadAt] : undefined;
  const allById = new Map(all.map((n) => [n.id, n]));
  /** The container of the page an item is on (`page:<n>`): its outermost
   *  group's. */
  const pageOf = (n: LayerTreeNode): string => {
    const up = n.parentId === null ? undefined : allById.get(n.parentId);
    return up?.item ? pageOf(up) : (n.item?.parent ?? "");
  };
  const keeps: Record<LayerFilter, (n: LayerTreeNode) => boolean> = {
    all: () => true,
    spread: (n) => n.layer !== null || inView?.has(pageOf(n)) === true,
    text: (n) => n.item?.kind === "TextFrame",
    pictures: (n) =>
      n.item !== null &&
      ctx.files.has(String((n.item.id as { id: string }).id)),
    locked: (n) => Boolean(lockedOf(n)),
    hidden: (n) => Boolean(hiddenOf(n)),
  };
  const nodes = props.show === "all" ? all : keptNodes(all, keeps[props.show]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const { siblingIndex } = layerOrder(props.rows);
  const counts = new Map<string, number>();
  for (const n of all)
    if (n.item && n.parentId?.startsWith("layer:"))
      counts.set(n.parentId, (counts.get(n.parentId) ?? 0) + 1);
  const layerName = (l: LayerSummary) =>
    l.name ||
    strings.t(M.untitled, {
      n: props.rows.findIndex((r) => r.selfId === l.selfId) + 1,
    });

  // The canvas selection first: the tree reveals its first row.
  const selectedItems = new Set(elementSelection.map(itemKey));
  const selectedKeys = [
    ...selectedItems,
    ...(props.current ? [layerRowKey(props.current)] : []),
  ];

  const selectItem = (id: ElementId) =>
    client
      .setElementSelection([id], "replace")
      .then(async (ids) => {
        setElementSelection(ids);
        setElementGeometry(await client.elementGeometry(ids));
      })
      .catch(() => {});

  const edit = useTextEditFromTree(
    box,
    (key) => setActivate({ id: key }),
    (id) => void selectItem(id),
  );

  // Locate: select it and bring its page into view when it is not the
  // one shown (the Objects tree's reveal).
  const locate = (key: string, n: ObjectNode) => {
    void selectItem(n.id);
    const page = factsFor(key)?.page;
    const pageId = page ? handle?.pageIds[page - 1] : null;
    if (pageId && page !== currentPage.index + 1)
      pageCamera.fit([String(pageId)], "fitPage");
  };

  const removeItem = (n: ObjectNode) => {
    void selectItem(n.id).then(() =>
      registries.commands.invoke(DELETE_SELECTION_COMMAND),
    );
  };

  const target = (n: ObjectNode) => {
    void selectItem(n.id).then(() => {
      const panel = panels.get("paged.appearance")
        ? "paged.appearance"
        : "paged.effects";
      void registries.commands.invoke(`paged.panel.show.${panel}`);
    });
  };

  const moveTo = (n: ObjectNode, layerId: string) => {
    const m = dropMutation(n, { kind: "layer", layerId });
    if (m) void props.run(m, "itemLayer");
  };

  const focusTree = () =>
    box.current?.querySelector<HTMLElement>('[role="tree"]')?.focus();

  // Turn an item's own lock or visibility (a group: its members'). What is
  // hidden leaves the selection, as Object ▸ Hide does.
  const setFlag = (n: ObjectNode, flag: "hidden" | "locked") => {
    const on = !itemFlag(n, flag, data?.facts);
    void props.run(flagMutation(n, flag, on), flag).then(() => {
      if (flag === "hidden" && on && selectedItems.has(n.key))
        void client
          .setElementSelection([], "replace")
          .then((ids) => {
            setElementSelection(ids);
            setElementGeometry([]);
          })
          .catch(() => {});
    });
  };

  const W = ROW_ACTION_WORDS;
  const menuItems = (key: string): RowMenuItem[] => {
    const node = byId.get(key);
    const layer = node?.layer;
    if (layer) {
      const id = layer.selfId;
      return [
        {
          id: "visible",
          label: strings.t(layer.visible ? M.hide : M.show),
          disabled: !props.can.visible,
          run: () => props.invoke(LAYERS_TOGGLE_VISIBLE_COMMAND, id),
        },
        {
          id: "locked",
          label: strings.t(layer.locked ? M.unlock : M.lock),
          disabled: !props.can.locked,
          run: () => props.invoke(LAYERS_TOGGLE_LOCKED_COMMAND, id),
        },
        {
          id: "printable",
          label: strings.t(M.printable),
          checked: layer.printable,
          run: () => props.invoke(LAYERS_TOGGLE_PRINTABLE_COMMAND, id),
        },
        {
          id: "assign",
          label: strings.t(M.moveSelectionHere),
          disabled: elementSelection.length === 0,
          run: () => props.invoke(LAYERS_ASSIGN_SELECTION_COMMAND, id),
        },
        {
          id: "rename",
          label: strings.t(M.rename),
          keys: "F2",
          disabled: !props.can.rename,
          run: () => setRenaming({ id, draft: layer.name ?? "" }),
        },
        {
          id: "options",
          label: strings.t(M.options),
          run: () => props.onOptions(id),
        },
        {
          id: "delete",
          label: strings.t(M.deleteLayer),
          keys: "Delete",
          run: () => props.onRemoveLayer(id),
        },
        {
          id: "new",
          label: strings.t(M.newLayer),
          run: () => props.invoke(LAYERS_ADD_COMMAND, id),
        },
      ];
    }
    const item = node?.item;
    if (!item) return [];
    const storyId = factsFor(key)?.storyId ?? null;
    const parent = node.parentId;
    return [
      ...(item.kind === "TextFrame"
        ? [
            {
              id: "edit",
              label: strings.t(W.editText),
              keys: "F2",
              disabled: !storyId,
              run: () => storyId && edit.start(key, item.id, storyId),
            },
          ]
        : []),
      {
        id: "visible",
        label: strings.t(hiddenOf(node) ? M.show : M.hide),
        run: () => setFlag(item, "hidden"),
      },
      {
        id: "locked",
        label: strings.t(lockedOf(node) ? M.unlock : M.lock),
        run: () => setFlag(item, "locked"),
      },
      ...props.rows
        .filter((l) => l.selfId !== item.layerId)
        .map((l) => ({
          id: `move:${l.selfId}`,
          label: strings.t(W.moveTo, { layer: layerName(l) }),
          run: () => moveTo(item, l.selfId),
        })),
      {
        id: "parent",
        label: strings.t(W.showParent),
        disabled: !parent || !byId.has(parent),
        run: () => parent && setActivate({ id: parent }),
      },
      {
        id: "locate",
        label: strings.t(W.locate),
        run: () => locate(key, item),
      },
      {
        id: "target",
        label: strings.t(M.target),
        run: () => target(item),
      },
      {
        id: "delete",
        label: strings.t(W.delete),
        keys: "Delete",
        run: () => removeItem(item),
      },
    ];
  };

  const commitRename = () => {
    if (!renaming) return;
    const { id, draft } = renaming;
    setRenaming(null);
    const was = props.rows.find((r) => r.selfId === id)?.name ?? "";
    if (draft.trim() && draft !== was)
      props.invoke(LAYERS_RENAME_COMMAND, { id, name: draft });
  };

  const onDrop = (to: LayerTreeNode) => {
    const from = dragKey ? byId.get(dragKey) : undefined;
    setDragKey(null);
    if (!from || from.id === to.id) return;
    if (from.layer && to.layer) {
      // Layer order: the engine's sibling indices, within one parent.
      if ((from.layer.parentId ?? null) !== (to.layer.parentId ?? null)) return;
      props.invoke(LAYERS_REORDER_COMMAND, {
        id: from.layer.selfId,
        fromIndex: siblingIndex.get(from.layer.selfId) ?? 0,
        toIndex: siblingIndex.get(to.layer.selfId) ?? 0,
        parentId: from.layer.parentId ?? null,
      });
      return;
    }
    if (!from.item) return;
    const m = to.layer
      ? dropMutation(from.item, { kind: "layer", layerId: to.layer.selfId })
      : to.item
        ? dropMutation(from.item, { kind: "item", node: to.item })
        : null;
    if (m) void props.run(m, "objectDrop");
  };

  const dragProps = (n: LayerTreeNode) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer?.setData("text/plain", n.id);
      // Editor ADR 288 — the Asset Export panel collects a row dropped on
      // it: the item's id rides as JSON.
      if (n.item)
        e.dataTransfer?.setData(
          PAGED_ELEMENTS_MIME,
          JSON.stringify([n.item.id]),
        );
      setDragKey(n.id);
    },
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      onDrop(n);
    },
  });

  /** A row's eye, in the column before the tree. */
  const renderEye = (n: LayerTreeNode) => {
    const { layer, item } = n;
    const owners = item ? stateOwners(factsFor(n.id), ctx) : null;
    const own = Boolean(hiddenOf(n));
    const byLayer = owners?.hidden === "layer";
    const name = layer ? layerName(layer) : item ? itemName(item) : n.label;
    const verb = strings.t(own ? M.show : M.hide);
    return (
      <button
        type="button"
        tabIndex={-1}
        {...(layer
          ? { "data-list-action": LAYERS_TOGGLE_VISIBLE_COMMAND }
          : {
              "data-object-eye": n.id,
              "data-hidden-owner": own ? "item" : byLayer ? "layer" : undefined,
            })}
        aria-label={`${verb}: ${name}`}
        title={
          byLayer
            ? strings.t(M.hiddenByLayer, { layer: owners?.layer ?? "" })
            : verb
        }
        aria-pressed={own}
        disabled={layer ? !props.can.visible : false}
        className="pg-tree-eye"
        data-off={own || byLayer || undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (layer) props.invoke(LAYERS_TOGGLE_VISIBLE_COMMAND, layer.selfId);
          else if (item) setFlag(item, "hidden");
          focusTree();
        }}
      >
        <Icon name={own || byLayer ? "ui-eye-off" : "ui-eye"} size={16} />
      </button>
    );
  };

  /** The end of a row: `late`, its menu and an open lock, which come with
   *  the pointer or the focus; a lock that holds, and `mark`, stay. */
  const renderEnd = (
    n: LayerTreeNode,
    name: string,
    late: ReactNode,
    mark: ReactNode = null,
  ) => {
    const { layer, item } = n;
    const owners = item ? stateOwners(factsFor(n.id), ctx) : null;
    const own = Boolean(lockedOf(n));
    const byLayer = !own && owners?.locked === "layer";
    const verb = strings.t(own ? M.unlock : M.lock);
    const lock = (
      <button
        type="button"
        tabIndex={-1}
        {...(layer
          ? { "data-list-action": LAYERS_TOGGLE_LOCKED_COMMAND }
          : {
              "data-object-lock": n.id,
              "data-lock-owner": own ? "item" : byLayer ? "layer" : undefined,
            })}
        aria-label={`${verb}: ${name}`}
        title={
          byLayer
            ? strings.t(M.lockedByLayer, { layer: owners?.layer ?? "" })
            : verb
        }
        aria-pressed={own}
        disabled={layer ? !props.can.locked : false}
        className="pg-tree-tool"
        onClick={(e) => {
          e.stopPropagation();
          if (layer) props.invoke(LAYERS_TOGGLE_LOCKED_COMMAND, layer.selfId);
          else if (item) setFlag(item, "locked");
          focusTree();
        }}
      >
        <Icon name={own || byLayer ? "ui-lock" : "ui-unlock"} size={16} />
      </button>
    );
    return (
      <span className="pg-tree-end">
        <span className="pg-tree-late">
          {late}
          <button
            type="button"
            tabIndex={-1}
            data-row-menu-button={n.id}
            aria-label={strings.t(M.actions, { name })}
            title={strings.t(M.actions, { name })}
            aria-haspopup="menu"
            className="pg-tree-tool"
            onClick={(e) => {
              e.stopPropagation();
              setMenuFor(n.id);
            }}
          >
            <Icon name="ui-dots" size={16} />
          </button>
          {own ? null : lock}
        </span>
        {own ? lock : null}
        {mark}
      </span>
    );
  };

  const renderLayer = (n: LayerTreeNode, l: LayerSummary) => {
    const name = layerName(l);
    const { ordered } = layerOrder(props.rows);
    const colour = layerColour(
      props.rows.length - 1 - ordered.findIndex((o) => o.selfId === l.selfId),
    );
    const editing = renaming?.id === l.selfId;
    return (
      <span
        className="pg-tree-content"
        data-list-row={l.selfId}
        data-object-layer={l.selfId}
        data-selected={props.current === l.selfId ? "true" : undefined}
        data-locked={l.locked ? "" : undefined}
        data-hidden={l.visible ? undefined : ""}
        {...dragProps(n)}
      >
        <span className="pg-tree-glyph">
          <Icon name="panel-layers" size={16} />
        </span>
        {editing ? (
          <input
            autoFocus
            aria-label={strings.t(M.rename)}
            data-list-rename={l.selfId}
            value={renaming?.draft ?? ""}
            className="pg-tree-rename"
            onChange={(e) =>
              setRenaming({ id: l.selfId, draft: e.target.value })
            }
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              else if (isEscapeKey(e)) setRenaming(null);
            }}
          />
        ) : (
          <button
            type="button"
            tabIndex={-1}
            className="pg-tree-name"
            data-strong=""
            data-list-row-select=""
            title={name}
            aria-keyshortcuts={props.can.rename ? "F2" : undefined}
            onDoubleClick={() =>
              props.can.rename &&
              setRenaming({ id: l.selfId, draft: l.name ?? "" })
            }
          >
            {name}
          </button>
        )}
        {renderEnd(
          n,
          name,
          <>
            <span
              className="pg-tree-chip pg-tree-wide"
              style={{ background: colour }}
              title={strings.t(M.layerColour)}
              data-layer-colour={colour}
              data-color-preview
            />
            {core && (
              <span className="pg-tree-note pg-tree-wide">
                {counts.get(n.id) ?? 0}
              </span>
            )}
          </>,
        )}
      </span>
    );
  };

  const renderItem = (n: LayerTreeNode, item: ObjectNode) => {
    const f = factsFor(n.id);
    const words = itemWords(item, f, ctx, strings);
    const kind = kindWord(item.kind, strings);
    const said = [words.name, words.detail].filter(Boolean).join(" ");
    const selected = selectedItems.has(n.id);
    const picture = ctx.files.has(String((item.id as { id?: unknown }).id));
    return (
      <span
        className="pg-tree-content"
        data-object-row={n.id}
        data-object-kind={item.kind}
        data-selected={selected ? "" : undefined}
        {...dragProps(n)}
      >
        <span className="pg-tree-glyph" title={kind}>
          <Icon name={kindGlyph(item.kind, picture)} size={16} />
        </span>
        <span
          className="pg-tree-name"
          data-object-words=""
          title={said ? `${kind}: ${said}` : kind}
        >
          {words.name ?? kind}
        </span>
        {renderEnd(
          n,
          itemName(item),
          <>
            {/* Drawn by the style sheet: the row's name says "page 6" after
                its words, so a "6" alone is no part of its label (WCAG
                2.5.3). */}
            {f?.page ? (
              <span
                aria-hidden="true"
                className="pg-tree-note pg-tree-folio pg-tree-wide"
                data-folio={ctx.folios.get(f.page) ?? f.page}
              />
            ) : null}
            <button
              type="button"
              tabIndex={-1}
              className="pg-tree-tool pg-tree-wide"
              aria-label={strings.t(M.target)}
              title={
                item.appearance
                  ? `${strings.t(M.target)} · ${strings.t(M.hasAppearance)}`
                  : strings.t(M.target)
              }
              data-object-target={n.id}
              data-appearance={item.appearance ? "filled" : "empty"}
              onClick={(e) => {
                e.stopPropagation();
                target(item);
              }}
            >
              <span className="pg-tree-target" />
            </button>
          </>,
          selected ? (
            <span aria-hidden="true" className="pg-tree-selected" />
          ) : null,
        )}
      </span>
    );
  };

  // Escape in the tree is the tree's (ADR 1207, the `focused` tier), as
  // in the Objects tree: it gives the focus back to the canvas and never
  // reaches the tiers below, which would clear the selection.
  useEscapeHandler({
    id: "paged.layers.tree",
    tier: "focused",
    isActive: (e) => {
      const el = box.current?.querySelector('[role="tree"]');
      return Boolean(el && e.target instanceof Node && el.contains(e.target));
    },
    resolve: () => "defer",
  });

  /** A row's accessible name: what it is, then its state. */
  const nameOfRow = (n: LayerTreeNode | null, label: string): string => {
    if (n?.layer) {
      const l = n.layer;
      return [
        layerName(l),
        core ? strings.t(M.count, { count: counts.get(n.id) ?? 0 }) : null,
        l.visible ? null : strings.t(M.hidden),
        l.locked ? strings.t(M.locked) : null,
      ]
        .filter(Boolean)
        .join(", ");
    }
    if (n?.item)
      return itemName(n.item) + itemSuffix(factsFor(n.id), ctx, strings);
    return label;
  };

  const menuNode = menuFor ? byId.get(menuFor) : undefined;

  return (
    <div
      ref={box}
      className="relative flex min-h-0 flex-1 flex-col"
      style={{ paddingBlock: 6 }}
      data-layer-objects={!core || data ? "ready" : "loading"}
    >
      {core && !data && (
        <p className="pg-panel-note px-3 py-1">{strings.t(M.loading)}</p>
      )}
      {props.show !== "all" && data && nodes.length === 0 && (
        <p role="status" className="pg-panel-note px-3 py-1">
          {strings.t(M.nothingShown, { filter: props.showName })}
        </p>
      )}
      <VirtualTree<LayerTreeNode>
        label={strings.t(M.tree)}
        nodes={nodes}
        selectedIds={selectedKeys}
        orphanLabel={strings.t(M.noLayer)}
        filter={props.filter}
        activate={activate}
        // Layers start open, groups closed.
        defaultExpanded={(n) => n.layer !== null}
        height="fill"
        look="dock"
        rowHeight={touch ? 44 : undefined}
        // A layer's members stand a little in from it, deeper ones a step
        // each.
        indent={(row) => {
          const item = row.node?.item != null || row.node === null;
          return row.depth === 0
            ? 0
            : item
              ? 4 + (row.depth - 1) * 16
              : row.depth * 16;
        }}
        renderLead={(row) =>
          row.node ? renderEye(row.node) : <span className="pg-tree-eye" />
        }
        rowName={(row) => nameOfRow(row.node, row.label)}
        rowAttrs={(row) => {
          const owners = row.node?.item
            ? stateOwners(factsFor(row.id), ctx)
            : null;
          return {
            "data-layer-tree-row": row.id,
            "data-locked": owners?.locked ? "" : undefined,
            "data-hidden": owners?.hidden ? "" : undefined,
          };
        }}
        onSelect={(_, node) => {
          if (node?.layer) props.onCurrent(node.layer.selfId);
          else if (node?.item) void selectItem(node.item.id);
        }}
        renderRow={(row) => {
          const n = row.node;
          if (!n) return row.label;
          if (n.layer) return renderLayer(n, n.layer);
          if (n.item) return renderItem(n, n.item);
          return null;
        }}
        renderToggle={(open) => (
          <Icon
            name={open ? "ui-chevron-down" : "ui-chevron-right"}
            size={16}
          />
        )}
        onRowKeyDown={(e, row) => {
          const n = row.node;
          if (!n) return;
          if (opensRowMenu(e)) {
            e.preventDefault();
            setMenuFor(row.id);
          } else if (e.key === "F2") {
            if (n.layer && props.can.rename) {
              e.preventDefault();
              setRenaming({ id: n.layer.selfId, draft: n.layer.name ?? "" });
            } else if (n.item?.kind === "TextFrame") {
              const storyId = factsFor(row.id)?.storyId;
              if (!storyId) return;
              e.preventDefault();
              edit.start(row.id, n.item.id, storyId);
            }
          } else if (deletesRow(e)) {
            e.preventDefault();
            if (n.layer) props.onRemoveLayer(n.layer.selfId);
            else if (n.item) removeItem(n.item);
          }
        }}
        onEscape={() => focusCanvasViewport({ root })}
        onWindow={setDrawn}
        attr="data-layer-tree"
        className="min-h-0 flex-1"
      />
      {menuNode && menuFor && (
        <RowMenu
          name={
            menuNode.layer
              ? layerName(menuNode.layer)
              : menuNode.item
                ? itemName(menuNode.item)
                : menuNode.label
          }
          items={menuItems(menuFor)}
          row={() =>
            box.current?.querySelector(
              `[data-tree-row="${CSS.escape(menuFor)}"]`,
            )
          }
          onLeave={() => setMenuFor(null)}
          onClose={() => {
            setMenuFor(null);
            focusTree();
          }}
        />
      )}
    </div>
  );
}

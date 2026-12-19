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
//   · A layer row: its colour, name (double-click or F2 renames), item
//     count, the eye and the lock, and its menu (Shift+F10 or the "…"
//     button): Printable, Move selection here, Rename, Layer options,
//     Delete layer, New layer. Selecting it makes it the current layer
//     (Layer options follow it).
//   · An item row: what it is and holds, its page, its state badges and
//     the appearance target. Selecting it selects the object on the
//     canvas; its menu moves it to another layer (one undo step), edits a
//     text frame's text (F2), targets it for Appearance, deletes it.
//   · Drag: a layer onto a layer reorders the layers; an item onto an item
//     takes its stacking slot (and its layer), onto a layer moves it there.
//
// While an edit context answers the layer list (ADR 023) the tree shows
// that owner's rows only: its items are its own realm.

import { useRef, useState } from "react";

import {
  Icon,
  focusCanvasViewport,
  isEscapeKey,
  useCanvasClient,
  useCurrentPage,
  useDocument,
  useEditorRoot,
  useEscapeHandler,
  useRegistries,
  useRegistryView,
  useSelection,
} from "@paged-media/shell";
import type { ElementId, LayerSummary, Mutation } from "@paged-media/client";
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
  kindWord,
  stateOwners,
  useRowContext,
  useRowFacts,
} from "../../ui/object-tree-model";
import { StateBadges } from "../../ui/A11yObjectTree";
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
  layerColour,
  pageItems,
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
});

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
  const nodes = layerTreeNodes(props.rows, items, itemName);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const { siblingIndex } = layerOrder(props.rows);
  const counts = new Map<string, number>();
  for (const n of nodes)
    if (n.item && n.parentId?.startsWith("layer:"))
      counts.set(n.parentId, (counts.get(n.parentId) ?? 0) + 1);
  const layerName = (l: LayerSummary) =>
    l.name ||
    strings.t(M.untitled, {
      n: props.rows.findIndex((r) => r.selfId === l.selfId) + 1,
    });

  // The canvas selection first: the tree reveals its first row.
  const selectedKeys = [
    ...elementSelection.map(itemKey),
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

  const W = ROW_ACTION_WORDS;
  const menuItems = (key: string): RowMenuItem[] => {
    const node = byId.get(key);
    const layer = node?.layer;
    if (layer) {
      const id = layer.selfId;
      return [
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
          run: () => props.invoke(LAYERS_ADD_COMMAND),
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

  const renderLayer = (n: LayerTreeNode, l: LayerSummary) => {
    const name = layerName(l);
    const { ordered } = layerOrder(props.rows);
    const colour = layerColour(
      props.rows.length - 1 - ordered.findIndex((o) => o.selfId === l.selfId),
    );
    const editing = renaming?.id === l.selfId;
    return (
      <span
        className="flex min-w-0 flex-1 items-center gap-1 text-xs"
        data-list-row={l.selfId}
        data-object-layer={l.selfId}
        data-selected={props.current === l.selfId ? "true" : undefined}
        data-locked={l.locked ? "" : undefined}
        data-hidden={l.visible ? undefined : ""}
        {...dragProps(n)}
      >
        <span
          className="inline-block h-3 w-3 shrink-0 rounded-[2px]"
          style={{ background: colour }}
          title={strings.t(M.layerColour)}
          data-layer-colour={colour}
          data-color-preview
        />
        {editing ? (
          <input
            autoFocus
            aria-label={strings.t(M.rename)}
            data-list-rename={l.selfId}
            value={renaming?.draft ?? ""}
            className="min-w-0 flex-1 rounded border border-input bg-background px-1 text-xs"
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
            className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left font-medium"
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
        {core && (
          <span className="pg-value text-[10px] text-muted-foreground">
            {counts.get(n.id) ?? 0}
          </span>
        )}
        <button
          type="button"
          tabIndex={-1}
          data-list-action={LAYERS_TOGGLE_VISIBLE_COMMAND}
          aria-label={`${strings.t(l.visible ? M.hide : M.show)}: ${name}`}
          title={strings.t(l.visible ? M.hide : M.show)}
          aria-pressed={!l.visible}
          disabled={!props.can.visible}
          className="flex h-4 w-4 items-center justify-center disabled:opacity-40"
          onClick={(e) => {
            e.stopPropagation();
            props.invoke(LAYERS_TOGGLE_VISIBLE_COMMAND, l.selfId);
          }}
        >
          <Icon name={l.visible ? "ui-eye" : "ui-eye-off"} size={12} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          data-list-action={LAYERS_TOGGLE_LOCKED_COMMAND}
          aria-label={`${strings.t(l.locked ? M.unlock : M.lock)}: ${name}`}
          title={strings.t(l.locked ? M.unlock : M.lock)}
          aria-pressed={l.locked}
          disabled={!props.can.locked}
          className="flex h-4 w-4 items-center justify-center disabled:opacity-40"
          onClick={(e) => {
            e.stopPropagation();
            props.invoke(LAYERS_TOGGLE_LOCKED_COMMAND, l.selfId);
          }}
        >
          <Icon name={l.locked ? "ui-lock" : "ui-unlock"} size={12} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          data-row-menu-button={n.id}
          aria-label={strings.t(M.actions, { name })}
          aria-haspopup="menu"
          className="flex h-4 w-4 items-center justify-center"
          onClick={(e) => {
            e.stopPropagation();
            setMenuFor(n.id);
          }}
        >
          <Icon name="ui-dots" size={12} />
        </button>
      </span>
    );
  };

  const renderItem = (n: LayerTreeNode, item: ObjectNode) => {
    const f = factsFor(n.id);
    const words = itemWords(item, f, ctx, strings);
    const text = [words.name, words.detail].filter(Boolean).join(" ");
    const selected = elementSelection.some((id) => itemKey(id) === n.id);
    return (
      <span
        className="flex min-w-0 flex-1 items-center gap-1 text-xs"
        data-object-row={n.id}
        data-object-kind={item.kind}
        data-selected={selected ? "" : undefined}
        {...dragProps(n)}
      >
        <span className="shrink-0">{kindWord(item.kind, strings)}</span>
        <span
          // On the selected row's tint the muted grey falls under 4.5:1.
          className={`min-w-0 flex-1 truncate ${selected ? "" : "text-muted-foreground"}`}
          data-object-words=""
          title={text || undefined}
        >
          {text}
        </span>
        <StateBadges facts={f} ctx={ctx} />
        {f?.page ? (
          <span
            aria-hidden="true"
            className={`pg-value shrink-0 text-[10px] ${selected ? "" : "text-muted-foreground"}`}
          >
            {ctx.folios.get(f.page) ?? f.page}
          </span>
        ) : null}
        <button
          type="button"
          tabIndex={-1}
          className="flex h-4 w-4 items-center justify-center"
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
          <span
            className="inline-block h-2.5 w-2.5 rounded-full border border-current"
            style={{ background: item.appearance ? "currentColor" : "none" }}
          />
        </button>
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
  const focusTree = () =>
    box.current?.querySelector<HTMLElement>('[role="tree"]')?.focus();

  return (
    <div
      ref={box}
      className="relative flex min-h-0 flex-1 flex-col"
      data-layer-objects={!core || data ? "ready" : "loading"}
    >
      {core && !data && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {strings.t(M.loading)}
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
          if (!n) return <span className="text-xs">{row.label}</span>;
          if (n.layer) return renderLayer(n, n.layer);
          if (n.item) return renderItem(n, n.item);
          return null;
        }}
        renderToggle={(open) => (
          <Icon
            name={open ? "ui-chevron-down" : "ui-chevron-right"}
            size={11}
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
          onClose={() => {
            setMenuFor(null);
            focusTree();
          }}
        />
      )}
    </div>
  );
}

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

// THE Layers panel — ADR 023 phase C, the first host-owned panel that
// RETARGETS instead of being duplicated.
//
// Before this, "Layers" existed three times: this panel (hand-rolled
// over `client.layers()`), plugin-draw's `layers-panel.tsx`, and
// plugin-image's `LayersSection`. Each was the correct LOCAL decision,
// because the platform's only two ways to put a panel on screen both
// MINT A NEW PANEL. ADR 023 inverts that: the HOST owns the panel, and
// while a plugin's edit context is active that plugin resolves the
// values the panel binds to.
//
// So this panel binds to the `"layers"` collection and to core's own op
// vocabulary (`layerMove` / `layerSetName` / `layerSetVisible` / …) —
// ALWAYS, whatever is selected. Who answers changes; the declaration
// does not. There is deliberately NOT ONE conditional on a plugin id in
// this file, and there must never be: a shared panel with product
// conditionals is worse than three honest separate ones, and it is the
// exact anti-pattern the ADR names.
//
// ONE TREE (Direct Layout 15.06, editor ADR 1248). The layer list and the
// page items on each used to be two lists, a schema list of layers over a
// separate Objects tree, so "No entries" could sit over eight objects under
// "No layer". They are one tree now (`layer-tree.tsx`, panel-kit's
// VirtualTree, the Objects tree's model): the layers front first, their
// items under them, and the items on no layer in their own group. The
// rows still read the `layers` collection through the provider seam
// (`useProvidedCollection`), so an edit context answers them as before,
// and every write is still a host command going provider-first.
//
// TWO REORDER LANES, and they are genuinely different ops on different
// id types — the thing the ADR's framing flattened into one:
//   · LAYER order is `layerMove`, which resolves to `NodeId::Layer`.
//     The wire `ElementId` has no layer variant, so it is a command,
//     `paged.layers.reorder` below.
//   · ITEM-within-parent order is `reorderElement`, on a wire
//     `ElementId` (the tree's item drag, `dropMutation`).
//
// FRONT AT TOP. `LayerSummary.z` is the designmap index and index 0 is
// the BACKMOST layer (`paged_scene::layer`: "IDML lists layers
// bottom-first … layers[0] is the backmost"); the tree draws the front
// one first, as InDesign, Illustrator and plugin-draw's own panel do,
// while the reorder command keeps the engine's sibling indices.
//
// DELETE COUNTS FIRST. The engine deletes a layer's objects with it, so a
// layer that holds any asks first; one whose count cannot be read asks too
// and offers Retry: an unknown count never acts like zero (the brief's
// 15.06; the PP fix).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  CockpitSection,
  PropertyField,
  useActiveBindingProviders,
  useCollectionPathOffered,
  useProvidedCollection,
  useObjectModel,
  useProviderFirstMutate,
  useEditorScope,
  useRegistries,
  useSelection,
  scoped,
} from "@paged-media/shell";

import type { ElementId, LayerSummary, Mutation } from "@paged-media/client";
import type { ShellObjectModelHost, ShellObjectOp } from "@paged-media/shell";
import type {
  ShellSchemaRenamePayload,
  ShellSchemaReorderPayload,
} from "@paged-media/shell";

import { defineMessages, t, useStrings } from "@paged-media/strings";

import { LayerTree } from "./layer-tree";
import { layerAddress } from "../../document/object-model";
import {
  LAYERS_ADD_COMMAND,
  LAYERS_ASSIGN_SELECTION_COMMAND,
  LAYERS_PANEL_ID,
  LAYERS_REMOVE_COMMAND,
  LAYERS_RENAME_COMMAND,
  LAYERS_REORDER_COMMAND,
  LAYERS_TOGGLE_LOCKED_COMMAND,
  LAYERS_TOGGLE_PRINTABLE_COMMAND,
  LAYERS_TOGGLE_VISIBLE_COMMAND,
} from "./layer-ids";

export {
  LAYERS_ADD_COMMAND,
  LAYERS_ASSIGN_SELECTION_COMMAND,
  LAYERS_PANEL_ID,
  LAYERS_REMOVE_COMMAND,
  LAYERS_RENAME_COMMAND,
  LAYERS_REORDER_COMMAND,
  LAYERS_TOGGLE_LOCKED_COMMAND,
  LAYERS_TOGGLE_PRINTABLE_COMMAND,
  LAYERS_TOGGLE_VISIBLE_COMMAND,
};

const M = defineMessages("app.layersPanel", {
  title: "Layers",
  moveLayer: "Move layer",
  renameLayer: "Rename layer",
  showOrHide: "Show or hide layer",
  moveSelectionToLayer: "Move the selection to this layer",
  printableToggle: "Include or exclude this layer when printing",
  lockOrUnlock: "Lock or unlock layer",
  deleteLayer: "Delete layer",
  deleteConfirm:
    "Delete “{name}” and the {count, plural, one {# object} other {# objects}} on it? Undo brings them back.",
  deleteConfirmUnknown:
    "Delete “{name}” and any objects on it? Their number could not be read. Undo brings them back.",
  deleteAnyway: "Delete anyway",
  retry: "Retry",
  cancel: "Cancel",
  newLayer: "New layer",
  defaultName: "Layer",
  document: "Document",
  layerOptionsOf: "Layer Options · {name}",
  name: "Name",
  showLayer: "Show layer",
  lockLayer: "Lock layer",
  printLayer: "Print layer",
  selectionOn: "Selection on",
  filter: "Filter layers and objects",
});

// The category its commands register under stays English (an identity);
// the shell shows it through `commandCategory.<category>`.
defineMessages("commandCategory", { Layers: "Layers" });

/** A row as the panel reads it. Structurally `LayerSummary` — the
 *  vocabulary rule means a PROVIDER's rows carry the same shape, which
 *  is exactly what lets one renderer draw both. */
type LayerRow = LayerSummary;

/** A delete that waits for the user: the layer and its objects (`null`:
 *  how many could not be read). */
interface PendingRemoval {
  id: string;
  name: string;
  count: number | null;
}

/** The writes a panel command goes through (`run` below). */
type RunWrite = (
  mutation: Mutation,
  what: string,
  objectOps?: readonly ShellObjectOp[],
) => Promise<void>;

/** Delete layer `id`; the engine deletes the page items on it with it,
 *  in one undo step. */
function removeLayer(run: RunWrite, id: string): Promise<void> {
  return run(
    { op: "layerRemove", args: { layerId: id } } as Mutation,
    "layerRemove",
    [{ op: "delete", address: layerAddress(id) }],
  );
}

/** How many page items are on layer `id`, on the pages and the masters,
 *  as the engine's selector answers it. A group is not counted: its
 *  members are. `null` when the count cannot be read (no object model,
 *  the query failed): the layer may hold objects, so the delete asks
 *  (Direct Layout, PP). */
function objectsOnLayer(
  model: ShellObjectModelHost | null,
  id: string,
): Promise<number | null> {
  if (!model) return Promise.resolve(null);
  return model.objects.query(`${layerAddress(id)} > frame`).then(
    (found) => found.filter((a) => !/(^|> )group:/.test(a)).length,
    () => null,
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PanelProps = any;

/** One Layers view's own handling of the layer commands. */
interface LayersViewHandlers {
  readonly run: ReadonlyMap<string, (payload?: unknown) => unknown>;
}

/**
 * The Layers views mounted in this editor, the one last used last: the
 * dock's panel and the document map's Layers view (15.04) can show at
 * once. The layer commands are registered while any is mounted and act
 * through the last used, so a delete that asks asks where it was chosen.
 */
const LAYERS_VIEWS = scoped("layersViews", () => ({
  views: [] as LayersViewHandlers[],
  registered: null as Array<{ dispose(): void }> | null,
}));

export function LayersPanel(_: PanelProps) {
  return <LayersView />;
}

/** The Layers view. Hosted (the document map's Layers view, 15.04) the
 *  host's search filters it and it has no filter field of its own. */
export function LayersView(props: { query?: string }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const registries = useRegistries();
  const mutate = useProviderFirstMutate();
  // The rows THE PANEL IS SHOWING, whoever answered. The commands read
  // this (a toggle needs the current flag) so a write always acts on the
  // row the user clicked, not on core's idea of it.
  const { rows, provider } = useProvidedCollection<LayerRow>("layers");
  const rowsRef = useRef<readonly LayerRow[]>([]);
  // Updated after each commit, before any input can reach a command.
  useLayoutEffect(() => {
    rowsRef.current = rows ?? [];
  });

  // ------------------------------------------------------- capability
  //
  // §18.10: "phase C must actually READ `activeProviders()` and disable
  // rather than assume". The question asked is a CAPABILITY question —
  // "does whoever owns these rows serve this path?" — and the answer is
  // a boolean. No plugin id reaches this component's logic.
  const canRename = useCollectionPathOffered("layers", "layerName");
  const canToggleVisible = useCollectionPathOffered("layers", "layerVisible");
  const canToggleLocked = useCollectionPathOffered("layers", "layerLocked");
  const active = useActiveBindingProviders();
  const selection = useSelection();
  const selectedElements = selection.elementSelection;
  // The current layer: the layer row selected (Layer Options follow it).
  const [current, setCurrent] = useState<string | null>(null);
  const [ownFilter, setFilter] = useState("");
  const hosted = props.query !== undefined;
  const filter = props.query ?? ownFilter;
  // This view's command handlers, once registered with the editor's
  // Layers views.
  const handlersRef = useRef<LayersViewHandlers | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);

  // Held in a ref for the same reason `rowsRef` is: the command objects
  // are built once and would otherwise close over the selection as it
  // was at registration time.
  const selectionRef = useRef<readonly ElementId[]>([]);
  useLayoutEffect(() => {
    selectionRef.current = selectedElements;
  });

  // The provider answering the rows, read by the delete command (built
  // once, like the rest).
  const providerRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    providerRef.current = provider ?? null;
  });
  // A delete waiting for its answer: the layer holds objects, or how many
  // could not be read.
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(
    null,
  );

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const rowById = useCallback(
    (id: string): LayerRow | undefined =>
      rowsRef.current.find((r) => r.selfId === id),
    [],
  );

  // --------------------------------------------------------- commands
  //
  // Every one goes through `useProviderFirstMutate`: offer core's own
  // op to the active providers, send it to the engine if nobody claims
  // it. The panel speaks ONE vocabulary; the translation into a
  // plugin's own realm is that plugin's business.
  //
  // ADR 323 — each write ALSO names itself as object-model ops on
  // `layer:<id>` (and the selection's addresses for `itemLayer`): when no
  // provider claims it, it lands through `host.objects` (one batch = one
  // undo step). Reorder and insert are ops the object model has no
  // property for, so they stay plain mutations.
  const objectModel = useObjectModel();
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const run = useCallback(
    async (
      mutation: Mutation,
      what: string,
      objectOps?: readonly ShellObjectOp[],
    ) => {
      const out = await mutate(mutation, objectOps);
      if (!out.applied) {
        // A claimed-but-refused write names its owner; an unclaimed one
        // that the engine rejected does not. Both are reported — a
        // silent no-op here is the class of lie the platform refuses.
        console.warn(
          `paged.layers: ${what} refused by ${out.provider ?? "the engine"}`,
          out.error,
        );
      }
    },
    [mutate],
  );

  useEffect(() => {
    const defs = [
      {
        id: LAYERS_REORDER_COMMAND,
        title: t(M.moveLayer),
        run: (payload?: unknown) => {
          const p = payload as ShellSchemaReorderPayload | undefined;
          if (!p || typeof p.id !== "string") return;
          // `toIndex` is the SOURCE sibling index — the tree keeps
          // engine indices even while drawing front-first, so this
          // command is correct in both display orders and does no
          // arithmetic of its own.
          return run(
            {
              op: "layerMove",
              args: { layerId: p.id, newIndex: p.toIndex },
            } as Mutation,
            "layerMove",
          );
        },
      },
      {
        id: LAYERS_RENAME_COMMAND,
        title: t(M.renameLayer),
        run: (payload?: unknown) => {
          const p = payload as ShellSchemaRenamePayload | undefined;
          if (!p || typeof p.id !== "string" || typeof p.name !== "string") {
            return;
          }
          return run(
            {
              op: "layerSetName",
              args: { layerId: p.id, name: p.name },
            } as Mutation,
            "layerSetName",
            [
              {
                op: "set",
                address: layerAddress(p.id),
                path: "layerName",
                value: p.name,
              },
            ],
          );
        },
      },
      {
        id: LAYERS_TOGGLE_VISIBLE_COMMAND,
        title: t(M.showOrHide),
        run: (payload?: unknown) => {
          const row =
            typeof payload === "string" ? rowById(payload) : undefined;
          if (!row) return;
          return run(
            {
              op: "layerSetVisible",
              args: { layerId: row.selfId, visible: !row.visible },
            } as Mutation,
            "layerSetVisible",
            [
              {
                op: "set",
                address: layerAddress(row.selfId),
                path: "layerVisible",
                value: !row.visible,
              },
            ],
          );
        },
      },
      {
        id: LAYERS_ASSIGN_SELECTION_COMMAND,
        title: t(M.moveSelectionToLayer),
        run: (payload?: unknown) => {
          const row =
            typeof payload === "string" ? rowById(payload) : undefined;
          if (!row) return;
          const targets = selectionRef.current;
          if (targets.length === 0) return;
          // One batch, so moving a multi-selection is ONE undo step
          // rather than N — the same rule the gridify insert follows.
          const ops: Mutation[] = targets.map(
            (el) =>
              ({
                op: "setElementProperty",
                args: {
                  elementId: el,
                  path: "itemLayer",
                  value: { type: "text", value: row.selfId },
                },
              }) as Mutation,
          );
          return run(
            ops.length === 1
              ? ops[0]
              : ({ op: "batch", args: { ops } } as Mutation),
            "itemLayer",
            objectModel
              ? targets.map((el) => ({
                  op: "set" as const,
                  address: objectModel.addressOf(el),
                  path: "itemLayer",
                  value: row.selfId,
                }))
              : undefined,
          );
        },
      },
      {
        id: LAYERS_TOGGLE_PRINTABLE_COMMAND,
        title: t(M.printableToggle),
        run: (payload?: unknown) => {
          const row =
            typeof payload === "string" ? rowById(payload) : undefined;
          if (!row) return;
          return run(
            {
              op: "layerSetPrintable",
              args: { layerId: row.selfId, printable: !row.printable },
            } as Mutation,
            "layerSetPrintable",
            [
              {
                op: "set",
                address: layerAddress(row.selfId),
                path: "layerPrintable",
                value: !row.printable,
              },
            ],
          );
        },
      },
      {
        id: LAYERS_TOGGLE_LOCKED_COMMAND,
        title: t(M.lockOrUnlock),
        run: (payload?: unknown) => {
          const row =
            typeof payload === "string" ? rowById(payload) : undefined;
          if (!row) return;
          return run(
            {
              op: "layerSetLocked",
              args: { layerId: row.selfId, locked: !row.locked },
            } as Mutation,
            "layerSetLocked",
            [
              {
                op: "set",
                address: layerAddress(row.selfId),
                path: "layerLocked",
                value: !row.locked,
              },
            ],
          );
        },
      },
      {
        id: LAYERS_REMOVE_COMMAND,
        title: t(M.deleteLayer),
        run: async (payload?: unknown) => {
          if (typeof payload !== "string") return;
          // The engine deletes a layer's objects with it, so a layer that
          // holds any asks first, as InDesign does, and so does one whose
          // count could not be read. A provider's rows are its own realm:
          // it answers for what deleting one takes.
          const count = providerRef.current
            ? 0
            : await objectsOnLayer(objectModel, payload);
          if (count === null || count > 0) {
            setPendingRemoval({
              id: payload,
              name: rowById(payload)?.name || payload,
              count,
            });
            return;
          }
          return removeLayer(run, payload);
        },
      },
      {
        id: LAYERS_ADD_COMMAND,
        title: t(M.newLayer),
        run: () =>
          run(
            {
              op: "layerInsert",
              // Position 0 is the BACKMOST slot, so a new layer appears
              // at the BOTTOM of a front-first list. InDesign adds above
              // the current layer; matching that needs a selection-aware
              // insert and is a separate change — this keeps the old
              // panel's behaviour rather than quietly altering it.
              args: { position: 0, name: t(M.defaultName) },
            } as Mutation,
            "layerInsert",
          ),
      },
    ];
    // Two views can be mounted at once (dockview holds two across a
    // layout swap; the document map shows Layers beside the dock's), and
    // the registry throws on a duplicate id: the commands are registered
    // once, while any view is mounted, and act through the last used.
    const host = scope.get(LAYERS_VIEWS);
    const me: LayersViewHandlers = {
      run: new Map(defs.map((d) => [d.id, d.run])),
    };
    handlersRef.current = me;
    host.views.push(me);
    if (!host.registered)
      host.registered = defs
        .filter((d) => !registries.commands.get(d.id))
        .map((d) =>
          registries.commands.register({
            id: d.id,
            title: d.title,
            category: "Layers",
            handler: (_paged: unknown, payload?: unknown) =>
              host.views[host.views.length - 1]?.run.get(d.id)?.(payload),
          }),
        );
    return () => {
      host.views.splice(host.views.indexOf(me), 1);
      if (host.views.length > 0) return;
      host.registered?.forEach((h) => h.dispose());
      host.registered = null;
    };
  }, [registries, run, rowById, objectModel, scope]);

  // The view used last takes the commands (its delete asks in it).
  const used = () => {
    const me = handlersRef.current;
    const views = scope.get(LAYERS_VIEWS).views;
    const at = me ? views.indexOf(me) : -1;
    if (at < 0 || at === views.length - 1) return;
    views.splice(at, 1);
    views.push(me!);
  };

  const onAdd = () => {
    void registries.commands.invoke(LAYERS_ADD_COMMAND);
  };
  const invoke = (command: string, payload?: unknown) => {
    void registries.commands.invoke(command, payload);
  };
  /** Count the layer's objects again (the Retry of an unknown count). */
  const recount = (removal: PendingRemoval) => {
    void objectsOnLayer(objectModel, removal.id).then((count) => {
      if (count === 0) {
        setPendingRemoval(null);
        void removeLayer(run, removal.id);
      } else setPendingRemoval({ ...removal, count });
    });
  };

  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const ownerNote = useMemo(() => {
    if (!provider) return null;
    const owner = active.find((p) => p.plugin === provider);
    return owner ? `${provider} · ${owner.contextType}` : provider;
  }, [provider, active]);

  const shown = rows ?? [];
  // Layer Options follow the layer row chosen, else the front layer.
  const currentRow =
    shown.find((r) => r.selfId === current) ??
    [...shown].sort((a, b) => b.z - a.z)[0] ??
    null;

  return (
    <div
      className="flex h-full min-h-0 flex-col text-sm"
      data-layers="ready"
      data-layers-source={provider ?? "core"}
      data-layers-hosted={hosted || undefined}
      onPointerDownCapture={used}
      onFocusCapture={used}
    >
      <div className="flex items-center justify-between gap-2 border-b border-input p-1">
        {/* "Provided by" — the ADR's own affordance. It is DISPLAY: the
            user is told which content type they are looking at, and no
            code reads it. */}
        <span className="pg-ui-xs px-1" style={{ color: "var(--pg-muted-fg)" }}>
          {ownerNote ?? strings.t(M.document)}
        </span>
        <button
          type="button"
          className="rounded px-2 py-0.5 hover:bg-muted/60"
          data-action="add-layer"
          onClick={onAdd}
        >
          {strings.t(M.newLayer)}
        </button>
      </div>
      {hosted ? null : (
        <input
          type="search"
          aria-label={strings.t(M.filter)}
          placeholder={strings.t(M.filter)}
          data-layers-filter=""
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="mx-1 my-1 h-6 rounded border border-input bg-background px-2 text-xs"
        />
      )}
      {/* The inline question the variants and checkpoint panels ask
          before an edit that takes more than it names. */}
      {pendingRemoval && (
        <div
          data-layer-remove-confirm={pendingRemoval.id}
          role="group"
          aria-label={strings.t(M.deleteLayer)}
          className="flex flex-col gap-1.5 border-b border-input p-2"
        >
          <span>
            {pendingRemoval.count === null
              ? strings.t(M.deleteConfirmUnknown, { name: pendingRemoval.name })
              : strings.t(M.deleteConfirm, {
                  name: pendingRemoval.name,
                  count: pendingRemoval.count,
                })}
          </span>
          <div className="flex gap-1.5">
            {pendingRemoval.count === null && (
              <button
                type="button"
                data-layer-remove-retry=""
                className="rounded px-2 py-0.5 hover:bg-muted/60"
                onClick={() => recount(pendingRemoval)}
              >
                {strings.t(M.retry)}
              </button>
            )}
            <button
              type="button"
              data-layer-remove-go=""
              className="rounded px-2 py-0.5 hover:bg-muted/60"
              onClick={() => {
                setPendingRemoval(null);
                void removeLayer(run, pendingRemoval.id);
              }}
            >
              {strings.t(
                pendingRemoval.count === null ? M.deleteAnyway : M.deleteLayer,
              )}
            </button>
            <button
              type="button"
              data-layer-remove-cancel=""
              className="rounded px-2 py-0.5 hover:bg-muted/60"
              onClick={() => setPendingRemoval(null)}
            >
              {strings.t(M.cancel)}
            </button>
          </div>
        </div>
      )}
      <LayerTree
        rows={shown}
        provider={provider ?? null}
        current={current}
        onCurrent={setCurrent}
        can={{
          rename: canRename,
          visible: canToggleVisible,
          locked: canToggleLocked,
        }}
        filter={filter}
        invoke={invoke}
        onRemoveLayer={(id) => invoke(LAYERS_REMOVE_COMMAND, id)}
        onOptions={(id) => {
          setCurrent(id);
          setOptionsOpen(true);
        }}
        run={run}
      />
      {!provider && currentRow && (
        <LayerOptions
          key={`${currentRow.selfId}:${optionsOpen}`}
          row={currentRow}
          open={optionsOpen}
        />
      )}
    </div>
  );
}

// ADR 323 — Layer Options: the current layer's properties as schema-driven
// fields on `layer:<id>` (each a `set` = one undo step, "Bind to data…"
// + badge), and the selection's layer (`itemLayer`, one batch over the
// selected items). Bound to the layer row chosen (its row menu's Layer
// options…, or selecting it), never to a second chooser.
const LAYER_OPTION_FIELDS: ReadonlyArray<{ path: string; label: string }> = [
  { path: "layerName", label: M.name },
  { path: "layerVisible", label: M.showLayer },
  { path: "layerLocked", label: M.lockLayer },
  { path: "layerPrintable", label: M.printLayer },
];

function LayerOptions({ row, open }: { row: LayerRow; open: boolean }) {
  const strings = useStrings();
  const address = layerAddress(row.selfId);
  const targets = [address];
  return (
    <CockpitSection
      title={strings.t(M.layerOptionsOf, { name: row.name ?? "" })}
      defaultOpen={open}
    >
      <div className="flex flex-col gap-1.5 pb-2" data-layer-options={address}>
        {LAYER_OPTION_FIELDS.map((f) => (
          <PropertyField
            key={f.path}
            path={f.path}
            label={strings.t(f.label)}
            targets={targets}
            schemaKind={address}
          />
        ))}
        <PropertyField
          path="itemLayer"
          label={strings.t(M.selectionOn)}
          style="collection"
          collection="layers"
        />
      </div>
    </CockpitSection>
  );
}

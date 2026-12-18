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
// WHAT IS DECLARED VS WHAT IS CODE
//   · the LIST is schema (phase B's tree / drag-reorder / inline
//     rename), so the retargeting read lane lives in the platform
//     (`schema-panel-renderer` → `useProvidedCollection`) and every
//     other schema list inherits it;
//   · the CHROME (the "New layer" button) is host React, because the
//     schema tier has no button widget and faking one would be worse;
//   · the COMMANDS are host React, because they are the WRITE lane and
//     every one of them goes provider-first through
//     `useProviderFirstMutate`.
//
// TWO REORDER LANES, and they are genuinely different ops on different
// id types — the thing the ADR's framing flattened into one:
//   · LAYER order is `layerMove`, which resolves to `NodeId::Layer`.
//     The wire `ElementId` has no layer variant, so the schema's
//     `reorderElement` lane cannot express it. Hence the `command`
//     lane, and hence `paged.layers.reorder` below.
//   · ITEM-within-parent order is `reorderElement`, on a wire
//     `ElementId`. A provider serving element-shaped rows honours the
//     panel's `layerMove` by translating it in ITS OWN realm — which is
//     precisely the reconciliation §18.10 describes, and why the panel
//     needs no branch to get both.
//
// FRONT AT TOP. `LayerSummary.z` is the designmap index and index 0 is
// the BACKMOST layer (`paged_scene::layer`: "IDML lists layers
// bottom-first … layers[0] is the backmost"). The old hand-rolled panel
// rendered that verbatim, so it showed the backmost layer at the TOP —
// the opposite of InDesign, Illustrator and plugin-draw's own panel.
// `displayOrder: "frontFirst"` fixes it in the widget, where sibling
// INDICES stay the engine's, so the reorder command needs no arithmetic
// and cannot drift from the display.
//
// ONE CAPABILITY LOST IN THE MIGRATION — RESTORED 2026-08-22 (B2). The
// schema list tier gained a per-row `state` field (schema type ->
// renderer -> leaf, the leaf being the only tier that holds the row), so
// the toggles below now read `Hide`/`Show`, `Lock`/`Unlock` and
// `Printable`/`Not printable` from each row's own flag. The original
// note is kept below because it is the reason the fix went into the
// WIDGET tier rather than this panel: a `binding`-lane row set here
// would have taken the read out of the platform seam, and three other
// list panels would still be missing it.
//
// The original note: the
// old panel drew eye / lock / print GLYPHS reflecting each row's own
// flag. The schema list tier has no per-row state indicator — only
// static-label action buttons — so the toggles here work but do not
// show their state. That is a WIDGET-tier gap (an icon/state column on
// `SchemaListSpec`), not a seam gap, and it is recorded rather than
// papered over with a `binding`-lane row set that would take the read
// out of the platform seam and put it back in one panel.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  CatalogRegistryProvider,
  CockpitSection,
  PropertyField,
  PAGED_LIST,
  SchemaPanelRenderer,
  createLocalBindingsSurface,
  scoped,
  useScoped,
  useActiveBindingProviders,
  useCollectionPathOffered,
  useProvidedCollection,
  useObjectModel,
  useOperationFeedback,
  useProviderFirstMutate,
  useRegistries,
  useSelection,
  type ShellPanelSchema,
  type ShellSchemaRenamePayload,
  type ShellSchemaReorderPayload,
} from "@paged-media/shell";

import type { ElementId, LayerSummary, Mutation } from "@paged-media/client";
import type { ShellObjectModelHost, ShellObjectOp } from "@paged-media/shell";

import {
  defineMessages,
  t,
  useStrings,
  type Strings,
} from "@paged-media/strings";

import { useConfirm } from "@paged-media/panel-kit";

import { appCatalogRegistry } from "../catalog-registry";
import { LayerObjects } from "./layer-objects";
import { layerAddress } from "../../document/object-model";

export const LAYERS_PANEL_ID = "paged.layers";

export const LAYERS_REORDER_COMMAND = "paged.layers.reorder";
export const LAYERS_ASSIGN_SELECTION_COMMAND = "paged.layers.assignSelection";
export const LAYERS_TOGGLE_PRINTABLE_COMMAND = "paged.layers.togglePrintable";
export const LAYERS_RENAME_COMMAND = "paged.layers.rename";
export const LAYERS_TOGGLE_VISIBLE_COMMAND = "paged.layers.toggleVisible";
export const LAYERS_TOGGLE_LOCKED_COMMAND = "paged.layers.toggleLocked";
export const LAYERS_REMOVE_COMMAND = "paged.layers.remove";
export const LAYERS_ADD_COMMAND = "paged.layers.add";

const SELECTED_BINDING = "paged.layers.selected";
/** Capability gates published from `activeProviders()` — see
 *  `useCollectionPathOffered`. A control whose path the ACTIVE owner
 *  does not declare is a control that cannot work, so it is disabled
 *  rather than left to write into a row core has never heard of. */
const CAN_RENAME_BINDING = "paged.layers.canRename";
const CAN_TOGGLE_VISIBLE_BINDING = "paged.layers.canToggleVisible";
const CAN_TOGGLE_LOCKED_BINDING = "paged.layers.canToggleLocked";
/** Gates "Move selection here" on there BEING a selection. Unlike the
 *  three above this is not a capability question about the row owner —
 *  `itemLayer` is a core PropertyPath on the element, not a layer-row
 *  path — it is simply "is there anything to move". */
const CAN_ASSIGN_BINDING = "paged.layers.canAssignSelection";

// In the editor's scope so dock close/reopen keeps the published gates — the
// same reason the schema-tree demo panel holds its surface here.
const LAYERS_BINDINGS = scoped("layers-panel", () =>
  createLocalBindingsSurface(),
);

const M = defineMessages("app.layersPanel", {
  title: "Layers",
  hide: "Hide",
  show: "Show",
  unlock: "Unlock",
  lock: "Lock",
  moveSelectionHere: "Move selection here",
  printable: "Printable",
  notPrintable: "Not printable",
  delete: "Delete",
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
  deleteGone: "“{name}” is no longer in the document. Nothing was deleted.",
  deleteCountChanged:
    "“{name}” now holds {count, plural, one {# object} other {# objects}}. Nothing was deleted: ask again to delete them.",
  deleteCountUnread:
    "The objects on “{name}” could not be counted again. Nothing was deleted.",
  deleteAction: "delete the layer {name}",
  deleted:
    "Deleted the layer “{name}” and {count, plural, =0 {no objects} one {# object} other {# objects}} on it",
  deletedUncounted: "Deleted the layer “{name}” and the objects on it",
  newLayer: "New layer",
  defaultName: "Layer",
  document: "Document",
  layerOptions: "Layer Options",
  name: "Name",
  showLayer: "Show layer",
  lockLayer: "Lock layer",
  printLayer: "Print layer",
  selectionOn: "Selection on",
});

// The category its commands register under stays English (an identity);
// the shell shows it through `commandCategory.<category>`.
defineMessages("commandCategory", { Layers: "Layers" });

/** The panel's schema, in the editor's words. */
const layersSchema = (strings: Strings): ShellPanelSchema => ({
  id: LAYERS_PANEL_ID,
  title: strings.t(M.title),
  sections: [
    {
      rows: [
        {
          widget: PAGED_LIST,
          list: {
            // The ONE declaration the whole ADR turns on. It names a
            // CORE collection and nothing else; the active plugin edit
            // context may answer it instead of the engine, and this
            // panel never learns which.
            items: { kind: "documentCollection", collection: "layers" },
            labelField: "name",
            idField: "selfId",
            selectionBinding: SELECTED_BINDING,
            // `LayerSummary.parentId` (protocol 60) is a layer GROUP
            // pointer — the flat-summary wall ADR 023's own phase-A
            // notes recorded, closed in core so a real tree can render.
            tree: { parentField: "parentId" },
            // Front at top: the DTP convention, and the opposite of the
            // engine's sibling order. See the module header.
            displayOrder: "frontFirst",
            rename: {
              action: { kind: "command", command: LAYERS_RENAME_COMMAND },
              enabled: { bind: CAN_RENAME_BINDING },
            },
            // The command lane, because layer order is `layerMove` and
            // the wire `ElementId` cannot address a layer. Measured, not
            // assumed — see the module header.
            reorder: {
              action: { kind: "command", command: LAYERS_REORDER_COMMAND },
            },
            actions: [
              {
                // B2 — the row's own flag picks the label, so a hidden
                // layer READS hidden. The schema list tier had no
                // per-row state until now, which is why this panel's
                // module header recorded the loss rather than faking it:
                // the toggles worked and showed nothing, and a row said
                // `Layer 1 [Hide/show] [Lock/unlock]` whether the layer
                // was visible or hidden.
                label: strings.t(M.hide),
                state: { field: "visible", labelWhenOff: strings.t(M.show) },
                // PN-358: glyphs, as InDesign's Layers panel draws them, so
                // four toggles leave the name its column.
                icon: "ui-eye",
                iconWhenOff: "ui-eye-off",
                action: {
                  kind: "command",
                  command: LAYERS_TOGGLE_VISIBLE_COMMAND,
                },
                enabled: { bind: CAN_TOGGLE_VISIBLE_BINDING },
              },
              {
                label: strings.t(M.unlock),
                state: { field: "locked", labelWhenOff: strings.t(M.lock) },
                icon: "ui-lock",
                iconWhenOff: "ui-unlock",
                action: {
                  kind: "command",
                  command: LAYERS_TOGGLE_LOCKED_COMMAND,
                },
                enabled: { bind: CAN_TOGGLE_LOCKED_BINDING },
              },
              {
                // C-35 (protocol 62). Layer membership used to be a
                // BIRTH-only property — the seven Layer* mutations
                // managed the layer LIST and nothing wrote which layer
                // an item was on, so this panel could show the tree and
                // never let anything into it. `PropertyPath::ItemLayer`
                // closed that on the wire; this is the affordance.
                //
                // A per-layer "move the selection here" rather than
                // item rows under each layer: the list is bound to the
                // `layers` collection through the provider seam, and
                // synthesising item rows in this panel would take the
                // read back out of that seam — which the module header
                // argues against at length. Sending the selection to a
                // layer is the verb a designer actually reaches for.
                label: strings.t(M.moveSelectionHere),
                icon: "ui-target",
                action: {
                  kind: "command",
                  command: LAYERS_ASSIGN_SELECTION_COMMAND,
                },
                enabled: { bind: CAN_ASSIGN_BINDING },
              },
              {
                // `layerSetPrintable` is capability-verified on the wire
                // and was simply absent from this panel.
                label: strings.t(M.printable),
                state: {
                  field: "printable",
                  labelWhenOff: strings.t(M.notPrintable),
                },
                icon: "ui-print",
                iconWhenOff: "ui-minus",
                action: {
                  kind: "command",
                  command: LAYERS_TOGGLE_PRINTABLE_COMMAND,
                },
              },
              {
                label: strings.t(M.delete),
                action: { kind: "command", command: LAYERS_REMOVE_COMMAND },
              },
            ],
          },
        },
      ],
    },
  ],
});

/** A row as the panel reads it. Structurally `LayerSummary` — the
 *  vocabulary rule means a PROVIDER's rows carry the same shape, which
 *  is exactly what lets one renderer draw both. */
type LayerRow = LayerSummary;

/** The writes a panel command goes through (`run` below); true when the
 *  write landed. */
type RunWrite = (
  mutation: Mutation,
  what: string,
  objectOps?: readonly ShellObjectOp[],
) => Promise<boolean>;

/** Delete layer `id`; the engine deletes the page items on it with it,
 *  in one undo step. */
function removeLayer(run: RunWrite, id: string): Promise<boolean> {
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

export function LayersPanel(_: PanelProps) {
  const layersBindings = useScoped(LAYERS_BINDINGS);
  const strings = useStrings();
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
  useEffect(() => {
    layersBindings.publish(CAN_RENAME_BINDING, canRename);
    layersBindings.publish(CAN_TOGGLE_VISIBLE_BINDING, canToggleVisible);
    layersBindings.publish(CAN_TOGGLE_LOCKED_BINDING, canToggleLocked);
    layersBindings.publish(CAN_ASSIGN_BINDING, selectedElements.length > 0);
  }, [
    canRename,
    canToggleVisible,
    canToggleLocked,
    selectedElements.length,
    layersBindings,
  ]);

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
  // A delete waiting for its answer (the layer holds objects): the kit's
  // confirmation (Direct Layout 11.34, §32 Destructive), named by the
  // layer and its count, Cancel first, both read again before it runs.
  const confirmRemoval = useConfirm();
  const confirmRef = useRef(confirmRemoval);
  useLayoutEffect(() => {
    confirmRef.current = confirmRemoval;
  });
  const feedback = useOperationFeedback();
  const addRef = useRef<HTMLButtonElement>(null);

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
      return out.applied;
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
          const name = rowById(payload)?.name || payload;
          // Done: say what went, offer Undo, and keep the focus in the
          // panel when it was on the row that went.
          const removed = async () => {
            if (!(await removeLayer(run, payload))) return;
            feedback.report({
              action: t(M.deleteAction, { name }),
              outcome: "success",
              prominent: true,
              title:
                count === null
                  ? t(M.deletedUncounted, { name })
                  : t(M.deleted, { name, count }),
              document: "changed",
              undo: true,
              source: "paged.layers",
              key: `paged.layers|remove|${payload}`,
            });
            // The focus on the row that goes (its Delete) would fall to the
            // page with it: the panel's next control takes it.
            const at = document.activeElement;
            const onRow =
              at?.closest(`[data-list-row="${CSS.escape(payload)}"]`) != null;
            if (!at || at === document.body || !at.isConnected || onRow)
              addRef.current?.focus();
          };
          if (count === null || count > 0) {
            confirmRef.current.confirm(
              `remove:${payload}`,
              () => void removed(),
              {
                question:
                  count === null
                    ? t(M.deleteConfirmUnknown, { name })
                    : t(M.deleteConfirm, { name, count }),
                action: t(M.deleteLayer),
                // The same layer, holding the same objects, when the
                // delete is confirmed.
                recheck: async () => {
                  if (!rowById(payload)) return t(M.deleteGone, { name });
                  const now = providerRef.current
                    ? 0
                    : await objectsOnLayer(objectModel, payload);
                  if (now === count) return null;
                  return now === null
                    ? t(M.deleteCountUnread, { name })
                    : t(M.deleteCountChanged, { name, count: now });
                },
              },
            );
            return;
          }
          return removed();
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
    // dockview can briefly hold two instances across a layout swap and
    // the registry throws on a duplicate id — register idempotently.
    const handles = defs
      .filter((d) => !registries.commands.get(d.id))
      .map((d) =>
        registries.commands.register({
          id: d.id,
          title: d.title,
          category: "Layers",
          handler: (_paged: unknown, payload?: unknown) => d.run(payload),
        }),
      );
    return () => handles.forEach((h) => h.dispose());
  }, [registries, run, rowById, objectModel, feedback]);

  // The page items' writes go through the same door; they need no answer.
  const runObjects = async (mutation: Mutation, what: string) => {
    await run(mutation, what);
  };

  const onAdd = () => {
    void registries.commands.invoke(LAYERS_ADD_COMMAND);
  };

  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const ownerNote = useMemo(() => {
    if (!provider) return null;
    const owner = active.find((p) => p.plugin === provider);
    return owner ? `${provider} · ${owner.contextType}` : provider;
  }, [provider, active]);

  return (
    <div
      className="text-sm"
      data-layers="ready"
      data-layers-source={provider ?? "core"}
    >
      <div className="flex items-center justify-between gap-2 border-b border-input p-1">
        {/* "Provided by" — the ADR's own affordance. It is DISPLAY: the
            user is told which content type they are looking at, and no
            code reads it. */}
        <span className="pg-ui-xs px-1" style={{ color: "var(--pg-muted-fg)" }}>
          {ownerNote ?? strings.t(M.document)}
        </span>
        <button
          ref={addRef}
          type="button"
          className="rounded px-2 py-0.5 hover:bg-muted/60"
          data-action="add-layer"
          onClick={onAdd}
        >
          {strings.t(M.newLayer)}
        </button>
      </div>
      {/* The seam host is already in context (PagedShell publishes it
          above the dock); only the CATALOG registry is panel-local. */}
      <CatalogRegistryProvider registry={appCatalogRegistry()}>
        <SchemaPanelRenderer
          schema={layersSchema(strings)}
          bindings={layersBindings}
        />
      </CatalogRegistryProvider>
      {/* The inline question the variants and checkpoint panels ask
          before an edit that takes more than it names. */}
      {confirmRemoval.armed !== null && (
        <div
          data-layer-remove-confirm={confirmRemoval.armed.slice(
            "remove:".length,
          )}
          className="border-b border-input p-2"
        >
          {confirmRemoval.dialogFor(confirmRemoval.armed)}
        </div>
      )}
      {/* WP4.6 — the page items on each layer (sublayers, select by row,
          locate, target circles, drag reorder). Core's rows only: an edit
          context answering the layer list owns its own items. */}
      {!provider && rows && <LayerObjects layers={rows} run={runObjects} />}
      {!provider && rows && rows.length > 0 && <LayerOptions rows={rows} />}
    </div>
  );
}

// ADR 323 — Layer Options: one layer's properties as schema-driven
// fields on `layer:<id>` (each a `set` = one undo step, "Bind to data…"
// + badge), and the selection's layer (`itemLayer`, one batch over the
// selected items).
const LAYER_OPTION_FIELDS: ReadonlyArray<{ path: string; label: string }> = [
  { path: "layerName", label: M.name },
  { path: "layerVisible", label: M.showLayer },
  { path: "layerLocked", label: M.lockLayer },
  { path: "layerPrintable", label: M.printLayer },
];

function LayerOptions({ rows }: { rows: readonly LayerRow[] }) {
  const strings = useStrings();
  const [pick, setPick] = useState("");
  const id = rows.some((r) => r.selfId === pick) ? pick : rows[0]!.selfId;
  const address = layerAddress(id);
  const targets = [address];
  return (
    <CockpitSection title={strings.t(M.layerOptions)} defaultOpen={false}>
      <div className="flex flex-col gap-1.5 pb-2" data-layer-options={address}>
        <select
          data-layer-options-select=""
          className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
          value={id}
          onChange={(e) => setPick(e.target.value)}
        >
          {rows.map((r) => (
            <option key={r.selfId} value={r.selfId}>
              {r.name}
            </option>
          ))}
        </select>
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

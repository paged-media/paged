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

// B-01 list widget + G3 applyEntity — the IN-REPO CONSUMER PROOF.
//
// A schema-driven panel (pure data, rendered through the SAME
// `SchemaPanelRenderer` the bundle host injects) exercising the
// schema v1.1 collection tier end-to-end against a REAL document
// collection:
//
//   · a `paged.list` row bound to `documentCollection:swatches` —
//     row label from `name`, mono secondary from `kind`, id from
//     `selfId`;
//   · row SELECTION published back through the panel's bindings
//     (`demo.selectedSwatch`) — proven by the gated readout row
//     below it, which appears only once a row is selected (the
//     B-01 derived-bound-value gate, unchanged);
//   · a G3 `applyEntity` action ("Fill") applying the row's swatch
//     id to the element selection's `frameFillColor` as a ColorRef —
//     the standard setElementProperty mutation channel;
//   · a COMMAND action ("Stroke") dispatching a registered command
//     with the row id as payload; the handler (registered on panel
//     mount) applies the swatch to `frameStrokeColor`, so the
//     command lane does something real, never fake-interactive.
//
// Driven end-to-end by tests/e2e/schema-list-panel.spec.ts.
//
// DL-23.03 (ADR 1248): the panel names its target first — Stroke or Fill,
// the production Swatches panel's words — and the list's search finds a
// test swatch. The arrows move the row highlight and Enter applies the
// highlighted swatch to the named target: the target's action is the
// list's `primary` one (schema v1.3), so the keyboard runs the same write
// the button does.

import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import {
  CatalogRegistryProvider,
  createLocalBindingsSurface,
  scoped,
  useScoped,
  PAGED_LIST,
  PAGED_READOUT,
  SchemaPanelRenderer,
  useCanvasClient,
  useRegistries,
  useSelection,
  type ShellPanelSchema,
} from "@paged-media/shell";
import type { Mutation, Value } from "@paged-media/client";
import {
  defineMessages,
  t,
  useStrings,
  type Strings,
} from "@paged-media/strings";

import { appCatalogRegistry } from "../catalog-registry";
import { mutateReported } from "@paged-media/shell";

export const SCHEMA_LIST_DEMO_PANEL_ID = "paged.schema-list-demo";
export const DEMO_APPLY_STROKE_COMMAND = "paged.demo.applySwatchStroke";
const SELECTED_BINDING = "demo.selectedSwatch";
/** True while the target is Fill; Stroke otherwise (the default). */
const TARGET_FILL_BINDING = "demo.targetFill";

// In the editor's scope: the panel's published-bindings store survives dock
// tab close/reopen (selection state is UI state, not document state).
const DEMO_BINDINGS = scoped("schema-list-demo-panel", () =>
  createLocalBindingsSurface(),
);

const M = defineMessages("app.schemaListDemoPanel", {
  title: "Swatch List (schema)",
  swatches: "Swatches",
  fill: "Fill",
  stroke: "Stroke",
  selected: "Selected",
  rowSelected: "swatch row selected",
  applyStroke: "Apply swatch to stroke (schema demo)",
  target: "Target",
  find: "Find a test swatch",
});

// The palette shows a command's category through `commandCategory.<cat>`;
// the category itself stays English (an identity). The tree demo's
// commands share it.
defineMessages("commandCategory", {
  Demo: "Demo",
});

const demoSchema = (strings: Strings): ShellPanelSchema => ({
  id: SCHEMA_LIST_DEMO_PANEL_ID,
  title: strings.t(M.title),
  sections: [
    {
      title: strings.t(M.swatches),
      rows: [
        {
          widget: PAGED_LIST,
          list: {
            items: { kind: "documentCollection", collection: "swatches" },
            labelField: "name",
            secondaryField: "kind",
            idField: "selfId",
            selectionBinding: SELECTED_BINDING,
            search: { placeholder: strings.t(M.find) },
            actions: [
              {
                label: strings.t(M.fill),
                action: {
                  kind: "applyEntity",
                  path: "frameFillColor",
                  valueType: "colorRef",
                },
                // Enter applies to the named target (v1.3).
                primary: { bind: TARGET_FILL_BINDING },
              },
              {
                label: strings.t(M.stroke),
                action: { kind: "command", command: DEMO_APPLY_STROKE_COMMAND },
                primary: { bind: TARGET_FILL_BINDING, negate: true },
              },
            ],
          },
        },
        {
          // Gated on the list's published selection binding — renders
          // only once a row is selected (the publish-back proof).
          widget: PAGED_READOUT,
          props: {
            label: strings.t(M.selected),
            text: strings.t(M.rowSelected),
          },
          visible: { bind: SELECTED_BINDING },
        },
      ],
    },
  ],
});

export function SchemaListDemoPanel() {
  const demoBindings = useScoped(DEMO_BINDINGS);
  const strings = useStrings();
  const client = useCanvasClient();
  const registries = useRegistries();
  const { elementSelection } = useSelection();
  // The command handler reads the CURRENT selection, not the mount-time
  // snapshot.
  const currentSelection = useEffectEvent(() => elementSelection);

  useEffect(() => {
    // Idempotent under a re-mount race (two instances can briefly
    // overlap across a re-mount; the registry throws on dup ids).
    if (registries.commands.get(DEMO_APPLY_STROKE_COMMAND)) return;
    const handle = registries.commands.register({
      id: DEMO_APPLY_STROKE_COMMAND,
      title: t(M.applyStroke),
      category: "Demo",
      handler: (_paged, payload) => {
        const swatchId = typeof payload === "string" ? payload : null;
        if (!swatchId) return;
        const value = { type: "colorRef", value: swatchId } as Value;
        // One batch over the selection: one undo step (PN-356).
        const ops: Mutation[] = currentSelection().map((id) => ({
          op: "setElementProperty",
          args: { elementId: id, path: "frameStrokeColor", value },
        }));
        if (ops.length === 0) return;
        void mutateReported(
          client,
          ops.length === 1 ? ops[0]! : { op: "batch", args: { ops } },
        );
      },
    });
    return () => handle.dispose();
  }, [registries, client]);

  const targetFill = useSyncExternalStore(
    (on) => {
      const sub = demoBindings.onDidChange((name) => {
        if (name === TARGET_FILL_BINDING) on();
      });
      return () => sub.dispose();
    },
    () => demoBindings.get(TARGET_FILL_BINDING) === true,
  );
  const setTarget = (fill: boolean) =>
    demoBindings.publish(TARGET_FILL_BINDING, fill);

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        role="group"
        aria-label={strings.t(M.target)}
        className="flex gap-[4px] px-3 pt-3"
        data-demo-target={targetFill ? "fill" : "stroke"}
      >
        {[false, true].map((fill) => (
          <button
            key={fill ? "fill" : "stroke"}
            type="button"
            aria-pressed={targetFill === fill}
            data-demo-target-option={fill ? "fill" : "stroke"}
            className="cursor-pointer rounded-[6px] border px-[8px] text-[11px] leading-[22px]"
            style={{
              borderColor: "var(--pg-border)",
              background:
                targetFill === fill ? "var(--selected-bg)" : "var(--pg-bg)",
              color: "var(--pg-fg)",
            }}
            onClick={() => setTarget(fill)}
          >
            {strings.t(fill ? M.fill : M.stroke)}
          </button>
        ))}
      </div>
      <SchemaPanelRenderer
        schema={demoSchema(strings)}
        bindings={demoBindings}
      />
    </CatalogRegistryProvider>
  );
}

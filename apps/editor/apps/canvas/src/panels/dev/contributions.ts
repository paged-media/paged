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

// The dev folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { ComponentLibraryPanel } from "./stub-panels";
import { ReplPanel } from "./repl-panel";
import { SchemaListDemoPanel } from "./schema-list-demo-panel";
import { SchemaTreeDemoPanel } from "./schema-tree-demo-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const DEV_PANELS = {
  componentLibrary: {
    id: "paged.component-library",
    get title() {
      return t(M.componentLibrary);
    },
    component: ComponentLibraryPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-component",
    // A "coming soon" card: no component library behind it (ADR 207,
    // amendment of 2026-12-17). Development builds only.
    unbacked: true,
  },
  schemaListDemo: {
    // B-01/G3 (schema v1.1) — the list-widget + applyEntity CONSUMER
    // PROOF: a schema-driven panel over the REAL swatches collection
    // (row selection published back as a binding; Fill = applyEntity
    // write, Stroke = command dispatch with the row id as payload).
    // Rendered through the SAME SchemaPanelRenderer the bundle host
    // injects. Driven by tests/e2e/schema-list-panel.spec.ts.
    id: "paged.schema-list-demo",
    devOnly: true,
    get title() {
      return t(M.schemaListDemo);
    },
    component: SchemaListDemoPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  schemaTreeDemo: {
    // Schema v1.2 — the TREE ROWS / DRAG-REORDER / INLINE RENAME
    // consumer proof (ADR 023 phase B). Two declared lists: the real
    // scene outline as a tree whose drag emits the engine's
    // `reorderElement`, and the live `layers` collection whose rename
    // and reorder go through commands (`layerSetName` / `layerMove`
    // are dedicated ops, not property writes). NOT the Layers panel —
    // phase C owns that. Driven by tests/e2e/schema-tree-panel.spec.ts.
    id: "paged.schema-tree-demo",
    devOnly: true,
    get title() {
      return t(M.schemaTreeDemo);
    },
    component: SchemaTreeDemoPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  repl: {
    id: "paged.repl",
    devOnly: true,
    get title() {
      return t(M.repl);
    },
    component: ReplPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
} satisfies Record<string, PanelContribution>;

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

// The output folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import {
  AssetExportPanel,
  AttributesPanel,
  CheckWorkspacePanel,
  ContractPanel,
  PreflightPanel,
  PublicationHealthPanel,
  SeparationsPanel,
} from "../lazy-panels";
import { ConstraintsPanel } from "./constraints-panel";
import { ExportCenterPanel } from "./export-center-panel";
import { ExportInspectorPanel, OutputsPanel } from "./export-views";
import { ExportTaggingPanel } from "./export-tagging-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const OUTPUT_PANELS = {
  exportCenter: {
    id: "paged.export-center",
    get title() {
      return t(M.exportCenter);
    },
    component: ExportCenterPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-export",
  },
  preflight: {
    id: "paged.preflight",
    get title() {
      return t(M.preflight);
    },
    component: PreflightPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  separations: {
    id: "paged.separations",
    get title() {
      return t(M.separations);
    },
    component: SeparationsPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-swatch-fill",
  },
  publicationHealth: {
    id: "paged.publication-health",
    get title() {
      return t(M.publicationHealth);
    },
    component: PublicationHealthPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-warn",
  },
  contract: {
    // Editor ADR 1236 — the publication contract and its readiness.
    id: "paged.publication-contract",
    get title() {
      return t(M.contract);
    },
    component: ContractPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  check: {
    // Direct Layout PN-2 — the Check workspace replaces Prepress: Overview,
    // Findings, Rules, Plates, Inks and Import over their own panels.
    id: "paged.check",
    get title() {
      return t(M.check);
    },
    // The mode it replaced, by its name (English and the editor's).
    get aliases() {
      return [...new Set(["Prepress", t(M.prepress)])];
    },
    component: CheckWorkspacePanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-shield",
  },
  constraints: {
    // Editor ADR 1233 — the document's design constraints.
    id: "paged.constraints",
    get title() {
      return t(M.constraints);
    },
    component: ConstraintsPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  outputs: {
    id: "paged.outputs",
    get title() {
      return t(M.outputs);
    },
    component: OutputsPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-export",
  },
  exportInspector: {
    id: "paged.export-inspector",
    get title() {
      return t(M.exportInspector);
    },
    component: ExportInspectorPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-export",
  },
  attributes: {
    // SDK Phase 5 (v1 sweep) — Attributes editor. v1 surface
    // is the Nonprinting toggle. Per `panel-catalog-and-sdk-
    // extension.md` §6 Tier 5.
    id: "paged.attributes",
    get title() {
      return t(M.attributes);
    },
    component: AttributesPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  assetExport: {
    // Editor ADR 288 — Asset Export: page items, artboards and pages
    // at several scales as PNG, JPEG, WebP, TIFF, SVG and PDF. The id is
    // the dock slot of the former Object Export Options concept.
    id: "paged.object-export",
    get title() {
      return t(M.assetExport);
    },
    component: AssetExportPanel,
    defaultDock: "right",
    defaultGroup: "output",
    icon: "ui-export",
  },
  exportTagging: {
    // Style → HTML tag/CSS class/PDF tag mapping for EPUB + tagged
    // PDF.
    id: "paged.export-tagging",
    get title() {
      return t(M.exportTagging);
    },
    component: ExportTaggingPanel,
    defaultDock: "right",
    defaultGroup: "output",
    icon: "ui-export",
    // A concept: the mapping waits on style-level export-metadata writes.
    // Development builds only (ADR 207, amendment of 2026-12-17).
    unbacked: true,
  },
} satisfies Record<string, PanelContribution>;

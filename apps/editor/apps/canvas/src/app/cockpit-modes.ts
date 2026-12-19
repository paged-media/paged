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

// The six workflow modes, the header's built-in workspaces. Each mode is a
// VIEW over the registered panels: `slots` says which lead its docks. The
// shell renders, this file declares.

import type { ModeContribution } from "@paged-media/shell";

import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.cockpitModes", {
  design: "Design",
  designBlurb: "Composition, typography, grids, components",
  content: "Content",
  contentBlurb: "Safe text editing, stories, review flow",
  check: "Check",
  checkBlurb: "Issues, findings, rules, plates, inks and the import report",
  dataLayout: "Data layout",
  dataLayoutBlurb: "Structured data → repeatable pages",
  review: "Review",
  reviewBlurb: "Comments, approvals, versions",
  export: "Export",
  exportBlurb: "Multi-format publishing",
});

export const COCKPIT_MODES: ModeContribution[] = [
  {
    id: "design",
    paletteSuggestions: ["paged.file.openIdml"],
    get title() {
      return t(M.design);
    },
    icon: "panel-canvas",
    order: 10,
    get blurb() {
      return t(M.designBlurb);
    },
    // Direct Layout's reference docks are Design's own arrangement.
    referenceDocks: true,
    slots: {
      left: "paged.document-map",
      // Layers, not the component library: the library is a "coming
      // soon" card, and it held the second-most prominent tab of the
      // default workspace.
      tabs: ["paged.properties", "paged.swatches", "paged.layers"],
    },
  },
  {
    id: "content",
    get title() {
      return t(M.content);
    },
    icon: "panel-character",
    order: 20,
    get blurb() {
      return t(M.contentBlurb);
    },
    // UX audit F-23 — the mode leads with what works: the Stories list on
    // the left, Character and Paragraph in the dock; Story status (the
    // selected story's fit, chain and page growth, Direct Layout 17.12) is
    // the last tab.
    slots: {
      left: "paged.stories",
      tabs: ["paged.character", "paged.paragraph", "paged.story-inspector"],
    },
  },
  {
    id: "prepress",
    // Direct Layout PN-2: the Check workspace replaces Prepress (its id
    // stays, so a stored mode and `setMode("prepress")` still reach it).
    get title() {
      return t(M.check);
    },
    icon: "ui-shield",
    order: 30,
    get blurb() {
      return t(M.checkBlurb);
    },
    slots: {
      left: "paged.check",
      inspector: "paged.output-readiness",
    },
  },
  {
    id: "data",
    paletteSuggestions: [
      "media.paged.data.command.importData",
      "media.paged.data.command.lowerBinding",
    ],
    get title() {
      return t(M.dataLayout);
    },
    icon: "ui-database",
    order: 40,
    get blurb() {
      return t(M.dataLayoutBlurb);
    },
    // The Data menu is a context menu (it shows while a binding is
    // selected or entered); in this mode it is the workspace's own.
    menus: ["Data"],
    // Editor ADR 1245 — the data workspace: the paged.data bundle's one
    // panel whose tabs are the six steps (connect, records, bind, preview,
    // validate, publish), in place of the sources on the left and the
    // Bindings and Dataset tabs on the right. The left is the pages the
    // data fills. No canvas override — bound content renders INTO the
    // document, so the real canvas IS the generated-layout preview.
    slots: {
      left: "paged.pages",
      tabs: ["media.paged.data.panel.workspace"],
    },
  },
  {
    id: "review",
    // UX audit F-23 — the header does not offer the mode (still reachable as
    // a mode, e.g. `__canvas.setMode`). Its bar is the review task
    // (Direct Layout 09.62: threads, Show pin, Reply, Resolve, Return); no
    // approval is offered while there is nowhere to store a decision.
    placeholder: true,
    get title() {
      return t(M.review);
    },
    icon: "ui-comment",
    order: 50,
    get blurb() {
      return t(M.reviewBlurb);
    },
    slots: {
      left: "paged.comments",
      inspector: "paged.review-inspector",
    },
  },
  {
    id: "export",
    paletteSuggestions: ["paged.file.exportPdf", "paged.library.exportAse"],
    get title() {
      return t(M.export);
    },
    icon: "ui-export",
    order: 60,
    get blurb() {
      return t(M.exportBlurb);
    },
    slots: {
      left: "paged.outputs",
      inspector: "paged.export-inspector",
      canvas: "panel:paged.export-center",
    },
  },
];

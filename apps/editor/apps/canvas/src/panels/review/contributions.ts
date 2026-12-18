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

// The review folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { HistoryPanel } from "./history-panel";
import {
  CommentsPanel,
  ImportReportPanel,
  JournalPanel,
  LibraryPanel,
  XRayPanel,
} from "../lazy-panels";
import {
  OutputReadinessPanel,
  ReviewInspectorPanel,
  StoryInspectorPanel,
} from "./mode-inspectors";
import { ProblemsPanel } from "./problems-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const REVIEW_PANELS = {
  comments: {
    id: "paged.comments",
    get title() {
      return t(M.comments);
    },
    component: CommentsPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-comment",
  },
  storyInspector: {
    id: "paged.story-inspector",
    get title() {
      return t(M.storyInspector);
    },
    component: StoryInspectorPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "panel-paragraph",
    // Story status (Direct Layout 17.12): the selected story's live fit,
    // chain, final frame, language and page growth, all read from the
    // engine, so it ships (ADR 207, amendment of 2026-12-18).
  },
  outputReadiness: {
    id: "paged.output-readiness",
    get title() {
      return t(M.outputReadiness);
    },
    component: OutputReadinessPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  reviewInspector: {
    id: "paged.review-inspector",
    get title() {
      return t(M.reviewInspector);
    },
    component: ReviewInspectorPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-pin",
  },
  // Editor ADR 285 — every undo step by name (engine ADR 1030), click to
  // go back to one; snapshots; the active edit context's own steps.
  history: {
    id: "paged.history",
    get title() {
      return t(M.history);
    },
    component: HistoryPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
    icon: "ui-history",
  },
  problems: {
    // paged.web W-05 — the host problems panel: consumes
    // `host.diagnostics` from EVERY loaded bundle via the injected
    // sink (problems-store), not just inline in a plugin's own panel.
    id: "paged.problems",
    get title() {
      return t(M.problems);
    },
    // Its former name, in English and the editor's language (Direct
    // Layout PN-2, ADR 1248): the finder still answers it.
    get aliases() {
      return [...new Set(["Problems", t(M.formerProblems)])];
    },
    component: ProblemsPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  importReport: {
    // Editor ADR 1222 — the compatibility report: what every import and
    // export could not carry (engine ADR 1097's loss entries), explained,
    // with where it stood.
    id: "paged.import-report",
    get title() {
      return t(M.importReport);
    },
    component: ImportReportPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  xray: {
    // Editor ADR 1237 — Document X-Ray, the "Why?" inspector: the engine's
    // facts on why the selection looks and behaves as it does.
    id: "paged.xray",
    get title() {
      return t(M.xray);
    },
    component: XRayPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  journal: {
    // ADR 025 — the journal: a LOCAL flight recorder. Sits beside Problems
    // because they are the two halves of the same question and are read
    // together: Problems is what is wrong with the DOCUMENT, the journal is
    // what the PROGRAM did. Nothing here is ever transmitted.
    id: "paged.journal",
    get title() {
      return t(M.journal);
    },
    component: JournalPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  library: {
    // ADR 180 — Document ▸ Versions (Direct Layout 15.08): this document's
    // versions in the local library (save = a version; restore commits an
    // old one again on top) and the other documents kept there.
    id: "paged.library",
    get title() {
      return t(M.library);
    },
    // Its former name (English and the editor's).
    get aliases() {
      return [...new Set(["Library", t(M.libraryFormer)])];
    },
    component: LibraryPanel,
    defaultDock: "right",
  },
} satisfies Record<string, PanelContribution>;

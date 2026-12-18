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

// The ml folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { AIAssistant } from "@paged-media/shell";
import { GenerateImagePanel, ModelsPanel } from "../lazy-panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const ML_PANELS = {
  aiAssistant: {
    // ADR 221 — the one place Claude works: Ask (suggestions and requests,
    // beside the publication's issues and a local fit check, ADR 1241),
    // New document from a brief, and each run's progress.
    id: "paged.ai-assistant",
    get title() {
      return t(M.aiAssistant);
    },
    component: AIAssistant,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  generateImage: {
    // Editor ADR 313 — Generate Image: a prompt into any image frame.
    id: "paged.generate-image",
    get title() {
      return t(M.generateImage);
    },
    component: GenerateImagePanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  models: {
    // Editor ADR 290 — Settings ▸ Models: the ML service's models (install
    // with consent, licence acknowledgement, quantisation, disk use, GPU
    // detection, the local image model's host and files).
    id: "paged.models",
    get title() {
      return t(M.models);
    },
    component: ModelsPanel,
    defaultDock: "right",
    defaultGroup: "workspace",
  },
} satisfies Record<string, PanelContribution>;

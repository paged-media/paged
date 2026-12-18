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

// The options folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import {
  ColorGroupOptionsPanel,
  FieldOptionsPanel,
  GradientOptionsPanel,
  GuidesPanel,
  SwatchOptionsPanel,
  TextVariablesPanel,
} from "./object-options-panels";
import { ObjectOptionsPanel } from "./object-options-panel";
import { ConditionOptionsPanel } from "../type/condition-details";
import { NumberingListOptionsPanel } from "../type/named-lists";
import {
  MasterDefinitionPanel,
  PagesSectionsPanel,
} from "../pages/module/panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const OPTIONS_PANELS = {
  objectOptions: {
    id: "paged.object-options",
    get title() {
      return t(M.objectOptions);
    },
    component: ObjectOptionsPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  swatchOptions: {
    id: "paged.swatch-options",
    get title() {
      return t(M.swatchOptions);
    },
    component: SwatchOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  gradientOptions: {
    id: "paged.gradient-options",
    get title() {
      return t(M.gradientOptions);
    },
    component: GradientOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  textVariables: {
    id: "paged.text-variables",
    get title() {
      return t(M.textVariables);
    },
    component: TextVariablesPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  colorGroupOptions: {
    id: "paged.color-group-options",
    get title() {
      return t(M.colorGroupOptions);
    },
    component: ColorGroupOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  numberingListOptions: {
    id: "paged.numbering-list-options",
    get title() {
      return t(M.numberingListOptions);
    },
    component: NumberingListOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  conditionOptions: {
    id: "paged.condition-options",
    get title() {
      return t(M.conditionOptions);
    },
    component: ConditionOptionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  masterOptions: {
    id: "paged.master-options",
    get title() {
      return t(M.masterOptions);
    },
    component: MasterDefinitionPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  textFields: {
    id: "paged.text-fields",
    get title() {
      return t(M.textFields);
    },
    component: FieldOptionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  sectionOptions: {
    id: "paged.section-options",
    get title() {
      return t(M.sectionOptions);
    },
    component: PagesSectionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  guides: {
    id: "paged.guides",
    get title() {
      return t(M.guides);
    },
    component: GuidesPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
} satisfies Record<string, PanelContribution>;

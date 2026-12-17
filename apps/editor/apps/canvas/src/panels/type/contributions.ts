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

// The type folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { BulletsPanel } from "./bullets-panel";
import { CharacterPanel } from "./character-panel";
import { ConditionSetsPanel } from "./condition-sets-panel";
import { ConditionsPanel } from "./conditions-panel";
import { FontsPanel } from "./fonts-panel";
import { GlyphsPanel } from "./glyphs-panel";
import { IndexPanel } from "./index-panel";
import { ParagraphPanel } from "./paragraph-panel";
import { TabsPanel } from "./tabs-panel";
import { TextFrameOptionsPanel } from "./text-frame-options-panel";
import { TextWrapPanel } from "./text-wrap-panel";
import { TypographyPanel } from "../lazy-panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const TYPE_PANELS = {
  conditions: {
    // SDK Phase 5 (v1 sweep) — Conditions list. Read-only expert
    // leaf consuming useCollection<ConditionSummary>("conditions").
    // Per-condition visibility toggle lands with
    // `Operation::SetConditionVisible`.
    id: "paged.conditions",
    get title() {
      return t(M.conditions);
    },
    component: ConditionsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  conditionSets: {
    id: "paged.condition-sets",
    get title() {
      return t(M.conditionSets);
    },
    component: ConditionSetsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  index: {
    id: "paged.index",
    get title() {
      return t(M.index);
    },
    component: IndexPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  fonts: {
    id: "paged.fonts",
    get title() {
      return t(M.fonts);
    },
    component: FontsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  character: {
    // SDK Phase 3 — Character panel rendered as a declarative
    // composition over `@paged-media/catalog`. Bindings target content-
    // scope (the current text selection mapped to an
    // ElementId.storyRange); the apply arm at
    // (NodeId::StoryRange, Character*) commits each edit.
    id: "paged.character",
    get title() {
      return t(M.character);
    },
    component: CharacterPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  paragraph: {
    // SDK Phase 3 — Paragraph panel. Content-scope bindings;
    // apply layer rounds the range to whole paragraphs.
    id: "paged.paragraph",
    get title() {
      return t(M.paragraph);
    },
    component: ParagraphPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  textFrameOptions: {
    // SDK Phase 5 (v1 sweep) — Text Frame Options. Element-scope
    // binding to frameInsetSpacing (the [top, left, bottom, right]
    // in pt). Vertical-justify + columns + auto-sizing rows join
    // as their apply arms ship.
    id: "paged.text-frame-options",
    get title() {
      return t(M.textFrameOptions);
    },
    component: TextFrameOptionsPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  textWrap: {
    // SDK Phase 5 (v1 sweep) — Text Wrap. Element-scope bindings
    // to frameTextWrapMode (toggle-group) + frameTextWrapOffsets
    // (bounds). Both share the same Option<TextWrap> backing
    // field — the apply layer preserves the unset half.
    id: "paged.text-wrap",
    get title() {
      return t(M.textWrap);
    },
    component: TextWrapPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  typography: {
    // Editor ADR 1238 — the Typography Debugger: the story's lines, how
    // tightly each is set and why it broke there; a change previewed in a
    // copy before it is applied.
    id: "paged.typography",
    get title() {
      return t(M.typography);
    },
    component: TypographyPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  tabs: {
    // W2.4 — LIVE: the stop editor rides the whole-list
    // `paragraphTabStops` path (protocol v28).
    id: "paged.tabs",
    get title() {
      return t(M.tabs);
    },
    component: TabsPanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "ui-flow",
  },
  glyphs: {
    // PARTIALLY LIVE — the glyph grid inserts via insertText at
    // the caret; font scope awaits the font registry.
    id: "paged.glyphs",
    get title() {
      return t(M.glyphs);
    },
    component: GlyphsPanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "panel-character",
  },
  bulletsNumbering: {
    // W2.4 — PARTIALLY LIVE: list type + bullet glyph + numbering
    // format ride the v28 list-authoring text paths; list
    // definitions / level / position remain seams.
    id: "paged.bullets-numbering",
    get title() {
      return t(M.bulletsNumbering);
    },
    component: BulletsPanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "ui-rows",
  },
} satisfies Record<string, PanelContribution>;

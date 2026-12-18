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

// The Pathfinder panel (paged.pathfinder; Direct Layout 18.19, paged.draw
// ADR 370). Three tabs keep multi-path operations apart from anchor work:
//
//  · COMBINE (`pathfinder-combine.tsx`): the selected paths front to back,
//    four primary results previewed on the actual shapes with the
//    surviving style named, Apply and Cancel; the other operations
//    (Divide, Trim, Merge, Crop, Outline, Minus back) as a gallery.
//  · EDIT PATH: the path verbs as typed core commands (ADR 323 §4).
//  · CONVERT: Convert shape and the corner option, seams until the engine
//    has their operations.
//
// Shape modes keep the FRONT path by real stacking order (front − back);
// the region verbs take their operands top to bottom. Refusals are the
// engine's reason in words (the panel kit's refusalText).

import { useState } from "react";

import { Tab, TabList } from "@paged-media/panel-kit";
import { useSelection, Icon } from "@paged-media/shell";

import { CoreCommandButton } from "../../commands/core-command-dialog";
import { CORE_COMMAND_ENTRIES } from "../../commands/core-command-entries";
import { defineMessages, useStrings } from "@paged-media/strings";
import { KitSelect } from "@paged-media/ui";

import { PathfinderCombine } from "./pathfinder-combine";

const M = defineMessages("app.pathfinderPanel", {
  combine: "Combine",
  editPath: "Edit path",
  convert: "Convert",
  sections: "Pathfinder",
  toRectangle: "Convert to rectangle",
  toEllipse: "Convert to ellipse",
  toPolygon: "Convert to polygon",
  toLine: "Convert to line",
  seam: "{hint} — awaiting engine support",
  paths: "Paths",
  convertShape: "Convert shape",
  corner: "Corner",
  cornerSample: "Rounded · 4 pt",
});

const SHAPES = [
  { icon: "tool-rectangle", hint: M.toRectangle },
  { icon: "tool-ellipse", hint: M.toEllipse },
  { icon: "tool-polygon", hint: M.toPolygon },
  { icon: "tool-line", hint: M.toLine },
];

// The path verbs plus opacity mask and step-and-repeat (their menu groups
// split when the Object menu got real submenus).
const PATH_ENTRIES = CORE_COMMAND_ENTRIES.filter(
  (e) => e.group === "path" || e.group === "clip" || e.group === "duplicate",
);

type Section = "combine" | "edit" | "convert";

const SECTIONS: [Section, string][] = [
  ["combine", M.combine],
  ["edit", M.editPath],
  ["convert", M.convert],
];

export function PathfinderPanel() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const [section, setSection] = useState<Section>("combine");

  return (
    <div className="p-3 flex flex-col gap-2" data-pathfinder-panel="ready">
      <TabList
        label={strings.t(M.sections)}
        className="flex gap-1"
        data-pathfinder-sections=""
      >
        {SECTIONS.map(([id, label]) => (
          <Tab
            key={id}
            selected={section === id}
            data-pathfinder-section={id}
            onClick={() => setSection(id)}
            style={{
              height: 26,
              padding: "0 9px",
              borderRadius: "var(--radius-md)",
              border: "none",
              background:
                section === id ? "var(--pg-selected-ref)" : "transparent",
              color:
                section === id ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
              fontSize: 12,
              fontWeight: section === id ? 600 : 500,
            }}
          >
            {strings.t(label)}
          </Tab>
        ))}
      </TabList>
      {section === "combine" ? <PathfinderCombine /> : null}
      {section === "edit" ? (
        <>
          {/* ADR 323 §4 — the path verbs as typed core commands: point
              edits, close / join, outline stroke, offset, faces, type on a
              path, opacity masks, step and repeat. Each opens the generated
              form prefilled from the selection; Run = one undo step. */}
          <div className="pg-label">{strings.t(M.paths)}</div>
          <div className="flex flex-wrap gap-[5px]" data-path-commands="">
            {PATH_ENTRIES.map((e) => (
              <CoreCommandButton
                key={e.op}
                op={e.op}
                label={e.title.replace(/^[^:]+:\s*/, "").replace(/…$/, "")}
                title={e.title}
                testId={`path-${e.op}`}
                disabled={!elementSelection.length}
                prefill={e.prefill}
              />
            ))}
          </div>
        </>
      ) : null}
      {section === "convert" ? (
        <>
          {/* Engine gap — no convert-shape / corner-option Operations. */}
          <div className="pg-label">{strings.t(M.convertShape)}</div>
          <div className="flex gap-[5px]" data-convert-shape-seam>
            {SHAPES.map((s) => (
              <button
                key={s.icon}
                type="button"
                disabled
                data-seam
                title={strings.t(M.seam, { hint: strings.t(s.hint) })}
                className="w-[34px] h-[30px] rounded-[6px] border border-input bg-background text-muted-foreground opacity-55 flex items-center justify-center"
              >
                <Icon name={s.icon} size={16} />
              </button>
            ))}
          </div>
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {strings.t(M.corner)}
            </span>
            <KitSelect
              aria-label={strings.t(M.corner)}
              value=""
              soft
              disabled
              data-seam
            >
              <option value="">{strings.t(M.cornerSample)}</option>
            </KitSelect>
          </div>
        </>
      ) : null}
    </div>
  );
}

/*
 * This file is part of paged (https://paged.media).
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

// Text in a table cell on the bar (study 09.21): the cell context's own
// group, first, so the path back to the cell never leaves the bar. It
// names the cell the text is in ("B3", the table commands' one A1 label)
// and offers Select cell, the table's own command: the caret leaves and
// the cell is selected, its fill, borders and neighbours as they were
// (the cell range's bar, CB-2a). The text's controls are the range's
// (`./range`): every text group applies in a cell, the held style for
// the next text included (`insertAt` carries it on the cell's own text).
// The target chip's Cell | Cell text switch is the level (`BarTarget`).

import { useContentSelection, useRegistries } from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import {
  TABLE_COMMAND_IDS,
  tableCellLabel,
} from "../../commands/target-commands/table";
import { textBar, type TextBarContribution } from "./kit";
import { TEXT } from "./messages";

const CELL = [BAR_CONTEXT.cell] as const;

/** The cell the text selection is in, by its A1 name; "…" outside one. */
function CellName() {
  const strings = useStrings();
  const cell = useContentSelection().contentSelection?.cell ?? null;
  return (
    <span
      data-control-field="cell-name"
      title={strings.t(TEXT.cellTitle)}
      style={readout}
    >
      {cell ? tableCellLabel(cell).cell : "…"}
    </span>
  );
}

/** Up to the cell: the table's Select cell. */
function SelectCell() {
  const strings = useStrings();
  const registries = useRegistries();
  return (
    <button
      type="button"
      data-control-field="select-cell"
      title={strings.t(TEXT.selectCellTitle)}
      onClick={() =>
        void registries.commands
          .invoke(TABLE_COMMAND_IDS.selectCell)
          .catch(() => {})
      }
      style={buttonStyle}
    >
      {strings.t(TEXT.selectCell)}
    </button>
  );
}

export function cellContribution(): TextBarContribution {
  const { g, c } = textBar();
  return {
    groups: [
      // Before the paragraph style (10): where the text is comes first.
      g("cellText", t(TEXT.cellText), CELL, 5, {
        priority: 90,
        collapse: "never",
        detail: { panel: "paged.table" },
      }),
    ],
    controls: [
      c("cellName", "cellText", t(TEXT.cell), CELL, {
        type: "readout",
        minWidth: 32,
        aliases: ["A1", "table"],
        render: CellName,
      }),
      c("selectCell", "cellText", t(TEXT.selectCell), CELL, {
        type: "action",
        minWidth: 76,
        aliases: ["up", "cell", "table"],
        render: SelectCell,
      }),
    ],
  };
}

const readout: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const buttonStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

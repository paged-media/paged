/**
 * paged.sheet — the menu bar entries.
 *
 * A top-level `Spreadsheets` menu (Plugins ▸ Spreadsheets; it was `Sheet`),
 * plus the one verb that belongs in the host's Insert menu: importing a
 * workbook MINTS a page item, Insert ▸ Documents and embeds ▸ Spreadsheet…
 * (it was Object ▸ Insert spreadsheet…).
 *
 * Registered through `contribute.menu()`.
 *
 * The verb that puts a range or a chart on the page reads "Place … on
 * page" here, in the command titles and in the panels alike. The command
 * ids keep their older `lower…ToFrame` names, which are API.
 * */

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

const C = "media.paged.sheet.command";

/** A row: `[path, command suffix, group, formerPaths]`. The sheet's own
 *  verbs are the Spreadsheets directory (Plugins ▸ Spreadsheets, and the
 *  contextual menu while a sheet is active; editor ADR 1248, the design
 *  brief's chapter 33). It was the Sheet menu: every row names its former
 *  path, and "Sheet" stays a word search finds it by. */
type Row = [
  path: string,
  suffix: string,
  group: string,
  formerPaths?: readonly string[],
];

const ENTRIES: Row[] = [
  [
    "Spreadsheets/New blank workbook",
    "newWorkbook",
    "workbook",
    ["Sheet/New blank workbook"],
  ],
  ["Spreadsheets/Add sheet", "addSheet", "workbook", ["Sheet/Add sheet"]],
  [
    "Spreadsheets/Open sheet grid",
    "openGrid",
    "grid",
    ["Sheet/Open sheet grid"],
  ],
  [
    "Spreadsheets/Show grid in frame",
    "showGridInFrame",
    "grid-frame",
    ["Sheet/Show grid in frame"],
  ],
  [
    "Spreadsheets/Hide grid in frame",
    "hideGridInFrame",
    "grid-frame",
    ["Sheet/Hide grid in frame"],
  ],
  [
    "Spreadsheets/Place selection on page",
    "lowerToFrame",
    "place",
    ["Sheet/Place selection on page"],
  ],
  [
    "Spreadsheets/Place chart on page",
    "lowerChartToFrame",
    "place",
    ["Sheet/Place chart on page"],
  ],
  [
    "Spreadsheets/Paginate into threaded frames",
    "paginateToChain",
    "place",
    ["Sheet/Paginate into threaded frames"],
  ],
  [
    "Spreadsheets/Insert rows",
    "insertRows",
    "structure",
    ["Sheet/Insert rows"],
  ],
  [
    "Spreadsheets/Delete rows",
    "deleteRows",
    "structure",
    ["Sheet/Delete rows"],
  ],
  [
    "Spreadsheets/Insert columns",
    "insertColumns",
    "structure",
    ["Sheet/Insert columns"],
  ],
  [
    "Spreadsheets/Delete columns",
    "deleteColumns",
    "structure",
    ["Sheet/Delete columns"],
  ],
  ["Spreadsheets/Sort range…", "sortRange", "edit", ["Sheet/Sort range…"]],
  [
    "Spreadsheets/Find & replace…",
    "findReplace",
    "edit",
    ["Sheet/Find & replace…"],
  ],
  [
    "Spreadsheets/Copy cells",
    "copySelection",
    "clipboard",
    ["Sheet/Copy cells"],
  ],
  [
    "Spreadsheets/Paste into sheet",
    "pasteSelection",
    "clipboard",
    ["Sheet/Paste into sheet"],
  ],
  [
    "Spreadsheets/Style from cell",
    "styleFromCell",
    "style",
    ["Sheet/Style from cell"],
  ],
  [
    "Spreadsheets/New sheet from dataset",
    "sheetFromDataset",
    "dataset",
    ["Sheet/New sheet from dataset"],
  ],
  [
    "Spreadsheets/Export sheet as CSV…",
    "exportCsv",
    "files",
    ["Sheet/Export sheet as CSV…"],
  ],
  [
    "Spreadsheets/R1C1 reference style",
    "toggleR1C1",
    "view",
    ["Sheet/R1C1 reference style"],
  ],
  ["Spreadsheets/New comment…", "newComment", "review", ["Sheet/New comment…"]],
];

/** The rows in the host's own menus, `[path, command suffix, group, order,
 *  formerPaths]`: Spreadsheet… first among Insert ▸ Documents and embeds,
 *  in the host's content section. */
const HOST_MENU_ROWS: [
  path: string,
  suffix: string,
  group: string,
  order: number,
  formerPaths?: readonly string[],
][] = [
  [
    "Insert/Documents and embeds/Spreadsheet…",
    "importXlsx",
    "content",
    50,
    ["Object/Insert spreadsheet…"],
  ],
];

/** The directory's former name, a word search finds its rows by. */
const FORMER_DIRECTORY = ["Sheet"];

/** The right-click rows of the sheet's frame surface (`Context/…`, shown
 *  only while the sheet context is active; extensions ADR 334). */
const CONTEXT_ENTRIES: [path: string, suffix: string, group: string][] = [
  ["Context/Cut", "cutSelection", "clipboard"],
  ["Context/Copy", "copySelection", "clipboard"],
  ["Context/Paste", "pasteSelection", "clipboard"],
  ["Context/Paste special…", "pasteSpecial", "clipboard"],
  ["Context/Insert rows", "insertRows", "structure"],
  ["Context/Insert columns", "insertColumns", "structure"],
  ["Context/Delete rows", "deleteRows", "structure"],
  ["Context/Delete columns", "deleteColumns", "structure"],
  ["Context/Clear contents", "clearCells", "clear"],
  ["Context/Sort…", "sortRange", "data"],
  ["Context/Format cells…", "formatCells", "format"],
  ["Context/Data validation…", "dataValidation", "data"],
  ["Context/Circle invalid data", "circleInvalid", "data"],
  ["Context/Filter", "toggleFilter", "data"],
  ["Context/Hide", "hideSelection", "outline"],
  ["Context/Unhide", "unhideSelection", "outline"],
  ["Context/Group", "groupSelection", "outline"],
  ["Context/Ungroup", "ungroupSelection", "outline"],
  ["Context/Goal Seek…", "goalSeek", "data"],
  ["Context/New comment…", "newComment", "review"],
];

/** Register every entry; one Disposable drops them all. */
export function contributeMenu(host: BundleHost): Disposable {
  const handles: Disposable[] = [];
  const perGroup = new Map<string, number>();
  for (const [path, suffix, group, formerPaths] of ENTRIES) {
    const n = (perGroup.get(group) ?? 0) + 1;
    perGroup.set(group, n);
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order: n * 10,
        formerPaths,
        aliases: FORMER_DIRECTORY,
      }),
    );
  }
  for (const [path, suffix, group, order, formerPaths] of HOST_MENU_ROWS) {
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order,
        formerPaths,
        aliases: FORMER_DIRECTORY,
      }),
    );
  }
  CONTEXT_ENTRIES.forEach(([path, suffix, group], i) => {
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order: (i + 1) * 10,
        scope: { editContext: "sheet" },
      }),
    );
  });
  host.log.info(`contributed ${handles.length} menu entries`);
  return {
    dispose() {
      for (const h of handles) h.dispose();
      handles.length = 0;
    },
  };
}

/** Exported for the bundle's own test: every row of the menu bar,
 *  `[path, command suffix, group, formerPaths]`, the host menus' last. */
export const MENU_ENTRIES: readonly Row[] = [
  ...ENTRIES,
  ...HOST_MENU_ROWS.map(([path, suffix, group, , formerPaths]): Row => [
    path,
    suffix,
    group,
    formerPaths,
  ]),
];
export const HOST_MENU_ENTRIES = HOST_MENU_ROWS;
export const MENU_COMMAND_PREFIX = C;

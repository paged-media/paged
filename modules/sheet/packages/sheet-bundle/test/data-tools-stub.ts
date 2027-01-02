// Do-nothing data tools (sheet ADR 517), sizes (ADR 544) and worksheet (ADR
// 546) for the surface tests that exercise none of them; tests that do pass
// their own members over it.

import type { AutoFit } from "../src/autofit";
import type { DataToolsApi } from "../src/data-tools";
import type { WorkbookSession } from "../src/session";
import type { Worksheets } from "../src/worksheet";

type Stubbed = DataToolsApi &
  AutoFit &
  Worksheets &
  Pick<WorkbookSession, "cellComments">;

export function dataToolsStub(over: Partial<Stubbed> = {}): Stubbed {
  const fail = { ok: false as const, message: "stub" };
  return {
    entryAlert: () => null,
    answerEntryAlert: () => {},
    cellPrompt: () => null,
    validationListOpen: () => false,
    openCellDropdown: () => false,
    chooseListItem: () => {},
    invalidCircles: () => null,
    toggleInvalidCircles: () => false,
    cellProtectionAt: () => null,
    dataCard: () => null,
    openDataCard: () => false,
    closeDataCard: () => {},
    validationDraft: () => null,
    applyValidation: () => fail,
    clearValidationOnSelection: () => fail,
    filterButtons: () => null,
    filterValues: () => null,
    applyFilter: () => fail,
    toggleAutofilter: () => fail,
    isFiltered: () => false,
    sortFilterColumn: () => fail,
    sortDialogInfo: () => null,
    sortWith: () => fail,
    hideSelection: () => fail,
    groupSelection: () => fail,
    canGoalSeek: () => false,
    goalSeek: () => fail,
    autoFit: async () => fail,
    sizeTracks: () => fail,
    showWorksheet: () => () => {},
    worksheetView: () => null,
    gridView: () => null,
    worksheetCells: () => null,
    worksheetPicture: () => null,
    selectedObject: () => null,
    selectObject: () => {},
    nextObject: () => {},
    chartData: () => ({ ok: false, message: "stub" }),
    addChart: () => false,
    addPicture: () => false,
    deleteObject: () => false,
    orderObject: () => false,
    placeObject: () => false,
    objectCursor: () => null,
    objectDown: () => false,
    objectMove: () => {},
    objectUp: () => {},
    goToAddress: () => false,
    cellComments: null,
    ...over,
  };
}
